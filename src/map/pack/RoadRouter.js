import { Heap } from './Heap.js';
import { HMIN } from './roadCosts.js';

const bearing = (a, b, mLat, mLon) =>
  (Math.atan2((b[1] - a[1]) * mLon, (b[0] - a[0]) * mLat) * 180) / Math.PI;
const wrap = (d) => ((d + 540) % 360) - 180;

/**
 * Маршрутизація по графу офлайн-пакета: A* між точками, прив'язаними до ребер, штрафи для альтернатив
 * і побудова покрокових маневрів (кути, злиття близьких поворотів, назви вулиць).
 */
export class RoadRouter {
  /**
   * @param {import('./RoadGraph.js').RoadGraph} graph
   * @param {import('./EdgeIndex.js').EdgeIndex} index
   * @param {object} search дані пошуку (потрібні назви вулиць)
   * @param {{contains: (lat:number, lon:number) => boolean, title: string}} region межі й назва покритої області
   */
  constructor(graph, index, search, region) {
    this.graph = graph;
    this.index = index;
    this.search = search;
    this.region = region;
  }

  /** A* між двома прив'язаними точками; повертає список записів {e, dir, from, to} або null */
  routeLeg(a, b, mode, pen) {
    const G = this.graph,
      { mLat, mLon } = G;
    const gArr = new Float64Array(G.N).fill(Infinity),
      prev = new Int32Array(G.N).fill(-1),
      closed = new Uint8Array(G.N);
    const src = new Map(),
      tgt = new Map();
    const heap = new Heap(),
      gla = b.pt[0] * 1e5,
      glo = b.pt[1] * 1e5,
      hm = HMIN[mode];
    const h = (v) => Math.hypot((G.nodeLat[v] - gla) * mLat, (G.nodeLon[v] - glo) * mLon) * hm;
    const cA = G.edgeCost(a.e, mode) / Math.max(0.5, G.eLen[a.e]),
      cB = G.edgeCost(b.e, mode) / Math.max(0.5, G.eLen[b.e]);
    const addSrc = (node, cost, from, to, dir) => {
      if (cost < gArr[node]) {
        gArr[node] = cost;
        src.set(node, { e: a.e, from, to, dir });
        heap.push(node, cost + h(node));
      }
    };
    if (G.allowed(a.e, 0, mode)) addSrc(G.eTo[a.e], (G.eLen[a.e] - a.off) * cA, a.off, G.eLen[a.e], 0);
    if (G.allowed(a.e, 1, mode)) addSrc(G.eFrom[a.e], a.off * cA, a.off, 0, 1);
    if (G.allowed(b.e, 0, mode)) tgt.set(G.eFrom[b.e], { cost: b.off * cB, dir: 0 }); // доходимо до from і їдемо вперед
    if (G.allowed(b.e, 1, mode)) {
      const o = tgt.get(G.eTo[b.e]);
      const c = (G.eLen[b.e] - b.off) * cB;
      if (!o || c < o.cost) tgt.set(G.eTo[b.e], { cost: c, dir: 1 });
    }
    let best = Infinity,
      bestNode = -1,
      bestSame = null;
    if (a.e === b.e) {
      if (b.off >= a.off && G.allowed(a.e, 0, mode)) {
        best = (b.off - a.off) * cA;
        bestSame = 0;
      } else if (b.off < a.off && G.allowed(a.e, 1, mode)) {
        best = (a.off - b.off) * cA;
        bestSame = 1;
      }
    }
    while (heap.size) {
      const [u, f] = heap.pop();
      if (closed[u]) continue;
      if (f >= best) break;
      closed[u] = 1;
      const tg = tgt.get(u);
      if (tg && gArr[u] + tg.cost < best) {
        best = gArr[u] + tg.cost;
        bestNode = u;
        bestSame = null;
      }
      for (let k = G.adjStart[u]; k < G.adjStart[u + 1]; k++) {
        const ent = G.adj[k],
          e = ent >> 1,
          dir = ent & 1;
        if (!G.allowed(e, dir, mode)) continue;
        const v = dir ? G.eFrom[e] : G.eTo[e];
        if (closed[v]) continue;
        const ng = gArr[u] + G.edgeCost(e, mode) * (pen && pen[e] ? pen[e] : 1);
        if (ng < gArr[v]) {
          gArr[v] = ng;
          prev[v] = ent;
          heap.push(v, ng + h(v));
        }
      }
    }
    if (!isFinite(best)) return null;
    // відновлення шляху: список {e, dir, from, to} (частково для першого й останнього ребра)
    const recs = [];
    if (bestSame !== null) {
      recs.push({ e: a.e, dir: bestSame, from: a.off, to: b.off });
    } else {
      const tail = tgt.get(bestNode);
      const chain = [];
      let v = bestNode;
      while (prev[v] >= 0) {
        const ent = prev[v],
          e = ent >> 1,
          dir = ent & 1;
        chain.push({
          e,
          dir,
          from: dir ? G.eLen[e] : 0,
          to: dir ? 0 : G.eLen[e],
        });
        v = dir ? G.eTo[e] : G.eFrom[e];
      }
      const s = src.get(v);
      recs.push({ e: s.e, dir: s.dir, from: s.from, to: s.to });
      for (let i = chain.length - 1; i >= 0; i--) recs.push(chain[i]);
      recs.push(
        tail.dir === 0
          ? { e: b.e, dir: 0, from: 0, to: b.off }
          : { e: b.e, dir: 1, from: G.eLen[b.e], to: b.off },
      );
    }
    return recs.filter((r) => Math.abs(r.to - r.from) > 0.01 || recs.length === 1);
  }

