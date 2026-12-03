import { clamp } from '../core/math.js';

const wrap180 = (d) => ((d + 540) % 360) - 180;

/**
 * Жести на карті: перетягування, щипок (масштаб + поворот двома пальцями), колесо миші
 * (Shift + колесо повертає карту) і дотик. Змінює Viewport і повідомляє про події через колбеки.
 */
export class GestureController {
  /**
   * @param {object} deps
   * @param {HTMLCanvasElement} deps.canvas
   * @param {import('../map/Viewport.js').Viewport} deps.viewport
   * @param {import('./UiState.js').UiState} deps.ui
   * @param {{onTap: (x:number, y:number) => void, onUnfollow: () => void, onManualRotate: () => void, onViewChange: () => void}} deps.handlers
   */
  constructor({ canvas, viewport, ui, handlers }) {
    Object.assign(this, { canvas, viewport, ui, handlers });
    this.pointers = new Map();
    this.gesture = null;
    canvas.addEventListener('pointerdown', (e) => this.#down(e));
    canvas.addEventListener('pointermove', (e) => this.#move(e));
    canvas.addEventListener('pointerup', (e) => this.#end(e));
    canvas.addEventListener('pointercancel', (e) => this.#end(e));
    canvas.addEventListener('wheel', (e) => this.#wheel(e), { passive: false });
  }

  #pinch() {
    const [a, b] = [...this.pointers.values()];
    return {
      d: Math.hypot(a.x - b.x, a.y - b.y),
      ang: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
      mx: (a.x + b.x) / 2,
      my: (a.y + b.y) / 2,
    };
  }

  #down(e) {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (this.pointers.size === 1) this.gesture = { moved: 0, t0: performance.now(), multi: false };
    if (this.pointers.size === 2 && this.gesture) {
      const p = this.#pinch();
      Object.assign(this.gesture, {
        multi: true,
        moved: 1e3,
        d0: p.d,
        z0: this.viewport.zoom,
        prevAng: p.ang,
        preRot: 0,
        rotOn: false,
        r0: this.viewport.rot,
        rotAcc: 0,
        lastMx: p.mx,
        lastMy: p.my,
      });
    }
  }

  #move(e) {
    const p = this.pointers.get(e.pointerId);
    const g = this.gesture;
    if (!p || !g) return;
    const vp = this.viewport;
    const dx = e.offsetX - p.x;
    const dy = e.offsetY - p.y;
    p.x = e.offsetX;
    p.y = e.offsetY;
    g.moved += Math.abs(dx) + Math.abs(dy);
    if (this.pointers.size === 1 && g.moved > 5) {
      vp.pan(dx, dy);
      if (this.ui.follow) this.handlers.onUnfollow();
      this.handlers.onViewChange();
    } else if (this.pointers.size === 2 && g.d0 > 10) {
      const q = this.#pinch();
      const zoom = clamp(g.z0 + Math.log2(q.d / g.d0), 3, 19.5);
      // кут між пальцями: невелика «мертва зона», щоб масштабування не крутило карту
      const dAng = wrap180(q.ang - g.prevAng);
      g.prevAng = q.ang;
      if (!g.rotOn) {
        g.preRot += dAng;
        if (Math.abs(g.preRot) > 7) {
          g.rotOn = true;
          g.r0 = vp.rot;
          g.rotAcc = 0;
          this.handlers.onManualRotate();
        }
      } else g.rotAcc += dAng;
      const rot = g.rotOn ? (((g.r0 - g.rotAcc) % 360) + 360) % 360 : vp.rot;
      if (this.ui.follow) {
        vp.zoom = zoom; // у режимі стеження центр визначає позиція
        vp.rot = rot;
      } else vp.applyGesture(g.lastMx, g.lastMy, q.mx, q.my, zoom, rot);
      g.lastMx = q.mx;
      g.lastMy = q.my;
      this.handlers.onViewChange();
    }
  }

  #end(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (g && this.pointers.size === 0 && g.moved < 8 && performance.now() - g.t0 < 450)
      this.handlers.onTap(e.offsetX, e.offsetY);
    if (this.pointers.size === 1 && g) {
      g.multi = true;
      g.moved = 1e3;
    }
    if (this.pointers.size === 0) this.gesture = null;
  }

  #wheel(e) {
    e.preventDefault();
    const vp = this.viewport;
    if (e.shiftKey) {
      vp.rot = (((vp.rot + e.deltaY * 0.25) % 360) + 360) % 360; // Shift + колесо повертає карту
      this.handlers.onManualRotate();
    } else vp.zoom = vp.clampZoom(vp.zoom - Math.sign(e.deltaY) * 0.4);
    this.handlers.onViewChange();
  }
}
