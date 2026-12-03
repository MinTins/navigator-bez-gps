/** Форматування чисел, відстаней і часу для інтерфейсу (українська локаль: десяткова кома). */

export const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',');
export const f2 = (x) => x.toFixed(2).replace('.', ',');

/** Відстань до маневру: «зараз», «80 м», «1,3 км». */
export function fmtDist(m) {
  if (m < 15) return 'зараз';
  if (m < 100) return Math.round(m / 10) * 10 + ' м';
  if (m < 1000) return Math.round(m / 50) * 50 + ' м';
  return f1(m / 1000) + ' км';
}

/** Довжина маршруту: «640 м», «12,4 км». */
export function fmtLen(m) {
  return m < 1000 ? Math.round(m) + ' м' : f1(m / 1000) + ' км';
}

/** Тривалість: «< 1 хв», «23 хв», «1 год 05 хв». */
export function fmtTime(sec) {
  if (!isFinite(sec)) return '—';
  if (sec < 45) return '< 1 хв';
  const m = Math.round(sec / 60);
  if (m < 60) return m + ' хв';
  return Math.floor(m / 60) + ' год ' + String(m % 60).padStart(2, '0') + ' хв';
}

/** Екранування тексту для вставки в HTML. */
export const escapeHtml = (t) =>
  String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export const MODE_LABELS = { walk: 'пішки', bike: 'вело', moto: 'мото', car: 'авто' };
