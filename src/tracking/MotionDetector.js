import { clamp } from '../core/math.js';

/**
 * Визначає, чи пристрій рухається. Пішки це «був крок за останні 1,5 с». В авто, на мото чи велосипеді
 * це рівень високочастотної вібрації відносно порога, який підлаштовується під шум конкретного датчика.
 * Також веде плавне згасання швидкості під час тиші та кривую розгону після старту.
 *
 * Вібрація сама по собі ненадійна: на гладкому асфальті вона майже не відрізняється від шуму датчика, а двигун
 * на холостому ході вібрує як дорога. Тому «стоїмо» з'являється двома шляхами:
 *   швидкий — після справжнього гальмування (стійке поздовжнє прискорення, див. OrientationTracker) і тиші ~1 с;
 *   повільний — довга тиша без гальмування (`stopHold`), поки вона не обірвалася жодним сплеском вібрації.
 * Повороти й удари гальмуванням не вважаються.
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
    this.quietThr = cfg.motionThr * 0.5; // нижче цього рівня вібрація вважається «тишею»
    this.calN = 0;
    this.moving = false;
    this.stopKind = null; // 'brake' | 'quiet': як було підтверджено останню зупинку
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
      if (age > 1.5 && age < 4.5) {
        this.calN++;
        if (wmag < 3 && this.rms < 0.05) {
          this.idleN++;
          this.idleSum += this.rms;
        }
      }
      if (age >= 4.5) {
        this.idleDone = true;
        // вище 0,04 це не нерухомість, а їзда; якщо вікно було тихим лише подекуди (рушили на старті), оцінка
        // б'є по найтихіших миттєвостях і занижує шум, тож її не беремо
        if (this.idleN >= 40 && this.idleN >= 0.85 * this.calN && this.idleSum / this.idleN < 0.04) {
          this.idle = this.idleSum / this.idleN;
        }
      }
    }
    // адаптація лише знижує поріг для тихих датчиків
    this.thrOn = this.idle != null ? clamp(2.0 * this.idle + 0.012, 0.03, cfg.motionThr) : cfg.motionThr;
    // поріг «тиші» ніколи не нижчий за власний шум датчика, інакше нерухомість не розпізнати
    this.quietThr = Math.max(0.5 * this.thrOn, this.idle != null ? 1.4 * this.idle : 0);
  }

  /**
   * Оновлює стан «їдемо / стоїмо».
   * @param {{at:number, dv:number, v0:number, last:number}} brake останнє стійке гальмування
   * @returns {'stopped'|null} 'stopped', якщо щойно підтверджено зупинку
   */
  update(t, dt, hp2, lastStepT, brake) {
    const cfg = this.cfg;
    this.rmsG2 += (dt / (1.5 + dt)) * (hp2 - this.rmsG2);
    this.rmsG = Math.sqrt(Math.max(0, this.rmsG2));
    if (cfg.mode === 'walk') {
      this.moving = t - lastStepT < 1.5;
    } else if (!this.moving) {
      // повільна вібрація після гальмування ще не згасла, тож для старту потрібна й швидка (інакше зупинка миттю скасується)
      if (
        (this.rmsG > this.thrOn && this.rms > this.thrOn) ||
        this.rms > this.thrOn * (cfg.startFast || 2.2)
      ) {
        this.moving = true;
        this.belowSince = null;
        this.movingSince = t;
        this.ramp = 0;
        this.fade = 1;
      }
    } else if (cfg.alwaysMoving) {
      this.fade = 1;
    } else {
      // швидкий шлях: було гальмування, що зняло помітну частку швидкості, і від його кінця минуло трохи часу
      const braked =
        t - brake.at < cfg.brakeWindow && brake.dv >= Math.max(1.5, 0.5 * brake.v0) && t - brake.last > 0.7;
      const quiet = braked ? this.rms < this.quietThr * 1.15 : this.rmsG < this.quietThr;
      if (quiet) {
        if (this.belowSince === null) this.belowSince = t;
        const hold = braked ? cfg.pulseHold : cfg.stopHold;
        const since = braked ? Math.max(this.belowSince, brake.last) : this.belowSince;
        const el = t - since;
        // швидкість гасне плавно; без гальмування спершу довго нічого не змінюємо
        this.fade = braked ? Math.max(0, 1 - el / hold) : clamp(1 - (el - 0.5 * hold) / (0.5 * hold), 0, 1);
        if (el > hold) {
          this.moving = false;
          this.fade = 1;
          this.stopKind = braked ? 'brake' : 'quiet';
          return 'stopped';
        }
      } else {
        this.belowSince = null;
        this.fade = Math.min(1, this.fade + dt);
      }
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
