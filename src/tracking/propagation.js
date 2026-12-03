import { randn } from '../core/math.js';

/**
 * Стратегії просування частинок уздовж маршруту (патерн Strategy).
 * Пішки частинки рухає лічильник кроків, у транспорті — профіль швидкості маршруту з урахуванням розгону.
 * Обидві повертають середню зважену прирощену відстань за інтервал.
 */

export class WalkPropagation {
  /** @param {import('./DeadReckoner.js').DeadReckoner} dr */
  advance(dr) {
    const { s, k, w, N } = dr.cloud;
    const L = dr.route.length;
    const rng = dr.rng;
    const d = dr.steps.takeDistance();
    let meanDs = 0;
    if (d > 0) {
      for (let i = 0; i < N; i++) {
        const ds = Math.max(0, d * k[i] + randn(rng) * 0.05 * d);
        s[i] = Math.min(L, s[i] + ds);
        meanDs += w[i] * ds;
      }
    }
    return meanDs;
  }
}

export class VehiclePropagation {
  /**
   * @param {import('./DeadReckoner.js').DeadReckoner} dr
   * @param {number} dtp інтервал просування, с
   */
  advance(dr, dtp) {
    if (!dr.motion.moving) return 0;
    const { s, k, w, e, N } = dr.cloud;
    const { route, cfg, rng, motion } = dr;
    const L = route.length;
    const q = Math.sqrt(dtp);
    motion.ramp += cfg.accel * dtp;
    const decay = Math.exp(-dtp / 25);
    let meanDs = 0;
    for (let i = 0; i < N; i++) {
      e[i] = e[i] * decay + randn(rng) * 0.05 * q * 3;
      const v =
        Math.min(route.speedAt(s[i]) * cfg.speedMul * k[i] * Math.exp(e[i]), motion.ramp) * motion.fade;
      const ds = Math.max(0, v * dtp + randn(rng) * 0.25 * q);
      s[i] = Math.min(L, s[i] + ds);
      meanDs += w[i] * ds;
    }
    return meanDs;
  }
}
