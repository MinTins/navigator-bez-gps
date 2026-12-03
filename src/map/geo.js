import { DEG } from '../core/math.js';

/** Піксельні координати Web Mercator на масштабі z (тайли 256 px). */
export function worldPixel(lat, lon, z) {
  const scale = 256 * Math.pow(2, z);
  const s = Math.sin(lat * DEG);
  return [((lon + 180) / 360) * scale, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale];
}

/** Обернене перетворення: піксель світу → [lat, lon]. */
export function unprojectPixel(x, y, z) {
  const scale = 256 * Math.pow(2, z);
  const n = Math.PI - (2 * Math.PI * y) / scale;
  return [Math.atan(Math.sinh(n)) / DEG, (x / scale) * 360 - 180];
}

/** Метрів в одному піксельі екрана на широті lat і масштабі zoom. */
export function metersPerPixel(lat, zoom) {
  return (156543.03392 * Math.cos(lat * DEG)) / Math.pow(2, zoom);
}
