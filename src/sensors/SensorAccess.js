/**
 * Доступ до датчиків руху в браузері: що підтримується, запит дозволу (iOS 13+, деякі Chrome),
 * діагностичні проби й порада користувачу, якщо дані не надходять.
 *
 * Усі залежності від глобального `window` передаються параметром, тому клас перевіряється в Node з підробним вікном.
 */

export const isIOS = (nav = globalThis.navigator) =>
  !!nav && (/iP(hone|ad|od)/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1));

export const isMobile = (nav = globalThis.navigator) =>
  !!nav && /Android|iP(hone|ad|od)|Mobile/i.test(nav.userAgent);

export const isAndroid = (nav = globalThis.navigator) => !!nav && /Android/i.test(nav.userAgent);

export class SensorAccess {
  /** @param {{win?: any, nav?: Navigator}} [env] */
  constructor({ win = globalThis.window, nav = globalThis.navigator } = {}) {
    this.win = win;
    this.nav = nav;
    this.asked = false;
    this.state = 'не запитували';
    this.states = [];
    this.inflight = null;
  }

  /** Які API доступні в цьому браузері. */
  api() {
    const w = this.win || {};
    const dm = typeof w.DeviceMotionEvent !== 'undefined';
    const dor = typeof w.DeviceOrientationEvent !== 'undefined';
    return {
      motion: dm,
      reqMotion: dm && typeof w.DeviceMotionEvent.requestPermission === 'function',
      reqOrient: dor && typeof w.DeviceOrientationEvent.requestPermission === 'function',
      genericAcc: typeof w.Accelerometer === 'function',
      genericGyro: typeof w.Gyroscope === 'function',
    };
  }

  /** Чи браузер взагалі питає дозвіл. */
  get needsPrompt() {
    const a = this.api();
    return a.reqMotion || a.reqOrient;
  }

  /**
   * Просить дозвіл. Має викликатися синхронно з обробника дотику (до будь-якого await),
   * інакше iOS і Chrome не покажуть запит.
   */
  request() {
    if (this.inflight) return this.inflight;
    if (this.asked && this.state === 'granted') return Promise.resolve(this);
    const w = this.win;
    const api = this.api();
    const calls = [];
    try {
      if (api.reqMotion) calls.push(w.DeviceMotionEvent.requestPermission());
    } catch (e) {
      calls.push(Promise.reject(e));
    }
    try {
      if (api.reqOrient) calls.push(w.DeviceOrientationEvent.requestPermission());
    } catch (e) {
      calls.push(Promise.reject(e));
    }
    if (!calls.length) {
      this.asked = false;
      this.state = 'запит не потрібен';
      return Promise.resolve(this);
    }
    this.inflight = Promise.allSettled(calls).then((res) => {
      this.asked = true;
      this.states = res.map((r) =>
        r.status === 'fulfilled'
          ? String(r.value)
          : 'помилка: ' + ((r.reason && (r.reason.name || r.reason.message)) || '?'),
      );
      this.state = this.states.includes('granted') ? 'granted' : this.states[0];
      this.inflight = null;
      return this;
    });
    return this.inflight;
  }

  /** Стан дозволів за Permissions API. */
  async permissionStates() {
    const out = {};
    for (const name of ['accelerometer', 'gyroscope', 'magnetometer']) {
      try {
        out[name] = (await this.nav.permissions.query({ name })).state;
      } catch {
        out[name] = 'недоступно';
      }
    }
    return out;
  }

  /** Слухає devicemotion `ms` мілісекунд і повертає, скільки подій прийшло. */
  probeMotion(ms) {
    const w = this.win;
    return new Promise((resolve) => {
      let events = 0;
      let gyro = false;
      const t0 = Date.now();
      const handler = (e) => {
        const a = e.accelerationIncludingGravity;
        if (!a || a.x == null) return;
        events++;
        if (e.rotationRate && e.rotationRate.alpha != null) gyro = true;
      };
      w.addEventListener('devicemotion', handler);
      setTimeout(() => {
        w.removeEventListener('devicemotion', handler);
        resolve({ events, hz: events / ((Date.now() - t0) / 1000), gyro });
      }, ms);
    });
  }

  /** Те саме для Generic Sensor API. */
  probeGeneric(ms) {
    const w = this.win;
    return new Promise((resolve) => {
      if (typeof w.Accelerometer !== 'function') return resolve({ readings: 0, error: 'API немає' });
      let readings = 0;
      let error = '';
      let sensor;
      try {
        sensor = new w.Accelerometer({ frequency: 30 });
        sensor.addEventListener('reading', () => readings++);
        sensor.addEventListener('error', (ev) => {
          error = (ev.error && (ev.error.name || ev.error.message)) || 'помилка';
        });
        sensor.start();
      } catch (e) {
        return resolve({ readings: 0, error: e.name || e.message });
      }
      setTimeout(() => {
        try {
          sensor.stop();
        } catch {
          /* ігноруємо */
        }
        resolve({ readings, error });
      }, ms);
    });
  }

  /** Порада з урахуванням середовища, якщо датчики мовчать. */
  advice() {
    const w = this.win || {};
    if (w.isSecureContext === false) {
      return 'Сторінка відкрита не через HTTPS, тому браузер вимикає датчики. Потрібне захищене з’єднання (хостинг із HTTPS, наприклад GitHub Pages).';
    }
    if (this.asked && this.state !== 'granted') {
      return isIOS(this.nav)
        ? `iOS відмовив у доступі до датчиків руху (${this.state}). Запит показується один раз за сеанс Safari: повністю закрийте Safari, відкрийте сторінку знову й одразу натисніть «Дозволити датчики».`
        : `Браузер відмовив у доступі до датчиків (${this.state}). У Chrome: ⋮ → Налаштування → Налаштування сайтів → Датчики руху → Дозволити, потім оновіть сторінку.`;
    }
    return isAndroid(this.nav)
      ? 'Датчики не надсилають даних. Перевірте в Chrome: ⋮ → Налаштування → Налаштування сайтів → Датчики руху, а також що режим економії заряду не вимикає датчики й екран увімкнений.'
      : 'Датчики не надсилають даних. Перевірте дозвіл для сайту, режим економії заряду й те, що пристрій має акселерометр та гіроскоп.';
  }
}
