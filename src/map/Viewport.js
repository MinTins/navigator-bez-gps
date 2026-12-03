import { DEG, clamp } from '../core/math.js';
import { worldPixel, unprojectPixel, metersPerPixel } from './geo.js';

export const MIN_ZOOM = 3;
export const MAX_ZOOM = 19.5;

/**
 * Видима область карти: центр (lat, lon), масштаб (дробовий zoom), поворот і розмір у CSS-пікселях.
 * Відповідає за перетворення «координати ↔ екран» і не знає про малювання чи DOM.
 */
export class Viewport {
  #lat;
  #lon;
  #zoom;
  #rot;
  #dirty = true;
  #center = [0, 0];
  #cos = 1;
  #sin = 0;

  constructor({ lat = 50.4501, lon = 30.5234, zoom = 15, rot = 0, width = 300, height = 300, dpr = 1 } = {}) {
    this.#lat = lat;
    this.#lon = lon;
    this.#zoom = zoom;
    this.#rot = rot;
    this.W = width;
    this.H = height;
    this.dpr = dpr;
  }

  // Зміна будь-якої з чотирьох величин лише позначає допоміжні дані застарілими; перерахунок відбувається ліниво.
  get lat() {
    return this.#lat;
  }
  set lat(v) {
    this.#lat = v;
    this.#dirty = true;
  }
  get lon() {
    return this.#lon;
  }
  set lon(v) {
    this.#lon = v;
    this.#dirty = true;
  }
  /** Масштаб (дробовий zoom). */
  get zoom() {
    return this.#zoom;
  }
  set zoom(v) {
    this.#zoom = v;
    this.#dirty = true;
  }
  /** Поворот карти, ° (0 — північ угорі). */
  get rot() {
    return this.#rot;
  }
  set rot(v) {
    this.#rot = v;
    this.#dirty = true;
  }

  #ensure() {
    if (!this.#dirty) return;
    this.#center = worldPixel(this.#lat, this.#lon, this.#zoom);
    const angle = -this.#rot * DEG;
    this.#cos = Math.cos(angle);
    this.#sin = Math.sin(angle);
    this.#dirty = false;
  }

  /** Центр у піксельних координатах світу на поточному масштабі. */
  get center() {
    this.#ensure();
    return this.#center;
  }
  get cos() {
    this.#ensure();
    return this.#cos;
  }
  get sin() {
    this.#ensure();
    return this.#sin;
  }
  /** Кут повороту полотна, рад (мінус поворот карти). */
  get angle() {
    return -this.#rot * DEG;
  }

  resize(width, height, dpr) {
    this.W = Math.max(50, width);
    this.H = Math.max(50, height);
    this.dpr = Math.min(3, dpr || 1);
  }

  get metersPerPixel() {
    return metersPerPixel(this.lat, this.zoom);
  }

  clampZoom(z) {
    return clamp(z, MIN_ZOOM, MAX_ZOOM);
  }

  /** [lat, lon] → екранні координати. */
  toScreen(lat, lon) {
    this.#ensure();
    const [x, y] = worldPixel(lat, lon, this.#zoom);
    const dx = x - this.#center[0];
    const dy = y - this.#center[1];
    return [this.W / 2 + dx * this.#cos - dy * this.#sin, this.H / 2 + dx * this.#sin + dy * this.#cos];
  }

  /** Екранні координати → піксель світу на поточному масштабі. */
  screenToWorld(px, py) {
    this.#ensure();
    const dx = px - this.W / 2;
    const dy = py - this.H / 2;
    return [
      this.#center[0] + dx * this.#cos + dy * this.#sin,
      this.#center[1] - dx * this.#sin + dy * this.#cos,
    ];
  }

  /** Екранні координати → [lat, lon]. */
  fromScreen(px, py) {
    const w = this.screenToWorld(px, py);
    return unprojectPixel(w[0], w[1], this.zoom);
  }

  /** Чотири кути екрана у світових пікселях (для вибору тайлів і сітки). */
  worldCorners() {
    return [
      [0, 0],
      [this.W, 0],
      [0, this.H],
      [this.W, this.H],
    ].map((p) => this.screenToWorld(p[0], p[1]));
  }

  /** Зсув центра на (dx, dy) екранних пікселів — перетягування пальцем. */
  pan(dx, dy) {
    const wx = dx * this.cos + dy * this.sin;
    const wy = -dx * this.sin + dy * this.cos;
    this.setCenterPixel(this.center[0] - wx, this.center[1] - wy);
  }

  setCenterPixel(x, y) {
    const ll = unprojectPixel(x, y, this.zoom);
    this.lat = ll[0];
    this.lon = ll[1];
  }

  setCenter(lat, lon) {
    this.lat = lat;
    this.lon = lon;
  }

  /**
   * Центрує на точці, зсунувши її вгору на overlay/2 пікселів (щоб її не закривала нижня панель).
   */
  centerOn(lat, lon, overlay = 0) {
    if (overlay <= 0) return this.setCenter(lat, lon);
    const mk = worldPixel(lat, lon, this.zoom);
    this.setCenterPixel(mk[0] + (overlay / 2) * this.sin, mk[1] + (overlay / 2) * this.cos);
  }

  /**
   * Змінює масштаб і поворот так, щоб точка карти під попередньою серединою пальців
   * опинилась під новою (щипок, поворот і зсув разом).
   */
  applyGesture(fromX, fromY, toX, toY, zoom, rot) {
    const ll0 = this.fromScreen(fromX, fromY);
    this.zoom = zoom;
    this.rot = rot;
    const s1 = this.toScreen(ll0[0], ll0[1]);
    const dx = s1[0] - toX;
    const dy = s1[1] - toY;
    this.setCenterPixel(
      this.center[0] + dx * this.cos + dy * this.sin,
      this.center[1] - dx * this.sin + dy * this.cos,
    );
  }

  /**
   * Підбирає масштаб і центр, щоб усі точки маршруту вмістилися.
   * @param {number[][]} pts [[lat, lon], …]
   * @param {{top?: number, bottom?: number, side?: number}} [margins] відступи від меж екрана, px
   */
  fitPoints(pts, { top = 128, bottom = 34, side = 35 } = {}) {
    let minLat = 90;
    let maxLat = -90;
    let minLon = 180;
    let maxLon = -180;
    for (const p of pts) {
      minLat = Math.min(minLat, p[0]);
      maxLat = Math.max(maxLat, p[0]);
      minLon = Math.min(minLon, p[1]);
      maxLon = Math.max(maxLon, p[1]);
    }
    const availW = Math.max(120, this.W - 2 * side);
    const availH = Math.max(100, this.H - top - bottom);
    let z = 19;
    for (; z > 3; z -= 0.25) {
      const p1 = worldPixel(minLat, minLon, z);
      const p2 = worldPixel(maxLat, maxLon, z);
      if (Math.abs(p2[0] - p1[0]) < availW && Math.abs(p1[1] - p2[1]) < availH) break;
    }
    const p1 = worldPixel(minLat, minLon, z);
    const p2 = worldPixel(maxLat, maxLon, z);
    const visibleCenterY = top + availH / 2;
    const ll = unprojectPixel((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2 + (this.H / 2 - visibleCenterY), z);
    this.lat = ll[0];
    this.lon = ll[1];
    this.zoom = z;
    this.rot = 0;
  }
}
