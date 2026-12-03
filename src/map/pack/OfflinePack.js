import { RoadGraph } from './RoadGraph.js';
import { EdgeIndex } from './EdgeIndex.js';
import { RoadRouter } from './RoadRouter.js';
import { PlaceSearch } from './PlaceSearch.js';
import { TileStore } from './TileStore.js';
import { gunzipIfNeeded } from '../../core/gzip.js';

const MAGIC = 'DRP1';
/** Метрів в одиниці E5 (1e-5°) по широті */
const M_LAT = 1.11195;

/**
 * Офлайн-пакет області: векторні тайли, граф доріг і пошуковий індекс в одному файлі (формат DRP1,
 * див. docs/DATA_PACK_FORMAT.md). Працює без мережі: карта, маршрути (пішки, вело, авто) і пошук.
 *
 * Клас — фасад над чотирма спеціалізованими об'єктами:
 * TileStore (тайли), EdgeIndex (просторовий індекс), RoadRouter (A*), PlaceSearch (пошук).
 */
export class OfflinePack {
  /** @param {object} parts результат розбору контейнера */
  constructor({ meta, tiles, graph, search }) {
    this.meta = meta;
    this.bbox = meta.bbox;
    this.title = meta.title;
    this.core = meta.core || null;
    this.tiles = tiles;
    this.graph = graph;
    this.index = new EdgeIndex(graph, search);
    this.router = new RoadRouter(graph, this.index, search, this);
    this.places = new PlaceSearch(search, meta.bbox);
  }

  /**
   * Завантажує пакет за адресою (gzip або без стиснення).
   * @param {string} url
   * @param {typeof fetch} [fetchFn]
   */
  static async fromUrl(url, fetchFn = fetch) {
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`Не вдалося завантажити пакет карти (HTTP ${res.status})`);
    return OfflinePack.fromBytes(new Uint8Array(await res.arrayBuffer()));
  }

  /** @param {Uint8Array} bytes вміст файлу (gzip розпізнається за сигнатурою 1f 8b) */
  static async fromBytes(bytes) {
    const U8 = await gunzipIfNeeded(bytes);
    if (String.fromCharCode(U8[0], U8[1], U8[2], U8[3]) !== MAGIC) throw new Error('Некоректний пакет карти');
    const dv = new DataView(U8.buffer, U8.byteOffset, U8.byteLength);
    const hl = dv.getUint32(4, true);
    const meta = JSON.parse(new TextDecoder().decode(U8.subarray(8, 8 + hl)));
    const dataStart = 8 + hl + (-hl & 3);

    // граф: послідовні типізовані масиви, вирівняні по 4 байти
    const { nodes: N, edges: E, shape: M } = meta.graph;
    let o = dataStart + meta.sections.graph.off;
    const take = (T, n) => {
      const bytesLen = n * T.BYTES_PER_ELEMENT;
      const a = new T(U8.buffer, U8.byteOffset + o, n);
      o += bytesLen + (-bytesLen & 3);
      return a;
    };
    const arrays = {
      N,
      E,
      M,
      nodeLat: take(Int32Array, N),
      nodeLon: take(Int32Array, N),
      eFrom: take(Uint32Array, E),
      eTo: take(Uint32Array, E),
      eCls: take(Uint8Array, E),
      eFlags: take(Uint8Array, E),
      eName: take(Uint32Array, E),
      eOff: take(Uint32Array, E + 1),
      shape: take(Int16Array, 2 * M),
    };
    const midLat = (meta.bbox[0] + meta.bbox[2]) / 2;
    const graph = new RoadGraph(arrays, M_LAT, M_LAT * Math.cos((midLat * Math.PI) / 180));

    const sec = meta.sections.search;
    const search = JSON.parse(
      new TextDecoder().decode(U8.subarray(dataStart + sec.off, dataStart + sec.off + sec.len)),
    );
    const tiles = new TileStore(U8, dataStart + meta.sections.tiles.off, meta.tiles);
    return new OfflinePack({ meta, tiles, graph, search });
  }

  /** Чи лежить точка в межах покритої області */
  contains(lat, lon) {
    const b = this.bbox;
    return lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3];
  }

  /** Найдетальніший наявний тайл для екранного тайла */
  findTile(z, x, y, decode) {
    return this.tiles.find(z, x, y, decode);
  }

  /** Дороги з графа для тайла, якого немає в детальній частині пакета */
  syntheticRoads(zp, xp, yp, zDisp) {
    return this.index.syntheticRoads(zp, xp, yp, zDisp);
  }

  /** Будує просторову сітку наперед (інакше вона будується при першому запиті) */
  warm() {
    this.index.warm();
  }

  /** Основний маршрут і, якщо вдається, альтернативний */
  route(waypoints, mode) {
    return this.router.alternatives(waypoints, mode);
  }

  /** Пошук адрес і місць */
  search(query, limit, near) {
    return this.places.search(query, limit, near);
  }
}
