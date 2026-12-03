import { DEG, EARTH_RADIUS, clamp } from '../core/math.js';

/**
 * Модель маршруту: полілінія, перевибірка кожен 1 м, розгорнутий курс, профіль швидкості й список маневрів.
 * Не залежить від DOM, тому повністю тестується в Node.
 */

const MODIFIER_ANGLE = {
  uturn: 180,
  'sharp right': 135,
  right: 90,
  'slight right': 40,
  straight: 0,
  'slight left': -40,
  left: -90,
  'sharp left': -135,
};
export const DEFAULT_SPEED = { walk: 1.35, bike: 4.2, moto: 12, car: 11 };
const MANEUVER_TYPES = new Set([
  'turn',
  'end of road',
  'fork',
  'merge',
  'on ramp',
  'off ramp',
  'roundabout',
  'rotary',
  'roundabout turn',
  'exit roundabout',
  'exit rotary',
  'continue',
  'new name',
  'arrive',
]);

/* ---------------- Route ---------------- */
export class Route {
  /**
   * @param latlon [[lat,lon],...]
   * @param opts {steps:[[dist,dur,name,type,modifier,lat,lon],...], stepsMode:'walk'|'bike'|'car', title}
   */
  constructor(latlon, opts) {
    opts = opts || {};
    const pts = [];
    for (const p of latlon) {
      const q = pts[pts.length - 1];
      if (!q || Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) > 2e-6) pts.push([p[0], p[1]]);
    }
    if (pts.length < 2) throw new Error('Маршрут має містити щонайменше дві різні точки');
    this.pts = pts;
    this.title = opts.title || 'Маршрут';
    this.steps = opts.steps && opts.steps.length ? opts.steps : null;
    this.stepsMode = opts.stepsMode || 'car';
    let la = 0;
    for (const p of pts) la += p[0];
    this.lat0 = la / pts.length;
    this.lon0 = pts[0][1];
    this.kx = EARTH_RADIUS * Math.cos(this.lat0 * DEG) * DEG;
    this.ky = EARTH_RADIUS * DEG;
    const xy = pts.map((p) => [(p[1] - this.lon0) * this.kx, (p[0] - this.lat0) * this.ky]);
    const cum = [0];
    for (let i = 1; i < xy.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
    }
    this.xy = xy;
    this.cum = cum;
    const L = cum[cum.length - 1];
    this.length = L;

