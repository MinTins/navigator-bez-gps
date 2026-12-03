/**
 * Базові математичні утиліти: кути, обмеження, детермінований генератор випадкових чисел.
 * Усі функції чисті й не залежать від DOM, тому однаково працюють у браузері й у Node.
 */

export const DEG = Math.PI / 180;
/** Середній радіус Землі, м */
export const EARTH_RADIUS = 6371008.8;

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

/** Різниця кутів у градусах, приведена до діапазону [-180, 180) */
export const wrap180 = (d) => ((((d + 180) % 360) + 360) % 360) - 180;

/**
 * Детермінований генератор псевдовипадкових чисел (mulberry32).
 * Потрібен, щоб симуляції й тести були відтворюваними.
 * @param {number} a початкове значення (seed)
 * @returns {() => number} функція, що повертає числа з [0, 1)
 */
export function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Нормально розподілене число (Box–Muller) за заданим генератором */
export function randn(rng) {
  let u = 0;
  while (u === 0) u = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}
