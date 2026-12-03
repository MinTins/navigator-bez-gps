const CELL_LAT = 800; // розмір комірки сітки, E5 (≈0,9 км)
const CELL_LON = 1300;
const cellKey = (la, lo) => Math.floor(la / CELL_LAT) * 100003 + Math.floor(lo / CELL_LON);
const CLS_NAME = [
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'minor',
  'service',
  'minor',
  'path',
  'track',
  'path',
  'path',
  'path',
  'path',
];
const maxCls = (z) => (z <= 7 ? 1 : z <= 9 ? 2 : z === 10 ? 3 : z === 11 ? 4 : z === 12 ? 5 : 13);

/**
 * Просторовий індекс ребер графа: рівномірна сітка комірок. Дає прив'язку точки до найближчого ребра (snap),
 * назву найближчої вулиці та «синтетичні» дороги для малювання тайлів поза детальним центром.
 */
export class EdgeIndex {
  /**
   * @param {import('./RoadGraph.js').RoadGraph} graph
   * @param {object} search дані пошуку (names, streets, …)
   */
  constructor(graph, search) {
    this.graph = graph;
    this.search = search;
    this.grid = null;
    this.box = null;
    this.byClass = null;
  }

  /** Будує сітку наперед (інакше вона будується при першому запиті) */
  warm() {
    if (!this.grid) this.#build();
  }

