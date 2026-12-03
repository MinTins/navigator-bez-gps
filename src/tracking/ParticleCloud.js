import { clamp, randn } from '../core/math.js';
import { HISTORY_LENGTH as HLEN } from './TrackHistory.js';

/**
 * Хмара гіпотез фільтра частинок. Кожна частинка — це припущення «я на відстані s від старту маршруту»
 * разом з індивідуальним темпом k і повільним відхиленням швидкості e (процес Орнштейна — Уленбека).
 * Клас відповідає лише за стан частинок: ініціалізацію, оцінку, ресемплінг і розподіл довіри.
 * Правдоподібність (ваги) обчислюють окремі класи з likelihood.js та CompassFusion.
 */
export class ParticleCloud {
  /**
   * @param {number} size кількість частинок
   * @param {import('../route/Route.js').Route} route
   * @param {() => number} rng
   * @param {import('./TrackHistory.js').TrackHistory} history
   * @param {object} cfg спільний (змінюваний) об'єкт конфігурації
   */
  constructor(size, route, rng, history, cfg) {
    this.N = size;
    this.route = route;
    this.rng = rng;
    this.history = history;
    this.cfg = cfg;
    this.s = new Float64Array(size); // положення вздовж маршруту, м
    this.k = new Float64Array(size); // темп відносно середнього
    this.w = new Float64Array(size).fill(1 / size); // ваги
    this.e = new Float64Array(size); // повільне відхилення швидкості (OU)
    this.neff = size;
    this.resampleCount = 0;
    this.sEst = 0;
    this.sStd = 0;
    this.kEst = 1;
  }

  /** Допустимий діапазон темпу k для поточного режиму */
  #kRange() {
    const cfg = this.cfg;
    return cfg.mode === 'walk' ? [cfg.kMinWalk || 0.65, cfg.kMaxWalk || 1.6] : [0.3, 3.4];
  }

  /** Початкове розсіювання навколо s0 зі стандартним відхиленням sd */
  initialize(s0, sd) {
    const { N, s, k, rng, cfg } = this;
    const walk = cfg.mode === 'walk';
    const ksd = cfg.kSpread != null ? cfg.kSpread : walk ? 0.14 : 0.3;
    const [kMin, kMax] = this.#kRange();
    const L = this.route.length;
    const hist = this.history.particles;
    for (let i = 0; i < N; i++) {
      s[i] = clamp(s0 + randn(rng) * sd, 0, L);
      k[i] = clamp(1 + randn(rng) * ksd, kMin, kMax);
      for (let h = 0; h < HLEN; h++) hist[i * HLEN + h] = s[i];
    }
    this.estimate();
  }

  /** Користувач підтвердив позицію: перерозподіляємо гіпотези навколо s */
  relocate(s, sd) {
    const { N, rng } = this;
    const L = this.route.length;
    const hist = this.history.particles;
    for (let i = 0; i < N; i++) {
      this.s[i] = clamp(s + randn(rng) * sd, 0, L);
      for (let h = 0; h < HLEN; h++) hist[i * HLEN + h] = this.s[i];
    }
    this.w.fill(1 / N);
    this.estimate();
  }

  /** Зважене середнє положення, темп і розкид */
  estimate() {
    const { s, k, w, N } = this;
    let m = 0;
    let mk = 0;
    for (let i = 0; i < N; i++) {
      m += w[i] * s[i];
      mk += w[i] * k[i];
    }
    let v = 0;
    for (let i = 0; i < N; i++) {
      const d = s[i] - m;
      v += w[i] * d * d;
    }
    this.sEst = m;
    this.kEst = mk;
    this.sStd = Math.sqrt(v);
  }

  /** Нормує ваги за сумою; якщо сума вироджена, скидає до рівномірних */
  normalize(sum) {
    const { w, N } = this;
    if (!(sum > 0)) {
      w.fill(1 / N);
      return;
    }
    for (let i = 0; i < N; i++) w[i] /= sum;
  }

  /** Гістограма довіри вздовж маршруту для смуги прогресу */
  belief(nBins) {
    const out = new Float32Array(nBins);
    const L = this.route.length;
    for (let i = 0; i < this.N; i++) {
      const b = Math.min(nBins - 1, Math.floor((this.s[i] / L) * nBins));
      out[b] += this.w[i];
    }
    return out;
  }

  /** Ресемплінг, якщо ефективна кількість частинок упала нижче половини */
  resampleIfDegenerate() {
    let sw = 0;
    for (let i = 0; i < this.N; i++) sw += this.w[i] * this.w[i];
    this.neff = 1 / sw;
    if (this.neff < 0.5 * this.N) this.#resample();
  }

  /** Систематичний ресемплінг із невеликим розсіюванням (jitter) */
  #resample() {
    const { s, k, w, N, rng, route } = this;
    const hist = this.history.particles;
    const ns = new Float64Array(N);
    const nk = new Float64Array(N);
    const ne = new Float64Array(N);
    const nh = new Float64Array(N * HLEN);
    const step = 1 / N;
    const u = rng() * step;
    let c = w[0];
    let j = 0;
    for (let i = 0; i < N; i++) {
      const target = u + i * step;
      while (target > c && j < N - 1) {
        j++;
        c += w[j];
      }
      ns[i] = s[j];
      nk[i] = k[j];
      ne[i] = this.e[j];
      for (let h = 0; h < HLEN; h++) nh[i * HLEN + h] = hist[j * HLEN + h];
    }
    const L = route.length;
    const [kMin, kMax] = this.#kRange();
    for (let i = 0; i < N; i++) {
      const jit = randn(rng) * 0.6;
      ns[i] = clamp(ns[i] + jit, 0, L);
      for (let h = 0; h < HLEN; h++) nh[i * HLEN + h] += jit;
      nk[i] = clamp(nk[i] * Math.exp(randn(rng) * (this.cfg.kJitter || 0.012)), kMin, kMax);
    }
    this.s = ns;
    this.k = nk;
    this.e = ne;
    this.history.particles = nh;
    this.w.fill(1 / N);
    this.neff = N;
    this.resampleCount++;
  }
}
