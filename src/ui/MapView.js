import { clamp, DEG } from '../core/math.js';
import { nextTurn } from '../app/maneuvers.js';

const FONT = 'Onest, system-ui, sans-serif';

/**
 * Полотно карти: підкладка, сітка, маршрут, розподіл імовірності, оцінка позиції, масштабна лінійка, чернеткові точки.
 * Лише малює; стан бере із сесії, налаштувань і Viewport.
 */
export class MapView {
  /**
   * @param {object} deps
   * @param {HTMLCanvasElement} deps.canvas
   * @param {import('../map/Viewport.js').Viewport} deps.viewport
   * @param {import('../map/tiles/TileLayer.js').TileLayer} deps.tiles
   * @param {import('./Theme.js').Theme} deps.theme
   * @param {import('../app/NavigationSession.js').NavigationSession} deps.session
   * @param {import('../app/Settings.js').Settings} deps.settings
   * @param {() => {lat:number, lon:number, role:string}[]} deps.draftPoints точки, які користувач вводить на вкладці «Маршрут»
   */
  constructor({ canvas, viewport, tiles, theme, session, settings, draftPoints }) {
    Object.assign(this, { canvas, viewport, tiles, theme, session, settings, draftPoints });
    this.ctx = canvas.getContext('2d');
  }

