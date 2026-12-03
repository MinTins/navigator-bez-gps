import { clamp } from '../core/math.js';

/**
 * Лічильник кроків за вертикальним прискоренням. Сильний пік вище порога — це крок; слабші піки,
 * що повторюються в ритмі ходи (0,42…0,95 с), теж приймаються: так крок не губиться на поворотах чи в кишені.
 * Накопичену довжину кроків забирає фільтр через takeDistance().
 */
export class StepDetector {
  /** @param {object} cfg спільний об'єкт конфігурації (читається при кожному виклику) */
  constructor(cfg) {
    this.cfg = cfg;
    this.xp1 = 0;
    this.xp2 = 0;
    this.peakEnv = 0;
    this.lastStepT = -10;
    this.stepCount = 0;
    this.cadence = 1.8; // кроків за секунду
    this.pendingLen = 0; // довжина кроків, ще не додана до позиції, м
    this.wkChain = 0;
    this.wkDt = 0;
    this.wkLast = -10;
    this.weakSteps = 0;
    this.stepFlash = 0;
  }

  /** Довжина кроку з урахуванням частоти: швидша хода — довший крок */
  stepLength() {
    const f = clamp(this.cadence || 1.8, 1.0, 3.0);
    return this.cfg.stepLen * clamp(Math.sqrt(f / 1.8), 0.6, 1.4);
  }

  /** Повертає накопичену довжину кроків і обнуляє лічильник */
  takeDistance() {
    const d = this.pendingLen;
    this.pendingLen = 0;
    return d;
  }

  /**
   * @param {number} t час, с
   * @param {number} x відфільтроване вертикальне прискорення, м/с²
   * @param {number} dt крок часу, с
   */
  detect(t, x, dt) {
    const p1 = this.xp1;
    const p2 = this.xp2;
    if (p1 > p2 && p1 >= x) {
      const dtStep = t - this.lastStepT;
      const thr = Math.max(this.cfg.stepThr, 0.4 * this.peakEnv);
      const strong = p1 > thr;
      // ланцюжок слабких ударів, що повторюються рівномірно, — це ритм ходи навіть без жодного сильного кроку
      if (!strong && p1 > this.cfg.stepWeak) {
        const dtw = t - this.wkLast;
        if (
          this.wkLast > 0 &&
          dtw > 0.42 &&
          dtw < 0.95 &&
          (this.wkDt === 0 || Math.abs(dtw - this.wkDt) < 0.3 * this.wkDt)
        ) {
          this.wkChain++;
          this.wkDt = this.wkDt ? 0.6 * this.wkDt + 0.4 * dtw : dtw;
        } else if (dtw > 0.28) {
          this.wkChain = 0;
          this.wkDt = 0;
        }
        this.wkLast = t;
      }
      const rhythmKnown = this.stepCount > 4 && t - this.lastStepT < 2.2;
      const exp = 1 / Math.max(0.8, Math.min(3, this.cadence || 1.8));
      const weakInRhythm = rhythmKnown && dtStep > 0.62 * exp && dtStep < 1.45 * exp;
      const bootstrap = this.wkChain >= 3 && (dtStep > 1.2 || this.stepCount < 5);
      const weak = !strong && p1 > this.cfg.stepWeak && (weakInRhythm || this.wkChain >= 3);
      if ((strong || weak) && dtStep > 0.28) {
        if (dtStep < 1.3) this.cadence = this.stepCount ? 0.7 * this.cadence + 0.3 / dtStep : 1 / dtStep;
        this.peakEnv = this.peakEnv ? 0.75 * this.peakEnv + 0.25 * p1 : p1;
        this.lastStepT = t;
        this.stepCount++;
        this.stepFlash = t;
        if (weak) this.weakSteps++;
        if (this.cfg.mode === 'walk') {
          this.pendingLen += this.stepLength();
          if (bootstrap && weak && this.wkChain === 3) {
            // три удари ланцюжка до розпізнавання ритму теж були кроками
            this.pendingLen += 3 * this.stepLength();
            this.stepCount += 3;
          }
        }
      }
    }
    this.peakEnv *= 1 - 0.08 * dt; // обвідна піку спадає швидко: після слабшання ходи поріг швидко знижується
    this.xp2 = p1;
    this.xp1 = x;
  }
}
