import { clamp, randn } from '../core/math.js';
import { resolveConfig } from './config.js';
import { TrackHistory, HISTORY_LENGTH as HLEN } from './TrackHistory.js';
import { ParticleCloud } from './ParticleCloud.js';
import { StepDetector } from './StepDetector.js';
import { MotionDetector } from './MotionDetector.js';
import { OrientationTracker } from './OrientationTracker.js';
import { CompassFusion } from './CompassFusion.js';
import { TurnLikelihood, CentrifugalSpeedLikelihood } from './likelihood.js';
import { WalkPropagation, VehiclePropagation } from './propagation.js';

/**
 * Позиціонування за датчиками без GPS (dead reckoning + фільтр частинок на відомому маршруті).
 *
 * Клас — фасад: він приймає сирі кадри сенсорів і координує спеціалізовані компоненти.
 *   OrientationTracker — гравітація, гіроскоп, курс;     StepDetector — кроки пішки;
 *   MotionDetector — «їдемо / стоїмо»;                   ParticleCloud — гіпотези «я на відстані s від старту»;
 *   TurnLikelihood, CentrifugalSpeedLikelihood — ваги за поворотами й швидкістю;
 *   CompassFusion — абсолютний курс; WalkPropagation / VehiclePropagation — просування частинок.
 *
 * Час передається ззовні (секунди), тому клас не залежить від DOM і однаково працює в браузері, Node та тестах.
 */
export class DeadReckoner {
  /**
   * @param {import('../route/Route.js').Route} route
   * @param {Partial<import('./config.js').DR_DEFAULTS>} [cfg]
   * @param {() => number} [rng] джерело випадкових чисел (для відтворюваності можна передати mulberry32)
   */
  constructor(route, cfg, rng) {
    this.route = route;
    this.cfg = resolveConfig(cfg);
    this.rng = rng || Math.random;
    this.walkPropagation = new WalkPropagation();
    this.vehiclePropagation = new VehiclePropagation();
    this.reset(0);
  }

  /** Повне скидання: нова хмара частинок навколо s0 (м від старту) зі стандартним відхиленням sd */
  reset(s0, sd) {
    const cfg = this.cfg;
    const N = cfg.nParticles;
    s0 = s0 || 0;
    sd = sd == null ? 4 : sd;
    this.history = new TrackHistory(N);
    this.cloud = new ParticleCloud(N, this.route, this.rng, this.history, cfg);
    this.cloud.initialize(s0, sd);
    this.steps = new StepDetector(cfg);
    this.motion = new MotionDetector(cfg);
    this.orient = new OrientationTracker(cfg);
    this.compass = new CompassFusion(this, cfg);
    this.turnLikelihood = new TurnLikelihood(this);
    this.speedLikelihood = new CentrifugalSpeedLikelihood(this);
    // часові лічильники
    this.t0 = null;
    this.lastT = 0;
    this.lastProp = 0;
    this.nextProp = 0;
    this.nextMark = 0;
    this.marks = 0;
    // швидкість
    this.vInst = 0;
    this.vEma = 0;
    this.vSm = 0;
    this.vAvg = cfg.stepLen * 1.8;
    this.distTotal = 0;
    // паузи й відкоти
    this.paused = false;
    this.gaps = 0;
    this.gapEvent = null;
    this.stopShifts = 0;
  }

  setConfig(patch) {
    Object.assign(this.cfg, patch);
  }

  /* ---------------- спостережувані величини ---------------- */

  get sEst() {
    return this.cloud.sEst;
  }
  get sStd() {
    return this.cloud.sStd;
  }
  get kEst() {
    return this.cloud.kEst;
  }
  get N() {
    return this.cloud.N;
  }
  get moving() {
    return this.motion.moving;
  }
  get stepCount() {
    return this.steps.stepCount;
  }
  get compassFresh() {
    return this.compass.fresh;
  }
  /** Вертикальна складова прискорення без гравітації (для осцилографа кроків), м/с² */
  get vertical() {
    return this.orient.vf;
  }
  /** Швидкість повороту навколо вертикалі, °/с */
  get yawRate() {
    return this.orient.yawRate;
  }
  /** Момент (с) останнього виявленого кроку */
  get stepFlash() {
    return this.steps.stepFlash;
  }
  /** Згладжений курс компаса пристрою, ° (має сенс, коли compassFresh) */
  get compassHeading() {
    return this.compass.state.hs;
  }
  /** Накопичений курс гіроскопа, ° */
  get heading() {
    return this.orient.psi;
  }

  /** Гістограма довіри вздовж маршруту для смуги прогресу */
  belief(nBins) {
    return this.cloud.belief(nBins);
  }

