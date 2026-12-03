/**
 * Розбір посилань і текстів з координатами: Google Maps, Waze, OpenStreetMap, Apple Maps, geo:, DMS.
 * Скорочені посилання (maps.app.goo.gl) браузер розкрити не може: результат містить {short: true}.
 */

const GEOHASH32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export function geohashDecode(h) {
  let even = true;
  const lat = [-90, 90],
    lon = [-180, 180];
  for (const ch of h.toLowerCase()) {
    const idx = GEOHASH32.indexOf(ch);
    if (idx < 0) return null;
    for (let b = 4; b >= 0; b--) {
      const bit = (idx >> b) & 1,
        r = even ? lon : lat,
        mid = (r[0] + r[1]) / 2;
      if (bit) r[0] = mid;
      else r[1] = mid;
      even = !even;
    }
  }
  return { lat: (lat[0] + lat[1]) / 2, lon: (lon[0] + lon[1]) / 2 };
}
function validLL(lat, lon) {
  return (
    isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)
  );
}
function decodeSafe(s) {
  try {
    return decodeURIComponent(String(s).replace(/\+/g, ' '));
  } catch (e) {
    return String(s);
  }
}
const NUMRE = '-?\\d{1,3}(?:\\.\\d+)?';
const PAIR_RE = new RegExp('^\\s*(?:loc:|ll\\.)?(' + NUMRE + ')\\s*[,;\\s]\\s*(' + NUMRE + ')\\s*$', 'i');
const DMS_RE =
  /(\d{1,3})\s*[°º]\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:\.\d+)?)\s*["″”]?\s*([NSns])[\s,;]+(\d{1,3})\s*[°º]\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:\.\d+)?)\s*["″”]?\s*([EWew])/;
export function parseCoordText(str) {
  str = String(str || '').trim();
  let m = PAIR_RE.exec(str);
  if (m && validLL(+m[1], +m[2])) return { lat: +m[1], lon: +m[2] };
  m = DMS_RE.exec(str);
  if (m) {
    let la = +m[1] + m[2] / 60 + m[3] / 3600,
      lo = +m[5] + m[6] / 60 + m[7] / 3600;
    if (/s/i.test(m[4])) la = -la;
    if (/w/i.test(m[8])) lo = -lo;
    if (validLL(la, lo)) return { lat: la, lon: lo };
  }
  return null;
}
/** Елемент маршруту з тексту: координати або назва місця для геокодування */
function pointFromText(t) {
  t = decodeSafe(t).trim();
  if (!t) return null;
  const c = parseCoordText(t);
  return c || { q: t };
}
const GMODE = {
  walking: 'walk',
  walk: 'walk',
  w: 'walk',
  bicycling: 'bike',
  bicycle: 'bike',
  bike: 'bike',
  b: 'bike',
  driving: 'car',
  car: 'car',
  d: 'car',
};
const GDATA_MODE = { 0: 'car', 1: 'bike', 2: 'walk' };

/**
 * Розпізнає текст або посилання → {points:[{lat,lon,label?}|{q}], mode?, source, approx?, short?}
 * Скорочені посилання (maps.app.goo.gl) браузер розкрити не може: повертається {short:true}.
 */