  /** Підганяє розмір полотна під елемент і щільність пікселів. */
  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.viewport.resize(r.width, r.height, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.viewport.W * this.viewport.dpr);
    this.canvas.height = Math.round(this.viewport.H * this.viewport.dpr);
  }

  render() {
    const { ctx, viewport: vp, theme } = this;
    ctx.setTransform(vp.dpr, 0, 0, vp.dpr, 0, 0);
    ctx.fillStyle = theme.colors.bg;
    ctx.fillRect(0, 0, vp.W, vp.H);
    this.tiles.draw(ctx, vp, theme.dark);
    if (!this.tiles.shown) this.#drawGrid();
    if (this.session.route) {
      this.#drawRoute();
      this.#drawBelief();
      this.#drawEstimate();
    }
    this.#drawDraftPoints();
    this.#drawScale();
  }

  #posScreen(s) {
    const ll = this.session.route.latLonAt(s);
    return this.viewport.toScreen(ll[0], ll[1]);
  }

  #strokePath(pts, width, color) {
    if (pts.length < 2) return;
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  /** Координатна сітка, коли підкладка недоступна. */
  #drawGrid() {
    const { ctx, viewport: vp } = this;
    const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    const ppm = 1 / vp.metersPerPixel;
    let g = steps[steps.length - 1];
    for (const s of steps) {
      if (s * ppm >= 70) {
        g = s;
        break;
      }
    }
    const gp = (g * ppm) / Math.cos(vp.lat * DEG); // у координатах Меркатора 1 м ≈ 1/cos(lat) px
    const cs = vp.worldCorners();
    const minX = Math.min(...cs.map((p) => p[0]));
    const maxX = Math.max(...cs.map((p) => p[0]));
    const minY = Math.min(...cs.map((p) => p[1]));
    const maxY = Math.max(...cs.map((p) => p[1]));
    if ((maxX - minX) / gp > 80 || (maxY - minY) / gp > 80) return;
    ctx.save();
    ctx.translate(vp.W / 2, vp.H / 2);
    ctx.rotate(vp.angle);
    ctx.translate(-vp.center[0], -vp.center[1]);
    ctx.strokeStyle = this.theme.colors.grid;
    ctx.lineWidth = 1 / Math.max(1, vp.dpr) + 0.5;
    ctx.beginPath();
    for (let x = Math.floor(minX / gp) * gp; x <= maxX; x += gp) {
      ctx.moveTo(x, minY);
      ctx.lineTo(x, maxY);
    }
    for (let y = Math.floor(minY / gp) * gp; y <= maxY; y += gp) {
      ctx.moveTo(minX, y);
      ctx.lineTo(maxX, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  #drawRoute() {
    const { ctx, viewport: vp, session } = this;
    const C = this.theme.colors;
    const route = session.route;
    const { pts, cum } = route;
    const sp = pts.map((p) => vp.toScreen(p[0], p[1]));
    const s = session.sDisp;
    let k = 0;
    while (k < cum.length - 2 && cum[k + 1] <= s) k++;
    const cut = this.#posScreen(s);
    const done = sp.slice(0, k + 1).concat([cut]);
    const rest = [cut].concat(sp.slice(k + 1));

    const alts = session.meta && session.meta.alts;
    if (!session.started && alts && alts.length > 1) {
      alts.forEach((a, i) => {
        if (i === session.meta.idx) return;
        const ap = a.coords.map((p) => vp.toScreen(p[0], p[1]));
        this.#strokePath(ap, 7, C.casing);
        this.#strokePath(ap, 4, C.done);
      });
    }
    this.#strokePath(sp, 11, C.casing);
    this.#strokePath(done, 6, C.done);
    this.#strokePath(rest, 6, C.route);

    if (vp.zoom >= 13.5) {
      const next = nextTurn(route, s);
      for (const t of route.turns) {
        if (t.type === 'arrive') continue;
        const p = this.#posScreen(t.s);
        ctx.beginPath();
        ctx.arc(p[0], p[1], t === next ? 8 : 3.6, 0, 7);
        if (t === next) {
          ctx.lineWidth = 3;
          ctx.strokeStyle = C.route;
          ctx.fillStyle = C.panel;
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = t.s < s ? C.done : C.panel;
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = t.s < s ? C.done : C.ink2;
          ctx.stroke();
        }
      }
    }
    const mark = (p, label, color) => {
      ctx.beginPath();
      ctx.arc(p[0], p[1], 11, 0, 7);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = C.casing;
      ctx.stroke();
      ctx.fillStyle = C.onRoute;
      ctx.font = `700 12px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, p[0], p[1] + 0.5);
    };
    mark(sp[0], 'A', C.done);
    mark(sp[sp.length - 1], 'B', C.route);
  }

  /** Хмара гіпотез: напівпрозорі кола вздовж маршруту. */
  #drawBelief() {
    const { ctx, session } = this;
    if (!this.settings.get('particles') || !session.dr || !session.started) return;
    const cloud = session.dr.cloud;
    const N = cloud.N;
    const stride = Math.max(1, Math.floor(N / 220));
    ctx.fillStyle = this.theme.colors.est;
    for (let i = 0; i < N; i += stride) {
      const p = this.#posScreen(cloud.s[i]);
      ctx.globalAlpha = clamp(0.05 * cloud.w[i] * N, 0.025, 0.22);
      ctx.beginPath();
      ctx.arc(p[0], p[1], 7, 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  #drawEstimate() {
    const { ctx, viewport: vp, session } = this;
    const C = this.theme.colors;
    const dr = session.dr;
    if (!dr || !session.started) return;
    const s = session.sDisp;
    const p = this.#posScreen(s);

    if (session.drBase && session.simulated) {
      // позиція без корекції за поворотами (для порівняння в симуляції)
      const b = this.#posScreen(session.drBase.sEst);
      ctx.save();
      ctx.translate(b[0], b[1]);
      ctx.beginPath();
      ctx.moveTo(0, -9);
      ctx.lineTo(9, 0);
      ctx.lineTo(0, 9);
      ctx.lineTo(-9, 0);
      ctx.closePath();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = C.base;
      ctx.stroke();
      ctx.restore();
    }
    // точність
    const radius = clamp(dr.sStd / vp.metersPerPixel, 11, 140);
    ctx.beginPath();
    ctx.arc(p[0], p[1], radius, 0, 7);
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = C.est;
    ctx.fill();
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = C.est;
    ctx.stroke();
    ctx.globalAlpha = 1;
    // справжня позиція в симуляції
    if (session.simulated) {
      const t = this.#posScreen(session.input.truth);
      ctx.beginPath();
      ctx.arc(t[0], t[1], 9, 0, 7);
      ctx.lineWidth = 3;
      ctx.strokeStyle = C.truth;
      ctx.stroke();
    }
    // стрілка компаса пристрою (абсолютний курс; на екрані з урахуванням повороту карти)
    if (this.settings.get('compassArrow') && dr.compassFresh) {
      const angle = (dr.compassHeading - vp.rot) * DEG;
      const r0 = 15;
      const r1 = 46;
      ctx.save();
      ctx.translate(p[0], p[1]);
      ctx.rotate(angle);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const path = () => {
        ctx.beginPath();
        ctx.moveTo(0, -r0);
        ctx.lineTo(0, -r1);
        ctx.moveTo(-6, -r1 + 9);
        ctx.lineTo(0, -r1);
        ctx.lineTo(6, -r1 + 9);
      };
      path();
      ctx.lineWidth = 6.5;
      ctx.strokeStyle = C.casing;
      ctx.stroke();
      path();
      ctx.lineWidth = 3;
      ctx.strokeStyle = C.ink;
      ctx.stroke();
      ctx.restore();
    }
    // позначка з напрямком руху
    const bearing = (session.route.bearingAt(s) - vp.rot) * DEG;
    ctx.save();
    ctx.translate(p[0], p[1]);
    ctx.rotate(bearing);
    ctx.beginPath();
    ctx.moveTo(0, -15);
    ctx.lineTo(6.5, -6);
    ctx.lineTo(-6.5, -6);
    ctx.closePath();
    ctx.fillStyle = C.est;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(p[0], p[1], 7.5, 0, 7);
    ctx.fillStyle = C.est;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = C.casing;
    ctx.stroke();
  }

  #drawScale() {
    const { ctx, viewport: vp, session } = this;
    const C = this.theme.colors;
    const ppm = 1 / vp.metersPerPixel;
    const candidates = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    let len = candidates[0];
    for (const c of candidates) {
      len = c;
      if (c * ppm >= 56) break;
    }
    const w = len * ppm;
    const x = 12;
    const y = vp.H - (session.simulated ? 118 : 34);
    ctx.lineWidth = 2;
    ctx.strokeStyle = C.ink;
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y - 5);
    ctx.stroke();
    ctx.fillStyle = C.ink;
    ctx.font = `500 11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(len >= 1000 ? len / 1000 + ' км' : len + ' м', x + 2, y - 7);
  }

  /** Точки, які користувач вводить на вкладці «Маршрут»: A, B та проміжні. */
  #drawDraftPoints() {
    const points = this.draftPoints();
    const { ctx, viewport: vp } = this;
    const C = this.theme.colors;
    for (const pt of points) {
      const p = vp.toScreen(pt.lat, pt.lon);
      ctx.beginPath();
      ctx.arc(p[0], p[1], 10, 0, 7);
      ctx.fillStyle = pt.role === 'to' ? C.route : pt.role === 'from' ? C.est : C.panel2;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = C.casing;
      ctx.stroke();
      ctx.fillStyle = pt.role === 'via' ? C.ink : C.onRoute;
      ctx.font = `700 11px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pt.role === 'from' ? 'A' : pt.role === 'to' ? 'B' : '•', p[0], p[1] + 0.5);
    }
  }
}
