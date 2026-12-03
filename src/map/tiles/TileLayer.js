import { clamp } from '../../core/math.js';
import { decodeMVT } from '../mvt.js';
import { KEPT_PROPS, MAX_TILE_ZOOM } from '../render/palette.js';
import { TILE_SOURCES, tileOrder } from './TileSources.js';
import { RenderQueue } from './RenderQueue.js';
import { OpenFreeMapSource } from './OpenFreeMapSource.js';
import { looksBlocked } from './blockedTile.js';

const MAX_TILES_PER_FRAME = 60;
const DEAD_AFTER_FAILURES = 4;

/**
 * Шар підкладки карти: вибирає тайли для видимої області, завантажує або малює їх
 * (растрові з мережі, векторні з OpenFreeMap чи вбудованого пакета), кешує й сам перемикається на
 * запасне джерело, якщо поточне не відповідає.
 *
 * Шар не знає про DOM-вузли сторінки: canvas і Image створюються через `dom`, а повідомлення йдуть у `notify`.
 */
export class TileLayer {
  /**
   * @param {object} deps
   * @param {import('../../app/Settings.js').Settings} deps.settings
   * @param {import('../../services/PackHolder.js').PackHolder} deps.holder
   * @param {import('../../services/http.js').HttpClient} deps.http
   * @param {import('../render/VectorTileRenderer.js').VectorTileRenderer} deps.renderer
   * @param {import('../../app/storage.js').KeyValueStore} [deps.store]
   * @param {() => void} deps.onDirty запит на перемальовування
   * @param {(msg: string) => void} [deps.notify]
   * @param {{createCanvas?: () => HTMLCanvasElement, createImage?: () => HTMLImageElement}} [deps.dom]
   */
  constructor({ settings, holder, http, renderer, store, onDirty, notify = () => {}, dom = {} }) {
    this.settings = settings;
    this.holder = holder;
    this.renderer = renderer;
    this.onDirty = onDirty;
    this.notify = notify;
    this.createCanvas = dom.createCanvas || (() => document.createElement('canvas'));
    this.createImage = dom.createImage || (() => new Image());
    this.openFreeMap = new OpenFreeMapSource({ http, store });
    this.queue = new RenderQueue();
    this.tiles = new Map();
    this.stats = {};
    this.shown = false;
    this.scratch = null;
    this.src = this.#preferred();
  }

  /** Порядок автоперемикання з урахуванням наявності вбудованого пакета. */
  get order() {
    return tileOrder(this.holder.enabled);
  }