  /** Орієнтовний час до кінця маршруту, с */
  etaSeconds() {
    const r = this.route;
    const cfg = this.cfg;
    if (cfg.mode === 'walk') return (r.length - this.sEst) / Math.max(0.6, this.vAvg || 1.2);
    return (r.timeAt(r.length) - r.timeAt(this.sEst)) / Math.max(0.3, this.kEst * cfg.speedMul);
  }

  /* ---------------- керування ---------------- */

  /** Користувач підтвердив позицію (тап по маршруту) */
  relocate(s, sd) {
    this.cloud.relocate(s, sd || 6);
    this.history.psi.fill(this.orient.psi);
    this.compass.resetOffset();
  }

  /** Користувач ставить на паузу: наступний великий розрив у даних не вважаємо рухом */
  pause() {
    this.paused = true;
  }

  /** Абсолютний курс пристрою, ° за годинниковою від півночі (магнітної) */
  onCompass(t, heading) {
    this.compass.onCompass(t, heading);
  }

  /**
   * Один кадр сенсорів.
   * @param {number} t час, с
   * @param {number} ax,ay,az прискорення разом із гравітацією, м/с²
   * @param {number} wx,wy,wz rotationRate (beta, gamma, alpha) у °/с по осях x, y, z пристрою
   */
  onSample(t, ax, ay, az, wx, wy, wz) {
    const cfg = this.cfg;
    if (this.t0 === null) {
      this.t0 = t;
      this.lastT = t;
      this.lastProp = t;
      this.nextProp = t + 0.1;
      this.nextMark = t + 1;
      this.orient.seed(ax, ay, az);
      this.motion.seed(ax, ay, az);
      return;
    }
    const dt = t - this.lastT;
    if (dt <= 0) return;
    this.lastT = t;
    if (dt > 0.5) {
      // датчики мовчали (екран, фон), а користувач, ймовірно, рухався
      if (dt > 2 && !this.paused) this.#extrapolateGap(dt);
      this.paused = false;
      this.lastProp = t;
      this.nextProp = t + 0.1;
      this.nextMark = t + 1;
      return;
    }

    this.orient.updateGravity(ax, ay, az, dt);
    const hp2 = this.motion.updateVibration(ax, ay, az, dt);
    this.steps.detect(t, this.orient.vf, dt);
    this.motion.calibrate(t, this.t0, Math.hypot(wx, wy, wz));
    const o = this.orient;
    const wasMoving = this.motion.moving;
    const brake = { at: o.brakeAt, dv: o.brakeDv, v0: o.brakeV0, last: o.brakeLast };
    const stopped = this.motion.update(t, dt, hp2, this.steps.lastStepT, brake);
    if (stopped && cfg.stopRollback && this.motion.stopKind === 'brake') this.#rollbackAfterStop(t);
    if (stopped && this.motion.stopKind === 'quiet' && cfg.mode !== 'walk') o.learnForwardFromStop(t);

    const moving = this.motion.moving;
    o.updateYaw(t, dt, ax, ay, az, wx, wy, wz, moving, this.marks);
    if (cfg.mode !== 'walk') {
      o.updateTurnAccel(t, ax, ay, az, dt, moving, moving ? this.vSm : 0);
      if (!moving && o.turning && o.Sww > 0.06 && o.vTurn > 2) this.motion.forceMoving(t);
    }
    if (cfg.mode !== 'walk' && this.motion.moving && !wasMoving) o.beginStartLearning(t);

    if (t >= this.nextProp) {
      this.#propagate(t);
      this.nextProp = Math.max(this.nextProp + 0.1, t + 0.05);
    }
    if (t >= this.nextMark) {
      this.#mark();
      this.nextMark += 1;
      if (this.nextMark < t) this.nextMark = t + 1;
    }
  }

  /* ---------------- внутрішні кроки ---------------- */

