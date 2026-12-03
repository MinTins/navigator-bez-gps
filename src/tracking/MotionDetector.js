import { clamp } from '../core/math.js';

/**
 * Визначає, чи пристрій рухається. Пішки це «був крок за останні 1,5 с». В авто, на мото чи велосипеді
 * це рівень високочастотної вібрації відносно порога, який підлаштовується під шум конкретного датчика.
 * Також веде плавне згасання швидкості під час тиші та кривую розгону після старту.
 */
export class MotionDetector {
  /** @param {object} cfg */
  constructor(cfg) {
    this.cfg = cfg;
    this.lf = [0, 0, 9.81]; // повільна складова прискорення (для виділення вібрації)
    this.rms2 = 0;
    this.rms = 0; // швидке RMS вібрації
    this.rmsG2 = 0;
    this.rmsG = 0; // повільне RMS для воріт: коротка тиша не вимикає рух
    this.idle = null; // виміряний шум датчика в нерухомості
    this.idleN = 0;
    this.idleSum = 0;
    this.idleDone = false;
    this.thrOn = cfg.motionThr;
    this.moving = false;
    this.belowSince = null;
    this.ramp = 0; // поточна межа швидкості під час розгону, м/с
    this.movingSince = 0;
    this.fade = 1; // множник швидкості, що згасає в тиші
  }

  /** Ініціалізація першим кадром сенсорів */
  seed(ax, ay, az) {
    this.lf = [ax, ay, az];
  }

  /** Оновлює RMS вібрації (вище ~1 Гц) і повертає квадрат високочастотної складової */
  updateVibration(ax, ay, az, dt) {
    const lf = this.lf;
    const af = dt / (0.15 + dt);
    lf[0] += af * (ax - lf[0]);
    lf[1] += af * (ay - lf[1]);
    lf[2] += af * (az - lf[2]);
    const hp2 = (ax - lf[0]) ** 2 + (ay - lf[1]) ** 2 + (az - lf[2]) ** 2;
    this.rms2 += (dt / (0.6 + dt)) * (hp2 - this.rms2);
    this.rms = Math.sqrt(Math.max(0, this.rms2));
    return hp2;
  }

  /**
   * Шумова підлога датчика: вимірюємо в перші секунди нерухомості
   * (якщо користувач стартує на ходу, лишається типовий поріг).
   * @param {number} t поточний час
   * @param {number} t0 час першого кадру
   * @param {number} wmag модуль кутової швидкості, °/с
   */
  calibrate(t, t0, wmag) {
    const cfg = this.cfg;
    if (cfg.mode === 'walk') return;
    if (!this.idleDone) {
      const age = t - t0;
      if (age > 1.5 && age < 4.5 && wmag < 3 && this.rms < 0.05) {
        this.idleN++;
        this.idleSum += this.rms;
      }
      if (age >= 4.5) {
        this.idleDone = true;
        // вище 0,04 це не нерухомість, а їзда
        if (this.idleN >= 40 && this.idleSum / this.idleN < 0.04) this.idle = this.idleSum / this.idleN;
      }
    }
    // адаптація лише знижує поріг для тихих датчиків
    this.thrOn = this.idle != null ? clamp(2.0 * this.idle + 0.012, 0.03, cfg.motionThr) : cfg.motionThr;
  }

  /**
   * Оновлює стан «їдемо / стоїмо».
   * @returns {'stopped'|null} 'stopped', якщо щойно підтверджено зупинку
   */
  update(t, dt, hp2, lastStepT, pulseAt) {
    const cfg = this.cfg;
    this.rmsG2 += (dt / (1.5 + dt)) * (hp2 - this.rmsG2);
    this.rmsG = Math.sqrt(Math.max(0, this.rmsG2));
    if (cfg.mode === 'walk') {
      this.moving = t - lastStepT < 1.5;
    } else if (!this.moving) {
      if (this.rmsG > this.thrOn || this.rms > this.thrOn * (cfg.startFast || 2.2)) {
        this.moving = true;
        this.belowSince = null;
        this.movingSince = t;
        this.ramp = 0;
        this.fade = 1;
      }
    } else if (cfg.alwaysMoving) {
      this.fade = 1;
    } else if (this.rmsG < this.thrOn * 0.5) {
      // тиша: швидкість плавно згасає протягом hold; після помітного гальмування чекаємо недовго, інакше довго
      const hold = t - pulseAt < 6 ? cfg.pulseHold || 1.0 : cfg.stopHold;
      if (this.belowSince === null) this.belowSince = t;
      this.fade = Math.max(0, 1 - (t - this.belowSince) / hold);
      if (t - this.belowSince > hold) {
        this.moving = false;
        this.fade = 1;
        return 'stopped';
      }
    } else {
      this.belowSince = null;
      this.fade = Math.min(1, this.fade + dt);
    }
    return null;
  }

  /** Справжній поворот з відцентровим прискоренням означає рух, навіть якщо вібрація нижча за поріг */
  forceMoving(t) {
    this.moving = true;
    this.movingSince = t;
    this.belowSince = null;
    this.ramp = 0;
  }
}
