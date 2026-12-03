import { Emitter } from '../core/Emitter.js';
import { headingFromEuler } from './heading.js';
import { isIOS } from './SensorAccess.js';

/**
 * Реальні датчики пристрою: DeviceMotion (акселерометр + гіроскоп), DeviceOrientation (компас),
 * а як запасний варіант Generic Sensor API.
 *
 * Події: 'sample' → {t, a:[x,y,z], r:[beta,gamma,alpha]}; 'compass' → {t, h, source};
 * 'failed' — за ~2 с не прийшло жодного кадру.
 */
export class DeviceSensorSource extends Emitter {
  /**
   * @param {import('./SensorAccess.js').SensorAccess} access
   * @param {{win?: any, now?: () => number}} [env]
   */
  constructor(access, { win = globalThis.window, now = () => performance.now() } = {}) {
    super();
    this.access = access;
    this.win = win;
    this.now = now;
    this.ios = isIOS(access.nav);
    this.reset();
    this.onMotion = this.onMotion.bind(this);
    this.onOrientation = this.onOrientation.bind(this);
  }

  reset() {
    this.motionCount = 0;
    this.noGyro = false;
    this.hz = 0;
    this.hzCount = 0;
    this.hzSince = this.now();
    this.compassSource = '';
    this.compassEvents = 0;
    this.generic = null;
    this.timer = 0;
  }

  /** @returns {Promise<boolean>} false, якщо браузер не віддає датчики руху */
  async start() {
    const api = this.access.api();
    if (!api.motion && !api.genericAcc) return false;
    await this.access.request(); // сам виклик іде синхронно з жесту користувача
    this.reset();
    const w = this.win;
    w.addEventListener('deviceorientationabsolute', this.onOrientation, true);
    w.addEventListener('deviceorientation', this.onOrientation, true);
    w.addEventListener('devicemotion', this.onMotion); // слухаємо навіть після відмови: деякі браузери відповідають помилково
    this.#watch(1);
    return true;
  }

  #watch(stage) {
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        if (this.motionCount > 0) return;
        if (stage === 1 && this.access.api().genericAcc && !this.generic) {
          this.#startGeneric();
          this.#watch(2);
          return;
        }
        this.emit('failed');
      },
      stage === 1 ? 1800 : 2000,
    );
  }

  /** Оновлює вимірювання частоти подій; викликається щокадру. */
  tick() {
    const t = this.now();
    if (t - this.hzSince >= 1000) {
      this.hz = (this.hzCount * 1000) / (t - this.hzSince);
      this.hzCount = 0;
      this.hzSince = t;
    }
  }

  #startGeneric() {
    const w = this.win;
    try {
      const gyroLast = [0, 0, 0];
      const K = 180 / Math.PI;
      const acc = new w.Accelerometer({ frequency: 60, referenceFrame: 'device' });
      let gyr = null;
      try {
        gyr = new w.Gyroscope({ frequency: 60, referenceFrame: 'device' });
        gyr.addEventListener('reading', () => {
          gyroLast[0] = gyr.x * K;
          gyroLast[1] = gyr.y * K;
          gyroLast[2] = gyr.z * K;
        });
        gyr.start();
      } catch {
        gyr = null;
      }
      acc.addEventListener('reading', () => {
        this.motionCount++;
        this.hzCount++;
        this.noGyro = !gyr;
        this.emit('sample', {
          t: (acc.timestamp || this.now()) / 1000,
          a: [acc.x, acc.y, acc.z],
          r: gyroLast.slice(),
        });
      });
      acc.start();
      this.generic = { acc, gyr };
    } catch {
      this.generic = null;
    }
  }

  onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    const r = e.rotationRate;
    const hasGyro = r && r.alpha != null && r.beta != null && r.gamma != null;
    if (!hasGyro) this.noGyro = true;
    this.motionCount++;
    this.hzCount++;
    const sign = this.ios ? -1 : 1; // iOS віддає прискорення з протилежним знаком
    const t = (e.timeStamp > 0 ? e.timeStamp : this.now()) / 1000;
    this.emit('sample', {
      t,
      a: [a.x * sign, a.y * sign, a.z * sign],
      r: hasGyro ? [r.beta, r.gamma, r.alpha] : [0, 0, 0],
    });
  }

  /** Курс пристрою від компаса: iOS дає webkitCompassHeading, Android (Chrome) — абсолютну орієнтацію. */
  onOrientation(e) {
    let h = null;
    let source = '';
    if (typeof e.webkitCompassHeading === 'number' && isFinite(e.webkitCompassHeading)) {
      h = e.webkitCompassHeading;
      source = 'iOS';
    } else if (
      (e.absolute === true || e.type === 'deviceorientationabsolute') &&
      e.alpha != null &&
      e.beta != null &&
      e.gamma != null
    ) {
      h = headingFromEuler(e.alpha, e.beta, e.gamma);
      source = 'абсолютна орієнтація';
    }
    if (h === null) return;
    this.compassSource = source;
    this.compassEvents++;
    this.emit('compass', { t: (e.timeStamp > 0 ? e.timeStamp : this.now()) / 1000, h, source });
  }

  stop() {
    const w = this.win;
    w.removeEventListener('devicemotion', this.onMotion);
    w.removeEventListener('deviceorientationabsolute', this.onOrientation, true);
    w.removeEventListener('deviceorientation', this.onOrientation, true);
    clearTimeout(this.timer);
    if (this.generic) {
      try {
        this.generic.acc.stop();
      } catch {
        /* ігноруємо */
      }
      try {
        if (this.generic.gyr) this.generic.gyr.stop();
      } catch {
        /* ігноруємо */
      }
      this.generic = null;
    }
  }
}