  /** Побудова сітки та габаритних прямокутників ребер */
  #build() {
    const G = this.graph;
    this.grid = new Map();
    this.box = new Int32Array(4 * G.E);
    this.byClass = [];
    for (let c = 0; c < 14; c++) this.byClass.push([]);
    const add = (la, lo, e) => {
      const k = cellKey(la, lo);
      let arr = this.grid.get(k);
      if (!arr) {
        arr = [];
        this.grid.set(k, arr);
      }
      if (arr[arr.length - 1] !== e) arr.push(e);
    };
    for (let e = 0; e < G.E; e++) {
      let la = G.nodeLat[G.eFrom[e]],
        lo = G.nodeLon[G.eFrom[e]];
      let mnA = la,
        mxA = la,
        mnO = lo,
        mxO = lo;
      add(la, lo, e);
      const n = G.eOff[e + 1];
      for (let k = G.eOff[e]; k <= n; k++) {
        let nla, nlo;
        if (k < n) {
          nla = la + G.shape[2 * k];
          nlo = lo + G.shape[2 * k + 1];
        } else {
          nla = G.nodeLat[G.eTo[e]];
          nlo = G.nodeLon[G.eTo[e]];
        }
        const steps = Math.ceil(
          Math.max(Math.abs(nla - la) / (CELL_LAT / 2), Math.abs(nlo - lo) / (CELL_LON / 2)),
        );
        for (let j = 1; j < steps; j++) add(la + ((nla - la) * j) / steps, lo + ((nlo - lo) * j) / steps, e);
        add(nla, nlo, e);
        if (nla < mnA) mnA = nla;
        if (nla > mxA) mxA = nla;
        if (nlo < mnO) mnO = nlo;
        if (nlo > mxO) mxO = nlo;
        la = nla;
        lo = nlo;
      }
      this.box[4 * e] = mnA;
      this.box[4 * e + 1] = mnO;
      this.box[4 * e + 2] = mxA;
      this.box[4 * e + 3] = mxO;
      this.byClass[G.eCls[e]].push(e);
    }
  }

  /** Прив'язка точки до найближчого придатного ребра: {e, dist, off, pt} або null */
  snap(lat, lon, mode, maxM) {
    const G = this.graph,
      { mLat, mLon } = G;
    if (!this.grid) this.#build();
    maxM = maxM || 300;
    const la5 = lat * 1e5,
      lo5 = lon * 1e5;
    const cx = Math.floor(la5 / CELL_LAT),
      cy = Math.floor(lo5 / CELL_LON);
    const R = Math.min(3, Math.ceil(maxM / 900));
    let bestD = Infinity,
      bestE = -1,
      bestOff = 0,
      bestLa = 0,
      bestLo = 0;
    const seen = new Set();
    for (let dx = -R; dx <= R; dx++)
      for (let dy = -R; dy <= R; dy++) {
        const arr = this.grid.get((cx + dx) * 100003 + (cy + dy));
        if (!arr) continue;
        for (let ai = 0; ai < arr.length; ai++) {
          const e = arr[ai];
          if (seen.has(e)) continue;
          seen.add(e);
          if (!G.allowed(e, 0, mode) && !G.allowed(e, 1, mode)) continue;
          // швидка відсічка за габаритним прямокутником ребра
          const bx0 = (this.box[4 * e] - la5) * mLat,
            bx1 = (this.box[4 * e + 2] - la5) * mLat,
            by0 = (this.box[4 * e + 1] - lo5) * mLon,
            by1 = (this.box[4 * e + 3] - lo5) * mLon;
          const ddx = bx0 > 0 ? bx0 : bx1 < 0 ? -bx1 : 0,
            ddy = by0 > 0 ? by0 : by1 < 0 ? -by1 : 0;
          if (ddx * ddx + ddy * ddy >= bestD * bestD) continue;
          let la = G.nodeLat[G.eFrom[e]],
            lo = G.nodeLon[G.eFrom[e]],
            off = 0;
          const n = G.eOff[e + 1];
          for (let k = G.eOff[e]; k <= n; k++) {
            let nla, nlo;
            if (k < n) {
              nla = la + G.shape[2 * k];
              nlo = lo + G.shape[2 * k + 1];
            } else {
              nla = G.nodeLat[G.eTo[e]];
              nlo = G.nodeLon[G.eTo[e]];
            }
            const ax = (la - la5) * mLat,
              ay = (lo - lo5) * mLon,
              bx = (nla - la5) * mLat,
              by = (nlo - lo5) * mLon;
            const sx = bx - ax,
              sy = by - ay,
              l2 = sx * sx + sy * sy || 1e-9,
              seg = Math.sqrt(l2);
            const t = Math.max(0, Math.min(1, -(ax * sx + ay * sy) / l2));
            const d = Math.hypot(ax + t * sx, ay + t * sy);
            if (d < bestD) {
              bestD = d;
              bestE = e;
              bestOff = off + t * seg;
              bestLa = la + (nla - la) * t;
              bestLo = lo + (nlo - lo) * t;
            }
            off += seg;
            la = nla;
            lo = nlo;
          }
        }
      }
    if (bestE < 0 || bestD > maxM) return null;
    return {
      e: bestE,
      dist: bestD,
      off: Math.max(0, Math.min(G.eLen[bestE], bestOff)),
      pt: [bestLa / 1e5, bestLo / 1e5],
    };
  }

  /** Назва найближчої іменованої вулиці (для тротуарів, що в OSM безіменні) */
  nearestNamed(lat5, lon5, maxM) {
    const G = this.graph,
      SR = this.search,
      { mLat, mLon } = G;
    if (!this.grid) this.#build();
    const cx = Math.floor(lat5 / CELL_LAT),
      cy = Math.floor(lon5 / CELL_LON);
    let best = -1,
      bd = maxM;
    const seen = new Set();
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const arr = this.grid.get((cx + dx) * 100003 + (cy + dy));
        if (!arr) continue;
        for (let ai = 0; ai < arr.length; ai++) {
          const e = arr[ai];
          if (seen.has(e)) continue;
          seen.add(e);
          if (G.eName[e] === 0xffffffff || G.eCls[e] > 8) continue;
          let la = G.nodeLat[G.eFrom[e]],
            lo = G.nodeLon[G.eFrom[e]];
          const n = G.eOff[e + 1];
          for (let k = G.eOff[e]; k <= n; k++) {
            let nla, nlo;
            if (k < n) {
              nla = la + G.shape[2 * k];
              nlo = lo + G.shape[2 * k + 1];
            } else {
              nla = G.nodeLat[G.eTo[e]];
              nlo = G.nodeLon[G.eTo[e]];
            }
            const ax = (la - lat5) * mLat,
              ay = (lo - lon5) * mLon,
              bx = (nla - lat5) * mLat,
              by = (nlo - lon5) * mLon;
            const sx = bx - ax,
              sy = by - ay,
              l2 = sx * sx + sy * sy || 1e-9;
            const t = Math.max(0, Math.min(1, -(ax * sx + ay * sy) / l2));
            const d = Math.hypot(ax + t * sx, ay + t * sy);
            if (d < bd) {
              bd = d;
              best = e;
            }
            la = nla;
            lo = nlo;
          }
        }
      }
    return best < 0 ? '' : SR.names[G.eName[best]] || '';
  }

  /** Дороги для малювання: беруться з графа (поза детальними тайлами) */
  syntheticRoads(zp, xp, yp, zDisp) {
    const G = this.graph,
      SR = this.search;
    if (!this.grid) this.#build();
    const n = Math.pow(2, zp),
      mc = maxCls(zDisp);
    const lonOf = (x) => (x / n) * 360 - 180,
      latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
    const padX = 0.04,
      padY = 0.04;
    const lo0 = lonOf(xp - padX) * 1e5,
      lo1 = lonOf(xp + 1 + padX) * 1e5,
      la1 = latOf(yp - padY) * 1e5,
      la0 = latOf(yp + 1 + padY) * 1e5;
    const cands = [];
    const cx0 = Math.floor(la0 / CELL_LAT),
      cx1 = Math.floor(la1 / CELL_LAT),
      cy0 = Math.floor(lo0 / CELL_LON),
      cy1 = Math.floor(lo1 / CELL_LON);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) <= 3000) {
      const seen = new Set();
      for (let i = cx0; i <= cx1; i++)
        for (let j = cy0; j <= cy1; j++) {
          const arr = this.grid.get(i * 100003 + j);
          if (!arr) continue;
          for (const e of arr)
            if (!seen.has(e) && G.eCls[e] <= mc) {
              seen.add(e);
              cands.push(e);
            }
        }
    } else {
      for (let c = 0; c <= Math.min(mc, 13); c++) for (const e of this.byClass[c]) cands.push(e);
    }
    const step = zDisp >= 13 ? 1 : zDisp >= 11 ? 2 : 4;
    const feats = [],
      names = [];
    const conv = (la5, lo5) => {
      const phi = ((la5 / 1e5) * Math.PI) / 180;
      return [
        (((lo5 / 1e5 + 180) / 360) * n - xp) * 4096,
        ((0.5 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / (2 * Math.PI)) * n - yp) * 4096,
      ];
    };
    for (const e of cands) {
      const b = this.box;
      if (b[4 * e + 2] < la0 || b[4 * e] > la1 || b[4 * e + 3] < lo0 || b[4 * e + 1] > lo1) continue;
      let la = G.nodeLat[G.eFrom[e]],
        lo = G.nodeLon[G.eFrom[e]];
      const ring = [];
      let p = conv(la, lo);
      ring.push(p[0], p[1]);
      let mnx = p[0],
        mxx = p[0],
        mny = p[1],
        mxy = p[1];
      const kEnd = G.eOff[e + 1];
      for (let k = G.eOff[e]; k <= kEnd; k++) {
        let nla, nlo;
        if (k < kEnd) {
          nla = la + G.shape[2 * k];
          nlo = lo + G.shape[2 * k + 1];
        } else {
          nla = G.nodeLat[G.eTo[e]];
          nlo = G.nodeLon[G.eTo[e]];
        }
        la = nla;
        lo = nlo;
        if (k < kEnd && step > 1 && (k - G.eOff[e]) % step) continue;
        p = conv(la, lo);
        ring.push(p[0], p[1]);
        if (p[0] < mnx) mnx = p[0];
        if (p[0] > mxx) mxx = p[0];
        if (p[1] < mny) mny = p[1];
        if (p[1] > mxy) mxy = p[1];
      }
      const cls = CLS_NAME[G.eCls[e]];
      const ft = {
        type: 2,
        rings: [ring],
        props: { class: cls },
        bbox: [mnx, mny, mxx, mxy],
      };
      feats.push(ft);
      if (zDisp >= 15 && G.eName[e] !== 0xffffffff && G.eCls[e] <= 5 && names.length < 600)
        names.push({
          type: 2,
          rings: [ring],
          props: { class: cls, name: SR.names[G.eName[e]] },
          bbox: ft.bbox,
        });
    }
    return {
      transportation: { extent: 4096, features: feats },
      transportation_name: { extent: 4096, features: names },
    };
  }
}
