import { HISTORY_LENGTH as HLEN } from './TrackHistory.js';

/**
 * Правдоподібності для фільтра частинок. Кожен клас порівнює вимірювання з тим, що «бачила б» частинка,
 * і перемножує її вагу на отриманий коефіцієнт (з температурою, щоб не вбивати гіпотези одним викидом).
 */

/**
 * Зміна курсу за вікно за гіроскопом проти зміни курсу маршруту на тій самій ділянці шляху кожної частинки.
 * Тримає залишок для діагностики й для компаса (чи добре позиція пояснює повороти).
 */
export class TurnLikelihood {
  constructor(dr) {
    this.dr = dr;
    this.residual = 25; // середня розбіжність за останній значний поворот, °
    this.residualAt = -100; // коли вона була виміряна
  }

  apply() {
    const dr = this.dr;
    const { s, w, N } = dr.cloud;
    const hist = dr.history.particles;
    const { route, cfg } = dr;
    const W = Math.min(cfg.turnWindow, HLEN - 1);
    const old = dr.history.slotBack(W);
    const dpsi = dr.orient.psi - dr.history.psi[old];
    const sig = cfg.turnSigma + 0.15 * Math.abs(dpsi);
    // у повороті корекція вагоміша
    const prio =
      cfg.turnAccel && cfg.turnAccelPrio && cfg.mode !== 'walk'
        ? 1 + 1.2 * Math.min(1, Math.abs(dpsi) / 45)
        : 1;
    let sum = 0;
    let res = 0;
    for (let i = 0; i < N; i++) {
      const dth = route.thetaAt(s[i]) - route.thetaAt(hist[i * HLEN + old]);
      res += w[i] * Math.abs(dpsi - dth);
      const e = (dpsi - dth) / sig;
      const lik = (1 - cfg.turnFloor) * Math.exp(-0.5 * e * e) + cfg.turnFloor;
      w[i] *= Math.pow(lik, cfg.turnTemper * prio);
      sum += w[i];
    }
    if (Math.abs(dpsi) > 25) {
      this.residual += (res - this.residual) * 0.3;
      this.residualAt = dr.lastT;
    }
    dr.cloud.normalize(sum);
  }

  /** Діагностика: виміряна гіроскопом зміна курсу за вікно проти зміни курсу маршруту біля оцінки */
  diagnostics() {
    const dr = this.dr;
    const W = Math.min(dr.cfg.turnWindow, HLEN - 1);
    const old = dr.history.slotBack(W);
    let sOld = 0;
    for (let i = 0; i < dr.cloud.N; i++) sOld += dr.cloud.w[i] * dr.history.particles[i * HLEN + old];
    return {
      meas: dr.orient.psi - dr.history.psi[old],
      route: dr.route.thetaAt(dr.cloud.sEst) - dr.route.thetaAt(sOld),
      window: W,
    };
  }
}

/** Швидкість частинки проти швидкості, виміряної за відцентровим прискоренням (діє лише під час повороту). */
export class CentrifugalSpeedLikelihood {
  constructor(dr) {
    this.dr = dr;
  }

  apply() {
    const dr = this.dr;
    const E = dr.orient.turnE;
    const vm = dr.orient.vTurn;
    if (E < 0.06 || vm < 1.5 || vm > 60) return;
    const { s, k, e, w, N } = dr.cloud;
    const { route, cfg } = dr;
    const sigma = cfg.turnSpeedSigma * vm + 0.8;
    const temper = cfg.turnSpeedTemper * Math.min(1, E / 0.3);
    let sum = 0;
    for (let i = 0; i < N; i++) {
      const v = route.speedAt(s[i]) * cfg.speedMul * k[i] * Math.exp(e[i]);
      const z = (v - vm) / sigma;
      w[i] *= Math.pow(0.85 * Math.exp(-0.5 * z * z) + 0.15, temper);
      sum += w[i];
    }
    dr.cloud.normalize(sum);
  }
}
