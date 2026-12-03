import { SPEED, MULT, FLAG, EDGE_PEN } from './roadCosts.js';

/**
 * Граф доріг офлайн-пакета у вигляді типізованих масивів (формат CSR для суміжності).
 * Ребро e з'єднує вузли eFrom[e] → eTo[e]; проміжні точки геометрії лежать у shape (дельти в E5-градусах).
 * Усі координати — цілі, у 1e-5 градуса; клас дороги — eCls[e]; прапори дозволу руху — eFlags[e].
 */
export class RoadGraph {
  /**
   * @param {object} arrays типізовані масиви, прочитані з пакета
   * @param {number} mLat метрів у одиниці E5 по широті
   * @param {number} mLon метрів у одиниці E5 по довготі
   */
  constructor(arrays, mLat, mLon) {
    Object.assign(this, arrays);
    this.mLat = mLat;
    this.mLon = mLon;
    this.#computeLengths();
    this.#buildAdjacency();
  }

  /** Довжини ребер, м */
  #computeLengths() {
    const { E, mLat, mLon } = this;
    this.eLen = new Float32Array(E);
    for (let e = 0; e < E; e++) {
      let la = this.nodeLat[this.eFrom[e]],
        lo = this.nodeLon[this.eFrom[e]],
        len = 0;
      for (let k = this.eOff[e]; k < this.eOff[e + 1]; k++) {
        const dla = this.shape[2 * k],
          dlo = this.shape[2 * k + 1];
        len += Math.hypot(dla * mLat, dlo * mLon);
        la += dla;
        lo += dlo;
      }
      len += Math.hypot((this.nodeLat[this.eTo[e]] - la) * mLat, (this.nodeLon[this.eTo[e]] - lo) * mLon);
      this.eLen[e] = len;
    }
  }

  /** Суміжність (CSR): запис = ребро*2 + напрямок (0: from→to, 1: to→from) */
  #buildAdjacency() {
    const { N, E } = this;
    const deg = new Uint32Array(N + 1);
    for (let e = 0; e < E; e++) {
      deg[this.eFrom[e] + 1]++;
      deg[this.eTo[e] + 1]++;
    }
    for (let i = 0; i < N; i++) deg[i + 1] += deg[i];
    this.adjStart = deg;
    this.adj = new Uint32Array(2 * E);
    const fill = new Uint32Array(N);
    for (let e = 0; e < E; e++) {
      const f = this.eFrom[e],
        t = this.eTo[e];
      this.adj[deg[f] + fill[f]++] = e * 2;
      this.adj[deg[t] + fill[t]++] = e * 2 + 1;
    }
  }

  /** Чи дозволено проїзд ребром e у напрямку dir для способу mode */
  allowed(e, dir, mode) {
    return (this.eFlags[e] & FLAG[mode][dir]) !== 0;
  }

  /** Вартість проходу всім ребром (с з урахуванням множників і штрафу) */
  edgeCost(e, mode) {
    return (this.eLen[e] / SPEED[mode][this.eCls[e]]) * MULT[mode][this.eCls[e]] + EDGE_PEN[mode];
  }

  /** Реальний час проходу частини ребра довжиною len, с */
  edgeTime(e, len, mode) {
    return len / SPEED[mode][this.eCls[e]] + EDGE_PEN[mode] * (len / this.eLen[e] || 0);
  }

  /** Точки ребра у порядку проходу, E5-цілі: [[lat,lon],…] */
  edgePts(e, dir) {
    let la = this.nodeLat[this.eFrom[e]],
      lo = this.nodeLon[this.eFrom[e]];
    const pts = [[la, lo]];
    for (let k = this.eOff[e]; k < this.eOff[e + 1]; k++) {
      la += this.shape[2 * k];
      lo += this.shape[2 * k + 1];
      pts.push([la, lo]);
    }
    pts.push([this.nodeLat[this.eTo[e]], this.nodeLon[this.eTo[e]]]);
    return dir ? pts.reverse() : pts;
  }

  /** Фрагмент ребра між відступами (м від початку «from»), у порядку offA → offB */
  edgeSlice(e, offA, offB) {
    const pts = this.edgePts(e, 0),
      cum = [0];
    for (let i = 1; i < pts.length; i++)
      cum.push(
        cum[i - 1] +
          Math.hypot((pts[i][0] - pts[i - 1][0]) * this.mLat, (pts[i][1] - pts[i - 1][1]) * this.mLon),
      );
    const total = cum[cum.length - 1] || 1,
      scale = this.eLen[e] / total;
    const at = (s) => {
      s = Math.max(0, Math.min(total, s / scale));
      let i = 1;
      while (i < cum.length - 1 && cum[i] < s) i++;
      const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
      return [
        pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t,
        pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t,
        i,
      ];
    };
    const a = Math.min(offA, offB),
      b = Math.max(offA, offB);
    const A = at(a),
      B = at(b);
    const out = [[A[0], A[1]]];
    for (let i = A[2]; i < B[2]; i++) out.push(pts[i]);
    out.push([B[0], B[1]]);
    return offA <= offB ? out : out.reverse();
  }
}