  /** Просуває частинки й оновлює оцінки швидкості */
  #propagate(t) {
    const dtp = t - this.lastProp;
    this.lastProp = t;
    if (dtp <= 0) return;
    const strategy = this.cfg.mode === 'walk' ? this.walkPropagation : this.vehiclePropagation;
    const meanDs = strategy.advance(this, dtp);
    this.vInst = meanDs / dtp;
    this.vEma += (this.vInst - this.vEma) * Math.min(1, dtp / 4);
    this.vSm += (this.vInst - this.vSm) * Math.min(1, dtp / 1.5);
    this.distTotal += meanDs;
    if (this.motion.moving) this.vAvg += (this.vInst - this.vAvg) * Math.min(1, dtp / 20);
    this.cloud.estimate();
  }

  /** Щосекундна відмітка: історія, компас, зважування за поворотами, ресемплінг */
  #mark() {
    const { cloud, history, cfg } = this;
    const { s, N } = cloud;
    history.advance();
    const hist = history.particles;
    for (let i = 0; i < N; i++) hist[i * HLEN + history.slot] = s[i];
    history.psi[history.slot] = this.orient.psi;
    this.marks++;
    this.compass.step(this.lastT);
    if (
      cfg.turnAccel &&
      cfg.turnAccelSpeed &&
      cfg.mode !== 'walk' &&
      this.motion.moving &&
      this.orient.turning
    ) {
      this.speedLikelihood.apply();
    }
    if (cfg.turnCorr && (this.motion.moving || this.vInst > 0.2)) this.turnLikelihood.apply();
    cloud.resampleIfDegenerate();
    cloud.estimate();
  }

  /**
   * Датчики не надсилали даних gap секунд (екран вимкнувся, застосунок у фоні). Просуваємо гіпотези на частину
   * пройденого за останньою швидкістю й розширюємо їх, щоб наступні повороти могли виправити оцінку.
   */
  #extrapolateGap(gap) {
    const cfg = this.cfg;
    const walk = cfg.mode === 'walk';
    const tPrev = this.lastT - gap;
    const wasMoving = walk ? tPrev - this.steps.lastStepT < 2.5 : this.motion.moving;
    const v = wasMoving
      ? walk
        ? Math.min(2.2, (this.steps.cadence || 1.8) * this.steps.stepLength())
        : Math.min(40, this.vEma || 0)
      : 0;
    const g = Math.min(gap, 90);
    const d = 0.6 * v * g;
    const sig = Math.max(2, 0.25 * v * g);
    const { s, N } = this.cloud;
    const { route, rng, history } = this;
    const L = route.length;
    const hist = history.particles;
    for (let i = 0; i < N; i++) {
      s[i] = clamp(s[i] + d + randn(rng) * sig, 0, L);
      for (let h = 0; h < HLEN; h++) hist[i * HLEN + h] = Math.max(0, s[i] - history.slotBack(h) * v);
    }
    this.gaps++;
    this.gapEvent = { t: this.lastT, sec: gap, d, moving: wasMoving };
    this.cloud.estimate();
  }

  /** Автомобіль зупинився, а модель їхала на повній швидкості під час гальмування й затримки детектора → відкочуємо */
  #rollbackAfterStop(t) {
    const motion = this.motion;
    if (t - motion.movingSince < 4 || motion.ramp < 3) return;
    const { s, k, N } = this.cloud;
    const { route, cfg } = this;
    const dec = cfg.decel;
    for (let i = 0; i < N; i++) {
      const v = Math.min(route.speedAt(s[i]) * cfg.speedMul * k[i], motion.ramp);
      s[i] = Math.max(0, s[i] - (v * v) / (2 * dec) - v * 1.2);
    }
    this.stopShifts++;
    motion.ramp = 0;
  }

  /* ---------------- діагностика ---------------- */

  /** Знімок внутрішнього стану для вкладки «Датчики» (UI не лізе у внутрішні поля компонентів) */
  diagnostics() {
    const { orient, motion, steps, compass, cloud } = this;
    const c = compass.state;
    return {
      vertical: orient.vf,
      yawRate: orient.yawRate,
      stepFlash: steps.stepFlash,
      gyroBias: orient.bias,
      gravity: orient.gn,
      up: orient.up.slice(),
      vibration: motion.rms,
      motionThreshold: motion.thrOn,
      sensorNoise: motion.idle,
      motion: {
        slowVibration: motion.rmsG,
        quietThreshold: motion.quietThr,
        stopKind: motion.stopKind,
        longAccel: orient.alon,
        forwardKnown: orient.fwd != null,
        brakeDv: orient.brakeDv,
      },
      reposeCount: orient.reposeCount,
      gaps: this.gaps,
      cadence: steps.cadence,
      stepLength: steps.stepLength(),
      stepCount: steps.stepCount,
      weakSteps: steps.weakSteps,
      turn: this.turnLikelihood.diagnostics(),
      neff: cloud.neff,
      particles: cloud.N,
      resamples: cloud.resampleCount,
      compass: {
        fresh: compass.fresh,
        heading: c.hs,
        trust: c.trust,
        stability: c.stab,
        offsetKnown: c.offKnown,
        offset: c.off,
        diff: c.diff,
        relocations: c.relocs,
        event: c.event,
      },
      turning: orient.turning,
      turnSpeed: orient.vTurnShow,
      turnSpeedAt: orient.vTurnAt,
      time: this.lastT,
      gapEvent: this.gapEvent,
    };
  }
}
