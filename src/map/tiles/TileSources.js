/**
 * Каталог джерел підкладки карти. Векторні (vector: true) малюються локально з тайлів MVT,
 * растрові завантажуються як картинки.
 */
export const TILE_SOURCES = {
  ofm: {
    name: 'OpenFreeMap (без ключів)',
    attr: 'OpenFreeMap © OpenMapTiles, дані OpenStreetMap',
    vector: true,
  },
  pack: {
    name: 'Вбудована карта (без інтернету)',
    attr: '© OpenStreetMap contributors, OpenFreeMap © OpenMapTiles (вбудований пакет)',
    vector: true,
  },
  osm: {
    name: 'OpenStreetMap',
    maxZ: 19,
    attr: '© OpenStreetMap contributors',
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  },
  osmde: {
    name: 'OSM Німеччина',
    maxZ: 19,
    attr: '© OpenStreetMap contributors',
    url: (z, x, y) => `https://tile.openstreetmap.de/${z}/${x}/${y}.png`,
  },
  esri: {
    name: 'Esri',
    maxZ: 19,
    attr: 'Tiles © Esri, DeLorme, NAVTEQ, OpenStreetMap contributors',
    url: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
  },
  topo: {
    name: 'OpenTopoMap',
    maxZ: 17,
    attr: '© OpenStreetMap contributors, SRTM | © OpenTopoMap (CC-BY-SA)',
    url: (z, x, y) => `https://${'abc'[(x + y) % 3]}.tile.opentopomap.org/${z}/${x}/${y}.png`,
  },
};

/** Порядок автоперемикання, коли джерело перестає віддавати тайли. */
export function tileOrder(hasPack) {
  return hasPack ? ['topo', 'ofm', 'pack', 'osm', 'osmde', 'esri'] : ['topo', 'ofm', 'osm', 'osmde', 'esri'];
}