export function parseMapLink(text) {
  text = String(text || '').trim();
  if (!text) return null;
  let m = /^geo:(-?[\d.]+),(-?[\d.]+)/i.exec(text);
  if (m && validLL(+m[1], +m[2])) return { points: [{ lat: +m[1], lon: +m[2] }], source: 'geo' };
  const bare = parseCoordText(text);
  if (bare) return { points: [bare], source: 'coords' };
  if (!/^(https?:\/\/|(www\.)?(google\.|maps\.|waze\.|openstreetmap\.|osm\.org|goo\.gl))/i.test(text))
    return null;
  let url;
  try {
    url = new URL(/^https?:/i.test(text) ? text : 'https://' + text);
  } catch (e) {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const path = decodeSafe(url.pathname);
  const href = decodeSafe(url.href);
  const sp = url.searchParams;
  const out = (o) => (o.points && o.points.length ? o : null);

  if (host === 'maps.app.goo.gl' || host === 'goo.gl' || host === 'g.co')
    return { points: [], short: true, source: 'google' };

  /* ---- Waze ---- */
  if (host.endsWith('waze.com')) {
    const llOf = (v) => {
      const c = parseCoordText(String(v || '').replace(/^ll\./i, ''));
      return c;
    };
    const to = sp.get('to'),
      from = sp.get('from');
    if (to && /^ll\./i.test(to)) {
      const pts = [];
      const f = llOf(from);
      if (f) pts.push(f);
      const t = llOf(to);
      if (t) pts.push(t);
      return out({ points: pts, source: 'waze' });
    }
    if (sp.get('ll')) {
      const c = llOf(sp.get('ll'));
      if (c) return { points: [c], source: 'waze' };
    }
    if (sp.get('q')) return { points: [{ q: sp.get('q') }], source: 'waze' };
    m = /\/ul\/h?([0-9b-hjkmnp-z]{5,12})\/?$/i.exec(path);
    if (m) {
      const g = geohashDecode(m[1].length > 6 && /^h/i.test(m[1]) ? m[1].slice(1) : m[1]);
      if (g && validLL(g.lat, g.lon)) return { points: [g], source: 'waze', approx: true };
    }
    return null;
  }

  /* ---- OpenStreetMap ---- */
  if (host === 'openstreetmap.org' || host === 'osm.org' || host.endsWith('.openstreetmap.org')) {
    const route = sp.get('route');
    if (route) {
      const pts = route.split(';').map(parseCoordText).filter(Boolean);
      const eng = (sp.get('engine') || '').toLowerCase();
      const mode = /foot/.test(eng)
        ? 'walk'
        : /bike|bicycle/.test(eng)
          ? 'bike'
          : /car/.test(eng)
            ? 'car'
            : undefined;
      return out({ points: pts, mode, source: 'osm' });
    }
    if (sp.get('mlat') && sp.get('mlon') && validLL(+sp.get('mlat'), +sp.get('mlon')))
      return {
        points: [{ lat: +sp.get('mlat'), lon: +sp.get('mlon') }],
        source: 'osm',
      };
    m = /#map=\d+\/(-?[\d.]+)\/(-?[\d.]+)/.exec(href);
    if (m && validLL(+m[1], +m[2]))
      return {
        points: [{ lat: +m[1], lon: +m[2] }],
        source: 'osm',
        approx: true,
      };
    return null;
  }

  /* ---- Apple Maps ---- */
  if (host === 'maps.apple.com') {
    const pts = [];
    const s = sp.get('saddr'),
      d = sp.get('daddr');
    if (s) pts.push(pointFromText(s));
    if (d) pts.push(pointFromText(d));
    if (!pts.length && sp.get('ll')) {
      const c = parseCoordText(sp.get('ll'));
      if (c) pts.push(c);
    }
    if (!pts.length && sp.get('q')) pts.push(pointFromText(sp.get('q')));
    const fl = sp.get('dirflg');
    return out({
      points: pts.filter(Boolean),
      mode: fl === 'w' ? 'walk' : fl === 'd' ? 'car' : undefined,
      source: 'apple',
    });
  }

  /* ---- Google Maps ---- */
  if (/(^|\.)google\.[a-z.]+$/.test(host) || host === 'maps.google.com') {
    let mode =
      GMODE[(sp.get('travelmode') || '').toLowerCase()] || GMODE[(sp.get('dirflg') || '').toLowerCase()];
    const dm = /!3e(\d)/.exec(href);
    if (!mode && dm) mode = GDATA_MODE[dm[1]];
    // Maps URLs API
    if (sp.get('destination') || sp.get('origin')) {
      const pts = [];
      if (sp.get('origin')) pts.push(pointFromText(sp.get('origin')));
      if (sp.get('waypoints')) for (const w of sp.get('waypoints').split('|')) pts.push(pointFromText(w));
      if (sp.get('destination')) pts.push(pointFromText(sp.get('destination')));
      return out({ points: pts.filter(Boolean), mode, source: 'google' });
    }
    // legacy saddr/daddr
    if (sp.get('daddr') || sp.get('saddr')) {
      const pts = [];
      if (sp.get('saddr')) pts.push(pointFromText(sp.get('saddr')));
      if (sp.get('daddr')) for (const d of sp.get('daddr').split(/\s+to:/i)) pts.push(pointFromText(d));
      return out({ points: pts.filter(Boolean), mode, source: 'google' });
    }
    // /maps/dir/A/B/.../@lat,lon,zoom/data=...
    const di = path.indexOf('/dir/');
    if (di >= 0) {
      const segs = [];
      for (const sg of path.slice(di + 5).split('/')) {
        if (/^@/.test(sg) || /^data=/.test(sg)) break;
        segs.push(sg);
      }
      const items = segs.map((sg) => pointFromText(sg)).filter(Boolean);
      // точні координати місць з параметра data: !1d<lon>!2d<lat>
      const dd = [],
        re = /!1d(-?\d+(?:\.\d+)?)!2d(-?\d+(?:\.\d+)?)/g;
      let mm;
      while ((mm = re.exec(href))) if (validLL(+mm[2], +mm[1])) dd.push({ lat: +mm[2], lon: +mm[1] });
      let pts;
      if (items.length && dd.length === items.length)
        pts = items.map((it, i) => Object.assign({}, dd[i], it.q ? { label: it.q } : {}));
      else pts = items;
      return out({ points: pts, mode, source: 'google' });
    }
    // /maps/place/Name/@lat,lon,17z/data=...!3d<lat>!4d<lon>
    const pl = /\/place\/([^/]+)/.exec(path);
    let last = null,
      m34;
    const re34 = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g;
    while ((m34 = re34.exec(href))) last = m34;
    if (last && validLL(+last[1], +last[2]))
      return {
        points: [Object.assign({ lat: +last[1], lon: +last[2] }, pl ? { label: decodeSafe(pl[1]) } : {})],
        source: 'google',
      };
    for (const key of ['q', 'query', 'll', 'center', 'destination']) {
      const v = sp.get(key);
      if (v) {
        const c = parseCoordText(v);
        if (c) return { points: [c], source: 'google' };
        if (key === 'q' || key === 'query') return { points: [{ q: v }], source: 'google' };
      }
    }
    const at = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(path);
    if (at && validLL(+at[1], +at[2]))
      return {
        points: [Object.assign({ lat: +at[1], lon: +at[2] }, pl ? { label: decodeSafe(pl[1]) } : {})],
        source: 'google',
        approx: true,
      };
    return null;
  }
  return null;
}
