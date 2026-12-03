import { clamp } from '../core/math.js';
import { fmtLen } from '../app/format.js';
import { nextTurn } from '../app/maneuvers.js';

const FONT = 'Onest, system-ui, sans-serif';
const PAD = 14;

/** Смуга «Де я на маршруті»: маршрут одним рядком, розподіл імовірності позиції, повороти, оцінка й (у симуляції) справжня позиція. */
export class StripView {
  /**
   * @param {{canvas: HTMLCanvasElement, theme: import('./Theme.js').Theme,
   *          session: import('../app/NavigationSession.js').NavigationSession,
   *          ui: import('./UiState.js').UiState, dpr: () => number, onPick: (s:number) => void}} deps
   */
  constructor({ canvas, theme, session, ui, dpr, onPick }) {
    Object.assign(this, { canvas, theme, session, ui, dpr });
    this.ctx = canvas.getContext('2d');
    canvas.addEventListener('pointerup', (e) => {
      if (!session.route || !ui.fixArmed) return;
      const r = canvas.getBoundingClientRect();
      const f = clamp((e.clientX - r.left - PAD) / (r.width - 2 * PAD), 0, 1);
      onPick(f * session.route.length);
    });
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = this.dpr();
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
  }

  render() {
    const { ctx, session, ui } = this;
    const C = this.theme.colors;
    const dpr = this.dpr();
    const W = this.canvas.width / dpr;
    const H = this.canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const route = session.route;
    if (!route) return;
    const x0 = PAD;
    const x1 = W - PAD;
    const base = H - 25;
    const L = route.length;
    const X = (s) => x0 + (s / L) * (x1 - x0);

    // шкала
    ctx.lineWidth = 2;
    ctx.strokeStyle = C.line;
    ctx.beginPath();
    ctx.moveTo(x0, base);
    ctx.lineTo(x1, base);
    ctx.stroke();
    if (session.started) {
      ctx.strokeStyle = C.done;
      ctx.beginPath();
      ctx.moveTo(x0, base);
      ctx.lineTo(X(session.sDisp), base);
      ctx.stroke();
    }
    // розподіл імовірності
    if (session.dr && session.started) {
      const bins = Math.max(20, Math.floor((x1 - x0) / 3));
      const belief = session.dr.belief(bins);
      let max = 0;
      for (let i = 0; i < bins; i++) max = Math.max(max, belief[i]);
      const bw = (x1 - x0) / bins;
      ctx.fillStyle = C.est;
      ctx.globalAlpha = 0.5;
      for (let i = 0; i < bins; i++) {
        if (belief[i] <= 0) continue;
        const h = Math.max(1.5, (belief[i] / max) * (H - 52));
        ctx.fillRect(x0 + i * bw, base - 3 - h, Math.max(1, bw - 0.4), h);
      }
      ctx.globalAlpha = 1;
    }
    // повороти
    const next = nextTurn(route, session.sDisp);
    for (const t of route.turns) {
      if (t.type === 'arrive') continue;
      const x = X(t.s);
      ctx.strokeStyle = t === next ? C.route : session.started && t.s < session.sDisp ? C.done : C.ink2;
      ctx.lineWidth = t === next ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(x, base + 2);
      ctx.lineTo(x, base + (t === next ? 9 : 6));
      ctx.stroke();
    }
    // позначки старту й фінішу
    ctx.fillStyle = C.ink2;
    ctx.font = `500 11px ${FONT}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText('0', x0, H - 3);
    ctx.textAlign = 'right';
    ctx.fillText(fmtLen(L), x1, H - 3);
    // справжня позиція й база без корекції (симуляція)
    if (session.simulated) {
      const x = X(session.input.truth);
      ctx.strokeStyle = C.truth;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x, base, 6, 0, 7);
      ctx.stroke();
      if (session.drBase) {
        const xb = X(session.drBase.sEst);
        ctx.strokeStyle = C.base;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(xb, base - 7);
        ctx.lineTo(xb + 7, base);
        ctx.lineTo(xb, base + 7);
        ctx.lineTo(xb - 7, base);
        ctx.closePath();
        ctx.stroke();
      }
    }
    // оцінка
    const xe = X(session.sDisp);
    ctx.fillStyle = C.est;
    ctx.beginPath();
    ctx.arc(xe, base, 6, 0, 7);
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = C.panel;
    ctx.stroke();
    if (ui.fixArmed) {
      ctx.fillStyle = C.route;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText('Торкніться, щоб указати позицію', x1, 6);
    }
  }
}
