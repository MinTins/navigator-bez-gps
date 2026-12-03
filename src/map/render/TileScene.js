/**
 * Геометрія одного тайла: перетворення координат тайла даних у пікселі canvas,
 * відсікання за видимою областю та групування об'єктів шару.
 *
 * Тайли даних мають максимум z14; для більших масштабів малюється піддіапазон
 * батьківського тайла (овер-зум), тому тайл даних (xp, yp, zp) може відрізнятися від (x, y, z).
 */
import { MAX_TILE_ZOOM } from './palette.js';

export class TileScene {
  /**
   * @param {Record<string, {extent:number, features:object[]}>} layers декодовані шари MVT
   * @param {number} z @param {number} x @param {number} y координати тайла, що малюється
   * @param {{k?:number, zp?:number, xp?:number, yp?:number}} [opts] k — множник роздільності
   */
  constructor(layers, z, x, y, opts = {}) {
    const k = opts.k || 1;
    const zp = opts.zp != null ? opts.zp : Math.min(z, MAX_TILE_ZOOM);
    const scale = Math.pow(2, z - zp);
    const xp = opts.xp != null ? opts.xp : Math.floor(x / scale);
    const yp = opts.yp != null ? opts.yp : Math.floor(y / scale);
    const sx = x - xp * scale;
    const sy = y - yp * scale;
    const size = 256 * k;
    const ext = (layers.water || layers.transportation || layers.building || { extent: 4096 }).extent || 4096;
    const f = (size * scale) / ext;

    this.layers = layers;
    this.z = z;
    this.k = k;
    this.size = size;
    /** Піксельний множник: одиниці тайла даних → піксели canvas. */
    this.f = f;
    /** Масштабування ширин ліній залежно від z (z16 = 1). */
    this.zw = Math.pow(2, (z - 16) * 0.85);
    this.ox = sx * size;
    this.oy = sy * size;

    const margin = (40 * k) / f;
    this.x0 = (sx / scale) * ext - margin;
    this.x1 = ((sx + 1) / scale) * ext + margin;
    this.y0 = (sy / scale) * ext - margin;
    this.y1 = ((sy + 1) / scale) * ext + margin;
  }

  X(v) {
    return v * this.f - this.ox;
  }

  Y(v) {
    return v * this.f - this.oy;
  }

  /** Чи перетинає габарит об'єкта видиму область (з полем 40 px). */
  visible(ft) {
    return ft.bbox[2] >= this.x0 && ft.bbox[0] <= this.x1 && ft.bbox[3] >= this.y0 && ft.bbox[1] <= this.y1;
  }

  /**
   * Групує видимі об'єкти шару за ключем; порожній ключ відкидає об'єкт.
   * @param {string} layer назва шару
   * @param {(props:object)=>string} keyFn
   * @param {number[]} [types] допустимі типи геометрії (1 точка, 2 лінія, 3 полігон)
   * @returns {Record<string, object[]>}
   */
  group(layer, keyFn, types) {
    const groups = {};
    const source = this.layers[layer];
    if (!source) return groups;
    for (const ft of source.features) {
      if (types && types.indexOf(ft.type) < 0) continue;
      if (!this.visible(ft)) continue;
      const key = keyFn(ft.props);
      if (!key) continue;
      (groups[key] || (groups[key] = [])).push(ft);
    }
    return groups;
  }

  /** Path2D із замкнених кілець полігонів. */
  polygonPath(list) {
    const path = new Path2D();
    for (const ft of list) {
      for (const r of ft.rings) {
        if (r.length < 6) continue;
        path.moveTo(this.X(r[0]), this.Y(r[1]));
        for (let i = 2; i < r.length; i += 2) path.lineTo(this.X(r[i]), this.Y(r[i + 1]));
        path.closePath();
      }
    }
    return path;
  }

  /** Path2D із ламаних ліній. */
  linePath(list) {
    const path = new Path2D();
    for (const ft of list) {
      for (const r of ft.rings) {
        if (r.length < 4) continue;
        path.moveTo(this.X(r[0]), this.Y(r[1]));
        for (let i = 2; i < r.length; i += 2) path.lineTo(this.X(r[i]), this.Y(r[i + 1]));
      }
    }
    return path;
  }
}
