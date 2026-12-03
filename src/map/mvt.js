/**
 * Мінімальний декодер векторних тайлів Mapbox Vector Tile (protobuf), без залежностей.
 * decodeMVT(Uint8Array) → { layerName: { extent, features: [{ type, rings, props, bbox }] } }
 * type: 1 точка, 2 лінія, 3 полігон. rings: масиви [x0,y0,x1,y1,…] у координатах тайла (0…extent).
 */

function varint(b, p) {
  let r = 0,
    m = 1,
    c;
  do {
    c = b[p++];
    r += (c & 0x7f) * m;
    m *= 128;
  } while (c & 0x80);
  return [r, p];
}
function skip(b, p, wt) {
  if (wt === 0) return varint(b, p)[1];
  if (wt === 1) return p + 8;
  if (wt === 5) return p + 4;
  if (wt === 2) {
    const [len, q] = varint(b, p);
    return q + len;
  }
  throw new Error('Невідомий wire type ' + wt);
}
const td = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
function str(b, s, e) {
  if (td) return td.decode(b.subarray(s, e));
  let out = '';
  for (let i = s; i < e; i++) out += String.fromCharCode(b[i]);
  return decodeURIComponent(escape(out));
}
const zz = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);

function decodeValue(b, s, e) {
  let p = s,
    v = null;
  while (p < e) {
    const [tag, q] = varint(b, p);
    p = q;
    const f = tag >>> 3,
      wt = tag & 7;
    if (f === 1 && wt === 2) {
      const [len, q2] = varint(b, p);
      v = str(b, q2, q2 + len);
      p = q2 + len;
    } else if (f === 2 && wt === 5) {
      v = new DataView(b.buffer, b.byteOffset + p, 4).getFloat32(0, true);
      p += 4;
    } else if (f === 3 && wt === 1) {
      v = new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0, true);
      p += 8;
    } else if ((f === 4 || f === 5) && wt === 0) {
      const [n, q2] = varint(b, p);
      v = n;
      p = q2;
    } else if (f === 6 && wt === 0) {
      const [n, q2] = varint(b, p);
      v = zz(n);
      p = q2;
    } else if (f === 7 && wt === 0) {
      const [n, q2] = varint(b, p);
      v = !!n;
      p = q2;
    } else p = skip(b, p, wt);
  }
  return v;
}

function decodeFeature(b, s, e, keys, vals, keepKey) {
  let p = s,
    type = 0,
    tagStart = -1,
    tagEnd = -1,
    gs = -1,
    ge = -1;
  while (p < e) {
    const [tag, q] = varint(b, p);
    p = q;
    const f = tag >>> 3,
      wt = tag & 7;
    if (f === 3 && wt === 0) {
      const [n, q2] = varint(b, p);
      type = n;
      p = q2;
    } else if (f === 2 && wt === 2) {
      const [len, q2] = varint(b, p);
      tagStart = q2;
      tagEnd = q2 + len;
      p = tagEnd;
    } else if (f === 4 && wt === 2) {
      const [len, q2] = varint(b, p);
      gs = q2;
      ge = q2 + len;
      p = ge;
    } else p = skip(b, p, wt);
  }
  const props = {};
  for (let t = tagStart; t >= 0 && t < tagEnd;) {
    const [k, q1] = varint(b, t);
    const [v, q2] = varint(b, q1);
    t = q2;
    if (!keepKey || keepKey[k]) props[keys[k]] = vals[v];
  }
  // геометрія
  const rings = [];
  let x = 0,
    y = 0,
    cur = null,
    minx = Infinity,
    miny = Infinity,
    maxx = -Infinity,
    maxy = -Infinity;
  for (let g = gs; g >= 0 && g < ge;) {
    const [ci, q] = varint(b, g);
    g = q;
    const cmd = ci & 7,
      count = ci >>> 3;
    if (cmd === 1 || cmd === 2) {
      for (let i = 0; i < count; i++) {
        const [dx, q1] = varint(b, g);
        const [dy, q2] = varint(b, q1);
        g = q2;
        x += zz(dx);
        y += zz(dy);
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
        if (cmd === 1) {
          cur = [x, y];
          rings.push(cur);
        } else cur.push(x, y);
      }
    } else if (cmd === 7 && cur) cur.push(cur[0], cur[1]);
  }
  return { type, rings, props, bbox: [minx, miny, maxx, maxy] };
}

function decodeLayer(b, s, e, keep) {
  let p = s,
    name = '',
    extent = 4096;
  const keys = [],
    vals = [],
    feats = [];
  while (p < e) {
    const [tag, q] = varint(b, p);
    p = q;
    const f = tag >>> 3,
      wt = tag & 7;
    if (wt === 2) {
      const [len, q2] = varint(b, p),
        a = q2,
        z = q2 + len;
      if (f === 1) name = str(b, a, z);
      else if (f === 2) feats.push([a, z]);
      else if (f === 3) keys.push(str(b, a, z));
      else if (f === 4) vals.push(decodeValue(b, a, z));
      p = z;
    } else if (f === 5 && wt === 0) {
      const [n, q2] = varint(b, p);
      extent = n;
      p = q2;
    } else p = skip(b, p, wt);
  }
  const keepKey = keep ? keys.map((k) => keep.has(k)) : null;
  return {
    name,
    extent,
    features: feats.map(([a, z]) => decodeFeature(b, a, z, keys, vals, keepKey)),
  };
}

export function decodeMVT(b, keep) {
  const layers = {};
  let p = 0;
  while (p < b.length) {
    const [tag, q] = varint(b, p);
    p = q;
    const f = tag >>> 3,
      wt = tag & 7;
    if (f === 3 && wt === 2) {
      const [len, q2] = varint(b, p);
      const l = decodeLayer(b, q2, q2 + len, keep);
      layers[l.name] = l;
      p = q2 + len;
    } else p = skip(b, p, wt);
  }
  return layers;
}
