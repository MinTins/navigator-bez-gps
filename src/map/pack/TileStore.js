/**
 * Сховище векторних тайлів у бінарному пакеті: індекс (z/x/y → зсув, довжина) і кеш декодованих тайлів.
 */
export class TileStore {
  /**
   * @param {Uint8Array} bytes увесь розпакований пакет
   * @param {number} base зсув секції тайлів від початку пакета
   * @param {number[][]} index записи [z, x, y, зсув, довжина]
   */
  constructor(bytes, base, index) {
    this.bytes = bytes;
    this.base = base;
    this.index = new Map();
    this.cache = new Map();
    for (const t of index) this.index.set(t[0] + '/' + t[1] + '/' + t[2], [t[3], t[4]]);
  }

  get size() {
    return this.index.size;
  }

  #decodeCached(key, ent, decode) {
    let layers = this.cache.get(key);
    if (!layers) {
      const off = this.base + ent[0];
      layers = decode(this.bytes.subarray(off, off + ent[1]));
      this.cache.set(key, layers);
      while (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value);
    }
    return layers;
  }

  /**
   * Найдетальніший наявний тайл для екранного тайла (z,x,y): шукаємо вгору до z6.
   * @returns {{layers: object, zp: number, xp: number, yp: number} | null}
   */
  find(z, x, y, decode) {
    for (let zp = Math.min(z, 14); zp >= 6; zp--) {
      const sh = Math.pow(2, z - zp);
      const xp = Math.floor(x / sh);
      const yp = Math.floor(y / sh);
      const key = zp + '/' + xp + '/' + yp;
      const ent = this.index.get(key);
      if (ent) return { layers: this.#decodeCached(key, ent, decode), zp, xp, yp };
    }
    return null;
  }
}