  /** Маршрут із кількох точок: {coords, dist, dur, steps, edges} */
  route(waypoints, mode, penalty) {
    const G = this.graph,
      SR = this.search,
      { mLat, mLon } = G;
    const snaps = waypoints.map((p) => {
      if (!this.region.contains(p.lat, p.lon)) {
        const e = new Error('Точка поза межами вбудованої карти («' + this.region.title + '»)');
        e.final = true;
        throw e;
      }
      const s = this.index.snap(p.lat, p.lon, mode, 350);
      if (!s) {
        const e = new Error('Поблизу точки немає доріг, придатних для цього способу пересування');
        e.final = true;
        throw e;
      }
      return s;
    });
    const recs = [];
    for (let i = 0; i + 1 < snaps.length; i++) {
      const leg = this.routeLeg(snaps[i], snaps[i + 1], mode, penalty);
      if (!leg) {
        const e = new Error('Між цими точками не знайдено маршруту у вбудованій карті');
        e.final = true;
        throw e;
      }
      leg.forEach((r) => {
        r.legEnd = false;
      });
      leg[leg.length - 1].legEnd = i + 2 < snaps.length ? 'via' : 'end';
      recs.push(...leg);
    }
    // геометрія
    const coords = [];
    const bounds = []; // bounds[i] — індекс останньої точки запису i
    for (const r of recs) {
      let pts;
      if (
        (r.from === 0 && r.to === G.eLen[r.e] && !r.dir) ||
        (r.from === G.eLen[r.e] && r.to === 0 && r.dir)
      ) {
        pts = G.edgePts(r.e, r.dir);
        pts = pts.map((p) => [p[0], p[1]]);
      } else pts = G.edgeSlice(r.e, r.from, r.to);
      for (let k = 0; k < pts.length; k++) {
        if (k === 0 && coords.length) continue;
        coords.push([pts[k][0], pts[k][1]]);
      }
      bounds.push(coords.length - 1);
    }
    const out = coords.map((p) => [p[0] / 1e5, p[1] / 1e5]);
    // кроки
    const lens = recs.map((r) => Math.abs(r.to - r.from));
    const times = recs.map((r, i) => G.edgeTime(r.e, lens[i], mode));
    const nameOf = (r) => (G.eName[r.e] === 0xffffffff ? '' : SR.names[G.eName[r.e]] || '');
    const degMode = (node) => {
      let c = 0;
      for (let k = G.adjStart[node]; k < G.adjStart[node + 1]; k++) {
        const ent = G.adj[k];
        if (G.allowed(ent >> 1, ent & 1, mode) || G.allowed(ent >> 1, (ent & 1) ^ 1, mode)) c++;
      }
      return c;
    };
    // 1) кандидати маневрів на вузлах між записами
    const cumLen = [],
      cumTime = [];
    {
      let L = 0,
        T = 0;
      for (let i = 0; i < recs.length; i++) {
        L += lens[i];
        T += times[i];
        cumLen.push(L);
        cumTime.push(T);
      }
    }
    const cand = [];
    for (let i = 0; i + 1 < recs.length; i++) {
      const k = bounds[i];
      if (recs[i].legEnd === 'via') {
        cand.push({ i, endI: i, k, via: true });
        continue;
      }
      let jb = k;
      while (
        jb > 0 &&
        Math.hypot((coords[jb][0] - coords[k][0]) * mLat, (coords[jb][1] - coords[k][1]) * mLon) < 9
      )
        jb--;
      let jf = k;
      while (
        jf < coords.length - 1 &&
        Math.hypot((coords[jf][0] - coords[k][0]) * mLat, (coords[jf][1] - coords[k][1]) * mLon) < 9
      )
        jf++;
      if (jb === k || jf === k) continue;
      const bIn = bearing(coords[jb], coords[k], mLat, mLon),
        bOut = bearing(coords[k], coords[jf], mLat, mLon);
      const d = wrap(bOut - bIn),
        ad = Math.abs(d);
      const node = recs[i].dir ? G.eFrom[recs[i].e] : G.eTo[recs[i].e];
      const dg = degMode(node),
        n2 = nameOf(recs[i + 1]),
        nameChange = n2 && n2 !== nameOf(recs[i]);
      const keep = (ad >= 30 && dg >= 3) || ad >= 60 || (nameChange && ad >= 15 && dg >= 3);
      if (keep) cand.push({ i, endI: i, k, bIn, bOut, d, ad, name: n2 });
    }
    // 2) близькі маневри (<25 м) зливаємо в один із сумарним кутом
    const merged = [];
    for (const c of cand) {
      const prev = merged[merged.length - 1];
      if (!c.via && prev && !prev.via && cumLen[c.i] - cumLen[prev.endI] < 25) {
        prev.bOut = c.bOut;
        prev.d = wrap(prev.bOut - prev.bIn);
        prev.ad = Math.abs(prev.d);
        prev.endI = c.i;
        prev.name = c.name || prev.name;
      } else merged.push(Object.assign({}, c));
    }
    const finalM = merged.filter((m) => m.via || (m.ad >= 30 && !(m.ad > 160 && cumLen[m.i] < 80))); // розворот у перші 80 м — артефакт прив'язки точки
    // 3) кроки
    const steps = [];
    let cur = {
        dist: 0,
        time: 0,
        name: nameOf(recs[0]),
        type: 'depart',
        mod: '',
        loc: out[0],
        k0: 0,
      },
      prevL = 0,
      prevT = 0;
    for (const m of finalM) {
      cur.dist = cumLen[m.i] - prevL;
      cur.time = cumTime[m.i] - prevT;
      cur.k1 = m.k;
      steps.push(cur);
      prevL = cumLen[m.i];
      prevT = cumTime[m.i];
      if (m.via) {
        steps.push({
          dist: 0,
          time: 0,
          name: '',
          type: 'arrive',
          mod: '',
          loc: out[m.k],
          k0: m.k,
          k1: m.k,
        });
        cur = {
          dist: 0,
          time: 0,
          name: nameOf(recs[m.i + 1]),
          type: 'depart',
          mod: '',
          loc: out[m.k],
          k0: m.k,
        };
      } else {
        const mod =
          m.ad > 160
            ? 'uturn'
            : m.ad > 125
              ? m.d > 0
                ? 'sharp right'
                : 'sharp left'
              : m.ad > 60
                ? m.d > 0
                  ? 'right'
                  : 'left'
                : m.d > 0
                  ? 'slight right'
                  : 'slight left';
        cur = {
          dist: 0,
          time: 0,
          name: m.name || nameOf(recs[m.i]),
          type: 'turn',
          mod,
          loc: out[m.k],
          k0: m.k,
        };
      }
    }
    cur.dist = cumLen[recs.length - 1] - prevL;
    cur.time = cumTime[recs.length - 1] - prevT;
    cur.k1 = coords.length - 1;
    steps.push(cur);
    steps.push({
      dist: 0,
      time: 0,
      name: '',
      type: 'arrive',
      mod: '',
      loc: out[out.length - 1],
      k0: coords.length - 1,
      k1: coords.length - 1,
    });
    // безіменні тротуари й доріжки: беремо назву найближчої вулиці біля середини ділянки
    for (const st of steps) {
      if (st.name || st.type === 'arrive') continue;
      const mid = coords[(st.k0 + st.k1) >> 1];
      st.name = this.index.nearestNamed(mid[0], mid[1], 32);
    }
    const dist = lens.reduce((a, b) => a + b, 0),
      dur = times.reduce((a, b) => a + b, 0);
    return {
      coords: out,
      dist,
      dur,
      steps: steps.map((s) => [
        Math.round(s.dist * 10) / 10,
        Math.round(s.time * 10) / 10,
        s.name,
        s.type,
        s.mod,
        s.loc[0],
        s.loc[1],
      ]),
      edges: recs.map((r) => r.e),
    };
  }

  /** Основний маршрут і, якщо вдається, альтернативний (ребра першого маршруту штрафуються) */
  alternatives(wps, mode) {
    const r1 = this.route(wps, mode);
    const out = [r1];
    if (wps.length === 2) {
      try {
        const pen = new Float32Array(this.graph.E);
        for (const e of r1.edges) pen[e] = 1.9;
        const r2 = this.route(wps, mode, pen);
        const s1 = new Set(r1.edges);
        let shared = 0,
          tot = 0;
        for (const e of r2.edges) {
          tot += this.graph.eLen[e];
          if (s1.has(e)) shared += this.graph.eLen[e];
        }
        if (tot > 0 && shared / tot < 0.75 && r2.dist < r1.dist * 1.5) out.push(r2);
      } catch (e) {
        /* альтернативи немає */
      }
    }
    return out;
  }
}