  #preferred() {
    const pref = this.settings.get('tileSource');
    return TILE_SOURCES[pref] && (pref !== 'pack' || this.holder.enabled) ? pref : 'topo';
  }

  #stat(k) {
    return this.stats[k] || (this.stats[k] = { ok: 0, fail: 0, checked: 0 });
  }

  isDead(k) {
    const s = this.#stat(k);
    return s.ok === 0 && s.fail >= DEAD_AFTER_FAILURES;
  }

  /** Підпис авторів поточної підкладки (порожній, якщо тайли не показано). */
  get attribution() {
    return this.shown && this.settings.get('tiles') ? TILE_SOURCES[this.src].attr : '';
  }

  /** Вибір джерела користувачем: очищує лічильники збоїв. */
  select(id) {
    this.src = TILE_SOURCES[id] ? id : 'topo';
    this.stats = {};
    this.onDirty();
  }

  /** Скидає кеш і лічильники (наприклад, після завантаження вбудованого пакета). */
  reset() {
    this.tiles.clear();
    this.queue.clear();
    this.stats = {};
    this.onDirty();
  }

  /** Стан для плашки під картою: поза межами пакета / жодне джерело не працює / все гаразд. */
  note(vp) {
    const pack = this.holder.pack;
    if (this.src === 'pack' && pack && !pack.contains(vp.lat, vp.lon))
      return { kind: 'outside', title: pack.title };
    const allDead =
      this.order.every((k) => this.isDead(k)) ||
      (this.settings.get('tileAuto') === false && this.isDead(this.src));
    return allDead && this.settings.get('tiles') ? { kind: 'offline' } : null;
  }

  #failed(src) {
    this.#stat(src).fail++;
    if (src !== this.src || !this.isDead(src)) return;
    if (this.settings.get('tileAuto') === false) return;
    const order = this.order;
    const i = order.indexOf(src);
    const next = order
      .slice(i + 1)
      .concat(order.slice(0, i))
      .find((k) => !this.isDead(k));
    if (next) {
      this.src = next;
      this.onDirty();
      this.notify(
        `${TILE_SOURCES[src].name} не віддає плитки. Перемикаю підкладку на ${TILE_SOURCES[next].name}.`,
      );
    }
  }

  #succeeded(src) {
    this.#stat(src).ok++;
    this.onDirty();
  }

  /**
   * Якщо стартували не з бажаного джерела, перевіряє, чи воно доступне, і переходить на нього.
   */
  probePreferred() {
    const pref = this.settings.get('tileSource');
    const def = TILE_SOURCES[pref];
    if (!def || this.src === pref || pref === 'pack') return;
    const done = (ok) => {
      if (ok && this.src !== pref) {
        this.src = pref;
        this.stats = {};
        this.onDirty();
      }
    };
    if (def.vector)
      this.openFreeMap.template().then(
        () => done(true),
        () => {},
      );
    else this.#probeImage(def.url(10, 596, 345)).then(done);
  }

  #probeImage(url) {
    return new Promise((resolve) => {
      const img = this.createImage();
      const timer = setTimeout(() => resolve(false), 8000);
      img.referrerPolicy = 'strict-origin-when-cross-origin';
      img.onload = () => {
        clearTimeout(timer);
        resolve(true);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      img.src = url;
    });
  }

  /* ---------------- малювання ---------------- */

  /**
   * Малює тайли, що покривають видиму область.
   * @param {CanvasRenderingContext2D} ctx
   * @param {import('../Viewport.js').Viewport} vp
   * @param {boolean} dark темна тема
   */
  draw(ctx, vp, dark) {
    this.shown = false;
    if (!this.settings.get('tiles')) return;
    const def = TILE_SOURCES[this.src];
    const maxNative = def.vector ? 20 : def.maxZ || 19; // далі збільшуємо тайли максимального масштабу
    const z = clamp(Math.round(vp.zoom), 2, maxNative);
    const sc = Math.pow(2, vp.zoom - z);
    const corners = vp.worldCorners();
    const xs = corners.map((p) => p[0] / sc);
    const ys = corners.map((p) => p[1] / sc);
    const n = Math.pow(2, z);
    const tx0 = clamp(Math.floor(Math.min(...xs) / 256), 0, n - 1);
    const tx1 = clamp(Math.floor(Math.max(...xs) / 256), 0, n - 1);
    const ty0 = clamp(Math.floor(Math.min(...ys) / 256), 0, n - 1);
    const ty1 = clamp(Math.floor(Math.max(...ys) / 256), 0, n - 1);
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > MAX_TILES_PER_FRAME) return;

    ctx.save();
    ctx.translate(vp.W / 2, vp.H / 2);
    ctx.rotate(vp.angle);
    ctx.translate(-vp.center[0], -vp.center[1]);
    let drawn = 0;
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const t = this.#tile(z, tx, ty, dark, vp.dpr);
        if (!t.ok) continue;
        if (t.img && t.dark !== dark) t.canvas = this.#themed(t, dark);
        ctx.drawImage(t.canvas, tx * 256 * sc, ty * 256 * sc, 256 * sc + 1.3, 256 * sc + 1.3);
        drawn++;
      }
    }
    ctx.restore();
    this.shown = drawn > 0;
  }

  #tile(z, x, y, dark, dpr) {
    const src = this.src;
    const key = `${src}${dark ? 'd' : 'l'}${dpr > 1.5 ? 2 : 1}/${z}/${x}/${y}`;
    let t = this.tiles.get(key);
    if (t) return t;
    const vector = TILE_SOURCES[src].vector;
    if (this.tiles.size > (vector ? 60 : 320)) this.tiles.delete(this.tiles.keys().next().value);
    t = { ok: false, canvas: null, img: null, dark };
    this.tiles.set(key, t);
    if (vector) this.#loadVector(t, key, src, z, x, y, dark, dpr > 1.5 ? 2 : 1);
    else this.#loadRaster(t, key, src, z, x, y, dark);
    return t;
  }

  #loadVector(t, key, src, z, x, y, dark, k) {
    const fail = () => {
      this.#failed(src);
      this.tiles.delete(key);
    };
    const finish = (layers, extra) => {
      this.queue.push(() => {
        t.canvas = this.renderer.render(layers, z, x, y, { dark, k, ...extra });
        t.ok = true;
        this.#succeeded(src);
      });
    };
    if (src === 'pack') {
      this.holder.ready
        .then((pack) => {
          if (!pack) throw new Error('пакет недоступний');
          const found = pack.findTile(z, x, y, (u8) => decodeMVT(u8, KEPT_PROPS));
          if (!found) return finish({}, {});
          let layers = found.layers;
          // дороги поза детальним центром беремо з графа
          if (!layers.transportation)
            layers = { ...layers, ...pack.syntheticRoads(found.zp, found.xp, found.yp, z) };
          finish(layers, { zp: found.zp, xp: found.xp, yp: found.yp });
        })
        .catch(fail);
      return;
    }
    const zp = Math.min(z, MAX_TILE_ZOOM);
    const scale = Math.pow(2, z - zp);
    this.openFreeMap
      .tile(zp, Math.floor(x / scale), Math.floor(y / scale))
      .then((layers) => finish(layers, {}), fail);
  }

  #loadRaster(t, key, src, z, x, y, dark) {
    const url = TILE_SOURCES[src].url(z, x, y);
    const failed = () => {
      this.#failed(src);
      this.tiles.delete(key);
    };
    const good = (img, check) => {
      if (check && this.#stat(src).checked++ < 6 && this.#isStub(img)) return failed();
      t.img = img;
      t.dark = dark;
      t.canvas = this.#themed(t, dark);
      t.ok = true;
      this.#succeeded(src);
    };
    // 1) з CORS, щоб мати змогу перевірити піксели; 2) якщо не вийшло, звичайне завантаження без перевірки
    const a = this.createImage();
    a.referrerPolicy = 'strict-origin-when-cross-origin';
    a.crossOrigin = 'anonymous';
    a.onload = () => good(a, true);
    a.onerror = () => {
      const b = this.createImage();
      b.referrerPolicy = 'strict-origin-when-cross-origin';
      b.onload = () => good(b, false);
      b.onerror = failed;
      b.src = url;
    };
    a.src = url;
  }

  #isStub(img) {
    if (!this.scratch) this.scratch = this.createCanvas();
    return looksBlocked(img, this.scratch);
  }

  /** Темна тема: фільтр застосовується один раз до тайла, а не щокадру. */
  #themed(t, dark) {
    t.dark = dark;
    if (!dark) return t.img;
    const c = this.createCanvas();
    c.width = c.height = 256;
    const x = c.getContext('2d');
    try {
      x.filter = 'invert(1) hue-rotate(180deg) brightness(0.8) contrast(0.85) saturate(0.6)';
    } catch {
      /* без фільтра */
    }
    x.drawImage(t.img, 0, 0, 256, 256);
    return c;
  }
}
