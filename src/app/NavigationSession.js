import { Emitter } from '../core/Emitter.js';
import { mulberry32 } from '../core/math.js';
import { routeKind, speedBase, lateralAccel } from '../core/modes.js';
import { Route } from '../route/Route.js';
import { DeadReckoner } from '../tracking/DeadReckoner.js';
import { MarkerSmoother } from '../tracking/MarkerSmoother.js';
import { SimulatedSensorSource } from '../sensors/SimulatedSensorSource.js';
import { DeviceSensorSource } from '../sensors/DeviceSensorSource.js';
import { ScopeBuffer } from './ScopeBuffer.js';
import { fmtLen } from './format.js';

/** Налаштування, що змінюються «на льоту» без перезапуску руху: ключ налаштування → ключ конфігурації движка. */
const LIVE_CONFIG = {
  stepLen: 'stepLen',
  stepThr: 'stepThr',
  motionThr: 'motionThr',
  speedMul: 'speedMul',
  turnCorr: 'turnCorr',
  turnAccel: 'turnAccelSpeed',
  alwaysMoving: 'alwaysMoving',
  compass: 'compass',
};
/** Ці параметри не застосовуються до «базового» движка без корекції (він для порівняння). */
const NOT_FOR_BASELINE = new Set(['turnCorr', 'turnAccel', 'compass']);

/**
 * Сесія навігації: маршрут + движок + джерело датчиків + статистика. Не знає про DOM.
 *
 * Події:
 *   'route'   — задано новий маршрут;
 *   'update'  — змінився стан (старт, пауза, фініш, перенесення позиції);
 *   'status'  → {text, kind} — рядок стану для користувача;
 *   'notice'  → text — короткі повідомлення (тост);
 *   'failed'  — датчики не надсилають даних.
 */
export class NavigationSession extends Emitter {
  /**
   * @param {import('./Settings.js').Settings} settings
   * @param {{library?: import('./RouteLibrary.js').RouteLibrary,
   *          access?: import('../sensors/SensorAccess.js').SensorAccess,
   *          createSensorSource?: () => any, seed?: () => number}} [deps]
   */
  constructor(settings, { library, access, createSensorSource, seed } = {}) {
    super();
    this.settings = settings;
    this.library = library || null;
    this.access = access || null;
    this.createSensorSource = createSensorSource || (() => new DeviceSensorSource(this.access));
    this.seed = seed || (() => (Date.now() & 0xffff) + 1);

    this.route = null;
    this.meta = null;
    this.demoKey = null;
    this.dr = null;
    this.drBase = null;
    this.input = null; // активне джерело (SimulatedSensorSource | DeviceSensorSource)
    this.sourceKind = settings.get('source');
    this.smoother = new MarkerSmoother();
    this.scope = new ScopeBuffer();

    this.running = false;
    this.started = false;
    this.finished = false;
    this.sDisp = 0;
    this.vShow = 0;
    this.errors = { now: 0, baseNow: 0, max: 0, list: [], baseList: [] };
    this.log = [];
    this.#lastGap = null;
    this.#lastCompassEvent = null;

    settings.on('change', ({ key, value }) => this.#onSetting(key, value));
  }

  #lastGap;
  #lastCompassEvent;
  #resumeAcc = 0;
  #eventAcc = 0;
  #unsubscribe = [];

  get mode() {
    return this.settings.get('mode');
  }

  /** Симуляція активна (є справжня позиція для порівняння). */
  get simulated() {
    return this.input instanceof SimulatedSensorSource;
  }

  /* ---------------- маршрут і движок ---------------- */

  /** Конфігурація движка за поточними налаштуваннями. */
  engineConfig(extra) {
    const s = this.settings.snapshot();
    return Object.assign(
      {
        mode: s.mode,
        stepLen: s.stepLen,
        stepThr: s.stepThr,
        motionThr: s.motionThr,
        speedMul: s.speedMul * speedBase(s.mode),
        turnAccel: true,
        turnAccelSpeed: !!s.turnAccel,
        alwaysMoving: !!s.alwaysMoving,
        compass: s.compass,
        nParticles: s.nParticles,
        turnCorr: s.turnCorr,
        yawSign: s.invertYaw ? -1 : 1,
      },
      extra || {},
    );
  }

  /**
   * Задає новий маршрут і скидає движок.
   * @param {{coords:number[][], steps?:object[]|null, title?:string, stepsMode?:string, demoKey?:string|null, meta?:object}} spec
   */
  setRoute({ coords, steps, title, stepsMode, demoKey, meta }) {
    this.stop(true);
    const route = new Route(coords, { steps, stepsMode: stepsMode && routeKind(stepsMode), title });
    route.setProfile(routeKind(this.mode), lateralAccel(this.mode));
    this.route = route;
    this.demoKey = demoKey || null;
    const last = route.pts[route.pts.length - 1];
    this.meta = meta || {
      wps: [
        { lat: route.pts[0][0], lon: route.pts[0][1] },
        { lat: last[0], lon: last[1] },
      ],
    };
    this.resetEngine();
    this.#persist();
    this.emit('route', route);
    this.emit('update');
  }

  #persist() {
    if (!this.library || !this.route) return;
    const data = {
      coords: this.route.pts.map((p) => [+p[0].toFixed(5), +p[1].toFixed(5)]),
      steps: this.route.steps,
      stepsMode: this.route.stepsMode,
      title: this.route.title,
      mode: this.mode,
      wps: this.meta && this.meta.wps,
      demo: this.demoKey,
    };
    this.library.saveCurrent(data);
    if (!this.demoKey) this.library.addRecent(this.route, data);
  }

