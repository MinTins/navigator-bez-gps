const GOOGLE_MODES = { walk: 'walking', bike: 'bicycling', moto: 'two-wheeler', car: 'driving' };
const OSM_ENGINES = {
  walk: 'fossgis_osrm_foot',
  bike: 'fossgis_osrm_bike',
  moto: 'fossgis_osrm_car',
  car: 'fossgis_osrm_car',
};

/** Точки маршруту: збережені опорні точки, а якщо їх немає, — початок і кінець лінії. */
export function routeWaypoints(route, meta) {
  if (meta && meta.wps && meta.wps.length >= 2) return meta.wps;
  const last = route.pts[route.pts.length - 1];
  return [
    { lat: route.pts[0][0], lon: route.pts[0][1] },
    { lat: last[0], lon: last[1] },
  ];
}

/**
 * Посилання на цей маршрут в інших сервісах і для поширення.
 * @param {import('./Route.js').Route} route
 * @param {{wps?: {lat:number, lon:number}[]}|null} meta
 * @param {string} mode walk | bike | moto | car
 * @param {string} pageUrl адреса сторінки без хеша (для посилання «поділитися»)
 */
export function buildExternalLinks(route, meta, mode, pageUrl) {
  const pts = routeWaypoints(route, meta);
  const f = (p) => p.lat.toFixed(6) + ',' + p.lon.toFixed(6);
  const origin = pts[0];
  const dest = pts[pts.length - 1];
  const via = pts.slice(1, -1);
  return {
    google:
      'https://www.google.com/maps/dir/?api=1&origin=' +
      f(origin) +
      '&destination=' +
      f(dest) +
      '&travelmode=' +
      GOOGLE_MODES[mode] +
      (via.length ? '&waypoints=' + via.map(f).join('%7C') : ''),
    waze: 'https://waze.com/ul?ll=' + f(dest) + '&navigate=yes',
    osm:
      'https://www.openstreetmap.org/directions?engine=' +
      OSM_ENGINES[mode] +
      '&route=' +
      encodeURIComponent(pts.map(f).join(';')),
    share: pageUrl.split('#')[0] + '#r=' + pts.map(f).join(';') + '&m=' + mode,
  };
}

/** Розбирає хеш сторінки виду #r=lat,lon;lat,lon&m=walk. */
export function parseShareHash(hash, parseCoordText) {
  const m = /^#r=([^&]+)(?:&m=(walk|bike|moto|car))?/.exec(hash || '');
  if (!m) return null;
  const pts = decodeURIComponent(m[1]).split(';').map(parseCoordText).filter(Boolean);
  return pts.length >= 2 ? { pts, mode: m[2] } : null;
}
