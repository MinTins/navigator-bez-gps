import { OfflinePack } from '../map/pack/OfflinePack.js';

/**
 * Тримач офлайн-пакета: завантажує файл у фоні й дає решті застосунку або готовий пакет, або `null`.
 * Інші модулі не знають, звідки взявся пакет.
 */
export class PackHolder {
  /** @param {OfflinePack|null} [pack] */
  constructor(pack = null) {
    /** @type {OfflinePack|null} */
    this.pack = pack;
    /** Чи очікується пакет (його передано або запущено завантаження). */
    this.enabled = pack !== null;
    /** Проміс, що завжди завершується успішно: значення — пакет або null. */
    this.ready = Promise.resolve(pack);
    this.error = null;
  }

  get loaded() {
    return this.pack !== null;
  }

  /** Починає завантаження; повторний виклик повертає той самий проміс. */
  load(url, fetchFn) {
    this.enabled = true;
    this.ready = OfflinePack.fromUrl(url, fetchFn).then(
      (pack) => {
        this.pack = pack;
        return pack;
      },
      (e) => {
        this.error = e;
        return null;
      },
    );
    return this.ready;
  }
}