  /** Новий движок для поточного маршруту й режиму; статистика обнуляється. */
  resetEngine() {
    if (!this.route) return;
    this.route.setProfile(routeKind(this.mode), lateralAccel(this.mode));
    this.dr = new DeadReckoner(this.route, this.engineConfig());
    this.drBase = null;
    this.#detachInput();
    this.input = null;
    this.sDisp = 0;
    this.vShow = 0;
    this.started = false;
    this.finished = false;
    this.errors = { now: 0, baseNow: 0, max: 0, list: [], baseList: [] };
    this.log = [];
    this.scope.clear();
    this.smoother = new MarkerSmoother();
    this.#lastGap = null;
    this.#lastCompassEvent = null;
  }

  /** Користувач указує, де він зараз (м від старту). */
  relocate(s) {
    if (!this.dr) return;
    this.dr.relocate(s, 6);
    if (this.drBase) this.drBase.relocate(s, 6);
    this.sDisp = s;
    this.started = true;
    this.smoother.snap(s);
    this.emit('notice', 'Позицію виправлено: ' + fmtLen(s) + ' від початку');
    this.emit('update');
  }

  /* ---------------- життєвий цикл руху ---------------- */

  /** Починає або продовжує рух. @returns {Promise<boolean>} false, якщо датчики недоступні */
  async start() {
    if (!this.route || this.running) return false;
    if (this.finished) this.resetEngine();
    const resumed = this.started;
    this.sourceKind = this.settings.get('source');
    this.emit('status', { text: '' });

    if (this.sourceKind === 'sim') {
      if (!(this.input instanceof SimulatedSensorSource)) this.#startSimulation();
    } else {
      this.drBase = null;
      this.#detachInput();
      const source = this.createSensorSource();
      this.#attachInput(source);
      this.input = source;
      const ok = await source.start();
      if (!ok) {
        this.#detachInput();
        this.input = null;
        this.emit('status', { text: 'Цей браузер не передає дані датчиків руху.', kind: 'warn' });
        this.emit('failed');
        return false;
      }
    }
    this.running = true;
    this.started = true;
    this.#resumeAcc = 0;
    if (this.sourceKind === 'sensors') {
      const walk = this.mode === 'walk';
      this.emit('status', {
        text: walk
          ? 'Стійте на початку маршруту та рушайте. Телефон можна тримати в руці або в кишені. Екран має залишатися увімкненим.'
          : 'Закріпіть телефон і постійте нерухомо 3–4 с: так програма вимірює шум датчиків і нуль гіроскопа. Потім рушайте. Екран має залишатися увімкненим.',
      });
    }
    this.emit('started', { resumed });
    this.emit('update');
    return true;
  }

