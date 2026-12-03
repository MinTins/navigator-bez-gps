/**
 * Розміщення підписів: малює текст із ореолом і не допускає накладання
 * прямокутників, що вже зайняті іншими підписами тайла.
 */
import { FONT } from './palette.js';

export class LabelPlacer {
  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {object} palette активна палітра
   * @param {number} k множник роздільності
   */
  constructor(ctx, palette, k) {
    this.ctx = ctx;
    this.palette = palette;
    this.k = k;
    /** @type {number[][]} зайняті прямокутники [x0, y0, x1, y1] */
    this.placed = [];
  }

  /** Чи перетинається прямокутник із уже розміщеним підписом. */
  hits(r) {
    return this.placed.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1]);
  }

  reserve(rect) {
    this.placed.push(rect);
  }

  #font(size, weight, italic) {
    return `${italic ? 'italic ' : ''}${weight} ${size * this.k}px ${FONT}`;
  }

  /** Ширина тексту в пікселях canvas. */
  measure(text, size, weight, italic = false) {
    this.ctx.font = this.#font(size, weight, italic);
    return this.ctx.measureText(text).width;
  }

  /** Малює підпис по центру (px, py), за потреби повернутий на кут `angle`. */
  draw(text, px, py, size, weight, color, angle = 0, italic = false, haloWidth = 3.2) {
    const ctx = this.ctx;
    ctx.font = this.#font(size, weight, italic);
    ctx.save();
    ctx.translate(px, py);
    if (angle) ctx.rotate(angle);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = haloWidth * this.k;
    ctx.strokeStyle = this.palette.halo;
    ctx.strokeText(text, 0, 0);
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }
}