    // перевибірка кожен 1 м
    const n = Math.ceil(L) + 1;
    this.n = n;
    const X = new Float64Array(n),
      Y = new Float64Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = Math.min(i, L);
      while (j < cum.length - 2 && cum[j + 1] < s) j++;
      const seg = cum[j + 1] - cum[j] || 1;
      const f = clamp((s - cum[j]) / seg, 0, 1);
      X[i] = xy[j][0] + (xy[j + 1][0] - xy[j][0]) * f;
      Y[i] = xy[j][1] + (xy[j + 1][1] - xy[j][1]) * f;
    }
    this.X = X;
    this.Y = Y;
    this.theta = Route.unwrappedBearing(X, Y, 6);
    this._buildTurns();
    this.setProfile('walk');
  }

  /** Розгорнутий (unwrapped) курс у градусах, за годинниковою від півночі; хорда ±h м */
  static unwrappedBearing(X, Y, h) {
    const n = X.length,
      th = new Float64Array(n);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - h),
        i1 = Math.min(n - 1, i + h);
      let raw = prev;
      const dx = X[i1] - X[i0],
        dy = Y[i1] - Y[i0];
      if (Math.abs(dx) + Math.abs(dy) > 1e-6) raw = Math.atan2(dx, dy) / DEG;
      if (i > 0) raw += 360 * Math.round((th[i - 1] - raw) / 360);
      th[i] = raw;
      prev = raw;
    }
    return th;
  }

  thetaAt(s) {
    const x = clamp(s, 0, this.n - 1),
      i = Math.floor(x),
      f = x - i;
    const j = Math.min(i + 1, this.n - 1);
    return this.theta[i] * (1 - f) + this.theta[j] * f;
  }
  bearingAt(s) {
    return ((this.thetaAt(s) % 360) + 360) % 360;
  }
  xyAt(s) {
    const x = clamp(s, 0, this.n - 1),
      i = Math.floor(x),
      f = x - i,
      j = Math.min(i + 1, this.n - 1);
    return [this.X[i] * (1 - f) + this.X[j] * f, this.Y[i] * (1 - f) + this.Y[j] * f];
  }
  latLonAt(s) {
    const [x, y] = this.xyAt(s);
    return [this.lat0 + y / this.ky, this.lon0 + x / this.kx];
  }
  speedAt(s) {
    return this.V[clamp(Math.round(s), 0, this.n - 1)];
  }
  timeAt(s) {
    const x = clamp(s, 0, this.n - 1),
      i = Math.floor(x),
      f = x - i,
      j = Math.min(i + 1, this.n - 1);
    return this.T[i] * (1 - f) + this.T[j] * f;
  }

  /** Проєкція точки на маршрут → {s, dist} */
  project(lat, lon) {
    const px = (lon - this.lon0) * this.kx,
      py = (lat - this.lat0) * this.ky;
    let best = { s: 0, dist: Infinity };
    for (let i = 0; i < this.xy.length - 1; i++) {
      const [ax, ay] = this.xy[i],
        [bx, by] = this.xy[i + 1];
      const dx = bx - ax,
        dy = by - ay,
        l2 = dx * dx + dy * dy || 1;
      const t = clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
      const d = Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
      if (d < best.dist) best = { s: this.cum[i] + t * Math.sqrt(l2), dist: d };
    }
    return best;
  }

  /** Профіль «середньостатистичної» швидкості вздовж маршруту */
  setProfile(mode, aLatOpt) {
    const n = this.n,
      L = this.length;
    const V = new Float64Array(n);
    const base = DEFAULT_SPEED[mode] || 11;
    const useSteps = this.steps && this.stepsMode === mode;
    if (useSteps) {
      let acc = 0;
      const sum = this.steps.reduce((a, s) => a + s[0], 0) || 1;
      const scale = L / sum;
      for (const st of this.steps) {
        const d = st[0] * scale;
        if (d <= 0) continue;
        const v = st[1] > 0 ? clamp(st[0] / st[1], 0.5, 40) : base;
        for (let i = Math.round(acc); i < Math.min(n, Math.round(acc + d)); i++) V[i] = v;
        acc += d;
      }
      for (let i = 0; i < n; i++) if (!V[i]) V[i] = base;
    } else {
      V.fill(base);
    }
    if (mode !== 'walk') {
      // обмеження за кривизною: v ≤ sqrt(a_lat / κ)
      const aLat = aLatOpt || (mode === 'bike' ? 1.6 : 2.2);
      for (let i = 0; i < n; i++) {
        const i0 = Math.max(0, i - 5),
          i1 = Math.min(n - 1, i + 5);
        const kappa = (Math.abs(this.theta[i1] - this.theta[i0]) * DEG) / Math.max(1, i1 - i0);
        if (kappa > 1e-4) V[i] = Math.min(V[i], Math.max(2.5, Math.sqrt(aLat / kappa)));
      }
    }
    // згладжування ±8 м
    const S = new Float64Array(n);
    const w = 8;
    for (let i = 0; i < n; i++) {
      let a = 0,
        c = 0;
      for (let k = Math.max(0, i - w); k <= Math.min(n - 1, i + w); k++) {
        a += V[k];
        c++;
      }
      S[i] = a / c;
    }
    this.V = S;
    const T = new Float64Array(n);
    for (let i = 1; i < n; i++) T[i] = T[i - 1] + 1 / Math.max(0.5, S[i]);
    this.T = T;
    this.mode = mode;
  }

  _buildTurns() {
    const turns = [];
    const L = this.length;
    if (this.steps) {
      const sum = this.steps.reduce((a, s) => a + s[0], 0) || 1;
      const scale = L / sum;
      let acc = 0;
      this.steps.forEach((st, i) => {
        const [dist, , name, type, modifier] = st;
        if (i > 0 && MANEUVER_TYPES.has(type)) {
          const straight =
            (!modifier || modifier === 'straight') && (type === 'new name' || type === 'continue');
          if (!straight) {
            const lastStep = i === this.steps.length - 1;
            turns.push({
              s: type === 'arrive' && lastStep ? L : acc,
              type: type === 'arrive' && !lastStep ? 'via' : type,
              modifier,
              name: name || '',
              angle: type === 'arrive' ? 0 : MODIFIER_ANGLE[modifier] != null ? MODIFIER_ANGLE[modifier] : 0,
            });
          }
        }
        acc += dist * scale;
      });
      if (!turns.length || turns[turns.length - 1].type !== 'arrive')
        turns.push({ s: L, type: 'arrive', modifier: '', name: '', angle: 0 });
    } else {
      const th = this.theta,
        n = this.n,
        W = 10;
      let k = W;
      while (k < n - W) {
        const d = th[Math.min(n - 1, k + W)] - th[k - W];
        if (Math.abs(d) > 35) {
          let best = k,
            bd = Math.abs(d),
            kk = k;
          while (kk < n - W && Math.abs(th[Math.min(n - 1, kk + W)] - th[kk - W]) > 35) {
            const dd = Math.abs(th[Math.min(n - 1, kk + W)] - th[kk - W]);
            if (dd > bd) {
              bd = dd;
              best = kk;
            }
            kk++;
          }
          const ang = th[Math.min(n - 1, best + W)] - th[best - W];
          turns.push({
            s: best,
            type: 'turn',
            modifier: '',
            name: '',
            angle: ang,
          });
          k = kk + 15;
        } else k++;
      }
      turns.push({ s: L, type: 'arrive', modifier: '', name: '', angle: 0 });
    }
    this.turns = turns;
  }
}
