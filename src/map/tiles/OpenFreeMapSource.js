import { decodeMVT } from '../mvt.js';
import { KEPT_PROPS } from '../render/palette.js';
import { gunzipIfNeeded } from '../../core/gzip.js';

const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const CACHE_KEY = 'navigator-bez-gps.ofm.v1';
const CACHE_TTL_MS = 14 * 864e5;
const MAX_CACHED = 10;

/**
 * Векторні тайли OpenFreeMap (без ключів, CORS відкритий). Шаблон адреси тайлів береться з TileJSON і
 * запам'ятовується: без мережі використовується збережений шаблон (тайли можуть бути в кеші браузера).
 */
export class OpenFreeMapSource {
  /** @param {{http: import('../../services/http.js').HttpClient, store?: import('../../app/storage.js').KeyValueStore, now?: () => number}} deps */
  constructor({ http, store = null, now = () => Date.now() }) {
    this.http = http;
    this.store = store;
    this.now = now;
    this.templateUrl = null;
    this.loading = null;
    this.cache = new Map();
  }

  template() {
    if (this.templateUrl) return Promise.resolve(this.templateUrl);
    if (!this.loading) {
      this.loading = this.http.json(TILEJSON_URL, { timeout: 12000 }).then(
        (j) => {
          this.templateUrl = j.tiles[0];
          if (this.store) this.store.set(CACHE_KEY, { tpl: this.templateUrl, ts: this.now() });
          return this.templateUrl;
        },
        (e) => {
          this.loading = null;
          const saved = this.store && this.store.get(CACHE_KEY);
          const offline = e instanceof TypeError || e.name === 'AbortError';
          if (saved && saved.tpl && this.now() - saved.ts < CACHE_TTL_MS && offline) {
            this.templateUrl = saved.tpl;
            return saved.tpl;
          }
          throw e;
        },
      );
    }
    return this.loading;
  }

  /** Декодовані шари тайла даних (zp ≤ 14). Останні 10 тайлів кешуються. */
  tile(zp, xp, yp) {
    const key = `${zp}/${xp}/${yp}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const promise = (async () => {
      const tpl = await this.template();
      const url = tpl.replace('{z}', zp).replace('{x}', xp).replace('{y}', yp);
      const bytes = await this.http.bytes(url, { timeout: 25000 });
      return decodeMVT(await gunzipIfNeeded(bytes), KEPT_PROPS);
    })();
    this.cache.set(key, promise);
    promise.catch(() => this.cache.delete(key));
    while (this.cache.size > MAX_CACHED) this.cache.delete(this.cache.keys().next().value);
    return promise;
  }
}
