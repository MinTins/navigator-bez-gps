/**
 * Пошук адрес, вулиць, населених пунктів і закладів у даних офлайн-пакета.
 * Вдосконалена підрахунком відповідності токенів (початок слова важить більше, ніж середина),
 * підтримує номер будинку та штраф за віддаленість від центру мапи.
 */
const norm = (s) =>
  String(s)
    .toLocaleLowerCase('uk')
    .replace(/[’ʼ`´‘]/g, "'")
    .replace(/[.,;:()"«»]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const STREET_WORDS =
  /^(вул|вулиця|просп|проспект|пров|провулок|бульв|бульвар|пл|площа|наб|набережна|узвіз|шосе|алея|тупик|проїзд|майдан|ул|улица)$/;

function score(nm, toks) {
  let sc = 0;
  for (const t of toks) {
    const i = nm.indexOf(t);
    if (i < 0) return Infinity;
    sc += i === 0 ? 0 : nm[i - 1] === ' ' ? 1 : 3;
  }
  if (nm === toks.join(' ')) sc -= 2;
  return sc + nm.length * 0.01;
}

export class PlaceSearch {
  /**
   * @param {{names: string[], streets: any[], places: any[], pois: any[], addr: any[], types: string[]}} data
   * @param {number[]} bbox [пд, зх, пн, сх] у градусах: від нього відраховано зсуви координат у даних
   */
  constructor(data, bbox) {
    this.data = data;
    this.names = data.names.map(norm);
    this.south5 = Math.round(bbox[0] * 1e5);
    this.west5 = Math.round(bbox[1] * 1e5);
  }

  /** Зсув у даних (E5 від пд-зх кута) → координати */
  #point(d) {
    return { lat: (this.south5 + d[0]) / 1e5, lon: (this.west5 + d[1]) / 1e5 };
  }

  /**
   * @param {string} query
   * @param {number} [limit]
   * @param {{lat:number, lon:number}} [near] центр мапи: ближчі результати отримують перевагу
   * @returns {{label:string, sub:string, lat:number, lon:number, sc:number}[]}
   */
  search(query, limit, near) {
    const SR = this.data,
      NORM = this.names;
    limit = limit || 6;
    const q = norm(query);
    if (q.length < 2) return [];
    let toks = q.split(' ');
    const res = [];
    // номер будинку: останній токен із цифрою
    const last = toks[toks.length - 1];
    if (toks.length > 1 && /^\d+[а-яa-z\-/]*$/.test(last)) {
      const nameToks = toks.slice(0, -1).filter((t) => !STREET_WORDS.test(t));
      const hn = last.replace(/-/g, '');
      const stIds = new Set();
      NORM.forEach((nm, i) => {
        if (nameToks.length && isFinite(score(nm, nameToks))) stIds.add(i);
      });
      for (const a of SR.addr) {
        if (!stIds.has(a[0])) continue;
        const h = norm(a[1]).replace(/-/g, '');
        if (h === hn || h.startsWith(hn))
          res.push({
            sc: (h === hn ? -5 : -2) + NORM[a[0]].length * 0.01,
            label: SR.names[a[0]] + ' ' + a[1],
            sub: 'адреса',
            ...this.#point([a[2], a[3]]),
          });
      }
      if (res.length) {
        res.sort((x, y) => x.sc - y.sc);
        return res.slice(0, limit);
      }
      toks = nameToks.length ? nameToks : toks;
    }
    const core = toks.filter((t) => !STREET_WORDS.test(t));
    const use = core.length ? core : toks;
    for (const s of SR.streets) {
      const sc = score(NORM[s[0]], use);
      if (isFinite(sc))
        res.push({
          sc,
          label: SR.names[s[0]],
          sub: s[3] ? SR.names[s[3]] : 'вулиця',
          ...this.#point([s[1], s[2]]),
        });
    }
    for (const p of SR.places) {
      const sc = score(NORM[p[0]], use);
      if (isFinite(sc))
        res.push({
          sc: sc + 0.1,
          label: SR.names[p[0]],
          sub: { city: 'місто', town: 'місто', village: 'село', hamlet: 'хутір' }[p[3]] || 'район',
          ...this.#point([p[1], p[2]]),
        });
    }
    for (const p of SR.pois) {
      const sc = score(NORM[p[0]], use);
      if (isFinite(sc))
        res.push({
          sc: sc + 0.3,
          label: SR.names[p[0]],
          sub: SR.types[p[3]] || '',
          ...this.#point([p[1], p[2]]),
        });
    }
    if (near)
      for (const r of res)
        r.sc += Math.min(30, Math.hypot((r.lat - near.lat) * 111, (r.lon - near.lon) * 71)) * 0.05;
    res.sort((x, y) => x.sc - y.sc);
    const out = [],
      seen = new Set();
    for (const r of res) {
      const k = r.label + '|' + r.lat.toFixed(3) + '|' + r.lon.toFixed(3);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(r);
      if (out.length >= limit) break;
    }
    return out;
  }
}