  #startSimulation() {
    this.drBase = new DeadReckoner(this.route, this.engineConfig({ turnCorr: false, compass: false }));
    const source = new SimulatedSensorSource(this.route, this.settings.snapshot(), {
      startS: this.dr.sEst,
      rng: mulberry32(this.seed()),
    });
    this.drBase.relocate(this.dr.sEst, 4);
    this.#attachInput(source);
    this.input = source;
  }

  #attachInput(source) {
    this.#unsubscribe.push(
      source.on('sample', ({ t, a, r }) => this.#feed(t, a, r)),
      source.on('compass', ({ t, h }) => this.dr && this.dr.onCompass(t, h)),
      source.on('second', ({ t, truth }) => this.#recordSecond(t, truth)),
      source.on('arrived', () => this.#finish()),
      source.on('failed', () => this.#sensorFailed()),
    );
  }

  #detachInput() {
    for (const off of this.#unsubscribe) off();
    this.#unsubscribe = [];
    if (this.input && this.input.stop) this.input.stop();
  }

  #feed(t, a, r) {
    this.dr.onSample(t, a[0], a[1], a[2], r[0], r[1], r[2]);
    if (this.drBase) this.drBase.onSample(t, a[0], a[1], a[2], r[0], r[1], r[2]);
    this.scope.push(t, this.dr);
  }

  #recordSecond(t, truth) {
    const e = this.errors;
    e.now = this.dr.sEst - truth;
    e.baseNow = this.drBase.sEst - truth;
    e.list.push(Math.abs(e.now));
    e.baseList.push(Math.abs(e.baseNow));
    e.max = Math.max(e.max, Math.abs(e.now));
    this.#logPoint(t, truth);
  }

  #logPoint(t, truth) {
    const d = this.dr;
    const diag = d.diagnostics();
    this.log.push({
      t: Math.round(t),
      s: +d.sEst.toFixed(1),
      std: +d.sStd.toFixed(1),
      k: +d.kEst.toFixed(3),
      v: +d.vInst.toFixed(2),
      moving: d.moving ? 1 : 0,
      steps: d.stepCount,
      psi: +d.heading.toFixed(1),
      rms: +diag.vibration.toFixed(3),
      rmsSlow: +diag.motion.slowVibration.toFixed(3),
      quiet: +diag.motion.quietThreshold.toFixed(3),
      alon: +diag.motion.longAccel.toFixed(2),
      fwd: diag.motion.forwardKnown ? 1 : 0,
      stop: diag.motion.stopKind || undefined,
      truth: truth != null ? +truth.toFixed(1) : undefined,
      base: this.drBase ? +this.drBase.sEst.toFixed(1) : undefined,
    });
  }

  /** Знімок журналу для збереження користувачем. */
  exportLog() {
    if (!this.log.length && this.dr && this.started) {
      this.#logPoint(this.dr.lastT - (this.dr.t0 || 0), this.simulated ? this.input.truth : null);
    }
    if (!this.log.length) return null;
    return {
      note: 'Журнал dead-reckoning навігатора',
      route: this.route && {
        title: this.route.title,
        length: Math.round(this.route.length),
        turns: this.route.turns.length,
      },
      settings: this.settings.snapshot(),
      source: this.sourceKind,
      points: this.log,
    };
  }

  /** Пауза (або зупинка без повідомлень, якщо silent). */
  stop(silent = false) {
    if (this.dr) this.dr.pause();
    if (this.running && this.sourceKind === 'sensors') this.#saveResume();
    this.running = false;
    if (this.input && this.sourceKind === 'sensors') {
      this.#detachInput();
      this.input = null;
    }
    if (!silent) this.emit('update');
  }

  /** Почати спочатку: рух зупинено, движок новий, маршрут той самий. */
  reset() {
    this.stop(true);
    if (this.library) this.library.clearResume();
    this.resetEngine();
    this.emit('status', { text: '' });
    this.emit('reset');
    this.emit('update');
  }

  #finish() {
    if (this.library) this.library.clearResume();
    this.running = false;
    this.finished = true;
    this.#detachInput();
    this.sDisp = this.route.length;
    let text = 'Ви прибули.';
    if (this.simulated || this.errors.list.length) {
      const mean = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
      text += ` Середня помилка позиції: ${Math.round(mean(this.errors.list))} м з корекцією за поворотами проти ${Math.round(mean(this.errors.baseList))} м без неї.`;
    }
    this.emit('status', { text, kind: 'ok' });
    this.emit('notice', 'Маршрут пройдено');
    this.emit('update');
  }

  #sensorFailed() {
    this.stop(true);
    this.emit('failed');
    this.emit('status', { text: 'Датчики не надсилають даних.', kind: 'warn' });
    this.emit('update');
  }

  #saveResume() {
    if (this.library && this.route && this.dr && this.started && !this.finished) {
      this.library.saveResume(this.route, this.dr.sEst);
    }
  }

  /** Збережена позиція для поточного маршруту (для пропозиції «Продовжити звідси»). */
  findResume() {
    return this.library && this.route ? this.library.findResume(this.route) : null;
  }

  /* ---------------- кадр ---------------- */

  /** Викликається щокадру з реальним інтервалом у секундах. */
  tick(dt) {
    const sim = this.running && this.simulated;
    if (sim) this.input.advance(dt);
    if (this.dr && this.route) {
      const effective = dt * (sim ? this.settings.get('simSpeed') : 1);
      if (Math.abs(this.sDisp - this.smoother.s) > 1e-6) this.smoother.snap(this.sDisp); // позицію змінили ззовні
      this.sDisp = this.smoother.update(effective, this.dr);
      if (this.running) this.vShow = this.dr.vEma;
      if (this.running && this.input instanceof DeviceSensorSource) this.input.tick();
    }
    if (this.running && this.sourceKind === 'sensors') {
      this.#resumeAcc += dt;
      if (this.#resumeAcc > 4) {
        this.#resumeAcc = 0;
        this.#saveResume();
      }
      if (this.dr.sEst >= this.route.length - 12 && !this.finished) this.#finish();
    }
    if (this.running) {
      this.#eventAcc += dt;
      if (this.#eventAcc > 0.2) {
        this.#eventAcc = 0;
        this.#announceEvents();
      }
    }
  }

  /** Повідомлення про події движка: пауза датчиків і перенесення позиції за компасом. */
  #announceEvents() {
    const gap = this.dr.gapEvent;
    if (gap && gap.t !== this.#lastGap) {
      this.#lastGap = gap.t;
      this.emit(
        'notice',
        `Датчики мовчали ${Math.round(gap.sec)} с (екран чи фон). ` +
          (gap.moving
            ? `Позицію просунуто на ~${Math.round(gap.d)} м; за потреби торкніться «Я тут».`
            : 'Позицію збережено.'),
      );
    }
    const ev = this.dr.diagnostics().compass.event;
    if (ev && ev.t !== this.#lastCompassEvent) {
      this.#lastCompassEvent = ev.t;
      const d = Math.round(ev.to - ev.from);
      this.emit('notice', `Позицію уточнено за компасом: ${d > 0 ? 'вперед' : 'назад'} на ${Math.abs(d)} м`);
    }
  }

  /* ---------------- реакція на налаштування ---------------- */

  #onSetting(key, value) {
    if (key in LIVE_CONFIG && this.dr) {
      const v = key === 'speedMul' ? value * speedBase(this.mode) : value;
      this.dr.setConfig({ [LIVE_CONFIG[key]]: v });
      if (this.drBase && !NOT_FOR_BASELINE.has(key)) this.drBase.setConfig({ [LIVE_CONFIG[key]]: v });
    }
    if (key === 'invertYaw' && this.dr) {
      this.dr.setConfig({ yawSign: value ? -1 : 1 });
      if (this.drBase) this.drBase.setConfig({ yawSign: value ? -1 : 1 });
    }
    if (key === 'nParticles' && !this.running) {
      this.resetEngine();
      this.emit('update');
    }
  }

  /** Змінити спосіб пересування: рух зупиняється, движок і профіль швидкості перебудовуються. */
  changeMode(mode) {
    if (this.mode === mode) return;
    this.stop(true);
    this.settings.set('mode', mode);
    if (this.route) {
      this.resetEngine();
      this.emit('update');
    }
  }
}
