import { clamp } from '../core/math.js';

/** Перетворення відповіді Valhalla на внутрішній формат маршруту. */

export function decodePolyline(str, precision) {
  const f = Math.pow(10, precision || 6);
  let i = 0,
    lat = 0,
    lon = 0;
  const out = [];
  while (i < str.length) {
    let b,
      shift = 0,
      res = 0;
    do {
      b = str.charCodeAt(i++) - 63;
      res |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += res & 1 ? ~(res >> 1) : res >> 1;
    shift = 0;
    res = 0;
    do {
      b = str.charCodeAt(i++) - 63;
      res |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lon += res & 1 ? ~(res >> 1) : res >> 1;
    out.push([lat / f, lon / f]);
  }
  return out;
}
// типи маневрів Valhalla → (type, modifier) у термінах OSRM
const VAL_TYPES = {
  1: ['depart', ''],
  2: ['depart', 'right'],
  3: ['depart', 'left'],
  4: ['arrive', ''],
  5: ['arrive', 'right'],
  6: ['arrive', 'left'],
  7: ['continue', 'straight'],
  8: ['continue', 'straight'],
  9: ['turn', 'slight right'],
  10: ['turn', 'right'],
  11: ['turn', 'sharp right'],
  12: ['turn', 'uturn'],
  13: ['turn', 'uturn'],
  14: ['turn', 'sharp left'],
  15: ['turn', 'left'],
  16: ['turn', 'slight left'],
  17: ['continue', 'straight'],
  18: ['on ramp', 'right'],
  19: ['on ramp', 'left'],
  20: ['off ramp', 'right'],
  21: ['off ramp', 'left'],
  22: ['continue', 'straight'],
  23: ['fork', 'slight right'],
  24: ['fork', 'slight left'],
  25: ['merge', ''],
  26: ['roundabout', ''],
  27: ['exit roundabout', ''],
};
export function routeFromValhalla(trip) {
  const coords = [],
    steps = [],
    legs = trip.legs || [];
  legs.forEach((leg, k) => {
    const pts = decodePolyline(leg.shape, 6);
    const base = coords.length - (k > 0 ? 1 : 0);
    for (let j = k > 0 ? 1 : 0; j < pts.length; j++) coords.push(pts[j]);
    for (const m of leg.maneuvers || []) {
      const t = VAL_TYPES[m.type] || ['continue', 'straight'];
      const loc = coords[clamp(base + (m.begin_shape_index || 0), 0, coords.length - 1)] || coords[0];
      steps.push([
        Math.round(m.length * 10000) / 10,
        Math.round(m.time * 10) / 10,
        (m.street_names && m.street_names[0]) || '',
        t[0],
        t[1],
        loc[0],
        loc[1],
      ]);
    }
  });
  const sum = trip.summary || {};
  return { coords, steps, dist: (sum.length || 0) * 1000, dur: sum.time || 0 };
}
