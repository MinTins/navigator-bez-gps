/**
 * Імпорт маршруту з різних форматів: відповідь OSRM, GeoJSON, GPX, масив координат, текстовий список.
 * @typedef {[number, number, string, string, string, number, number]} RouteStep
 *   [довжина, тривалість, назва вулиці, тип маневру, модифікатор, широта, довгота]
 */

export function stepsFromOSRM(route) {
  const steps = [];
  for (const leg of route.legs || []) {
    for (const s of leg.steps || []) {
      const m = s.maneuver || {};
      const loc = m.location || [0, 0];
      steps.push([
        Math.round(s.distance * 10) / 10,
        Math.round(s.duration * 10) / 10,
        s.name || '',
        m.type || '',
        m.modifier || '',
        loc[1],
        loc[0],
      ]);
    }
  }
  return steps;
}

export function parseRouteInput(text) {
  text = (text || '').trim();
  if (!text) throw new Error('Порожній ввід');
  const fromLonLat = (arr) => arr.map((c) => [c[1], c[0]]);
  if (text[0] === '{' || text[0] === '[') {
    let j;
    try {
      j = JSON.parse(text);
    } catch (e) {
      throw new Error('Некоректний JSON: ' + e.message, { cause: e });
    }
    if (j && j.routes && j.routes[0]) {
      const r = j.routes[0];
      const g = r.geometry;
      if (g && g.coordinates) return { coords: fromLonLat(g.coordinates), steps: stepsFromOSRM(r) };
    }
    const findLine = (g) => {
      if (!g) return null;
      if (g.type === 'LineString') return g.coordinates;
      if (g.type === 'MultiLineString') return [].concat(...g.coordinates);
      if (g.type === 'Feature') return findLine(g.geometry);
      if (g.type === 'FeatureCollection') {
        for (const f of g.features) {
          const r = findLine(f);
          if (r) return r;
        }
      }
      if (g.type === 'GeometryCollection') {
        for (const f of g.geometries) {
          const r = findLine(f);
          if (r) return r;
        }
      }
      return null;
    };
    const line = findLine(j);
    if (line) return { coords: fromLonLat(line.map((c) => [c[0], c[1]])), steps: null };
    if (Array.isArray(j) && j.length > 1) {
      if (Array.isArray(j[0])) return { coords: j.map((c) => [c[0], c[1]]), steps: null };
      if (typeof j[0] === 'object' && j[0].lat != null)
        return {
          coords: j.map((c) => [c.lat, c.lon != null ? c.lon : c.lng]),
          steps: null,
        };
    }
    throw new Error('У JSON не знайдено лінії маршруту (очікую GeoJSON, відповідь OSRM або масив [lat,lon])');
  }
  if (/<trkpt|<rtept/i.test(text)) {
    const out = [];
    const re = /<(?:trkpt|rtept)[^>]*?lat="(-?[\d.]+)"[^>]*?lon="(-?[\d.]+)"/gi;
    let m;
    while ((m = re.exec(text))) out.push([parseFloat(m[1]), parseFloat(m[2])]);
    if (out.length < 2) throw new Error('У GPX менше двох точок');
    return { coords: out, steps: null };
  }
  const nums = (text.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
  if (nums.length < 4 || nums.length % 2)
    throw new Error('Не вдалося розпізнати координати (потрібні пари lat,lon)');
  const coords = [];
  for (let i = 0; i < nums.length; i += 2) coords.push([nums[i], nums[i + 1]]);
  if (Math.abs(coords[0][0]) > 90) for (const c of coords) c.reverse();
  return { coords, steps: null };
}
