import { Emitter } from '../core/Emitter.js';
import { mulberry32 } from '../core/math.js';
import { speedBase } from '../core/modes.js';
import { Simulator } from '../simulation/Simulator.js';
import { SIM_T0, SIM_DT } from '../simulation/ScenarioRunner.js';

/**
 * Джерело даних «віртуальна людина»: Simulator ходить маршрутом, а алгоритм бачить лише згенеровані кадри датчиків.
 * Подія 'sample' → {t, a, r}; 'compass' → {t, h}; 'second' → {t, truth}; 'arrived'.
 * Час симуляції рухає виклик advance(): так її легко прискорювати й тестувати.
 */
export class SimulatedSensorSource extends Emitter {
  /**
   * @param {import('../route/Route.js').Route} route
   * @param {object} settings значення налаштувань (mode, simFactor, simNoise, simStress, simSpeed, stepLen)
   * @param {{startS?: number, rng?: () => number}} [opts]
   */
  constructor(route, settings, { startS = 0, rng } = {}) {
    super();
    this.route = route;
    this.settings = settings;
    const s = settings;
    const mode = s.mode;
    this.sim = new Simulator(
      route,
      {
        mode,
        factor: mode === 'walk' ? s.simFactor : s.simFactor * speedBase(mode),
        vibScale: mode === 'bike' || mode === 'moto' ? 1.5 : 1,
        noise: s.simNoise,
        startDelay: mode === 'walk' ? 0 : 5,
        walkStress: mode === 'walk' ? s.simStress : 0,
        assumedStep: s.stepLen,
      },
      rng || mulberry32((Date.now() & 0xffff) + 1),
    );
    this.sim.s = startS;
    this.sim.v = 0;
    this.acc = 0;
    this.nextSecond = this.sim.t + 1;
    this.arrived = false;
  }

  /** Справжня позиція (відома лише симулятору). */
  get truth() {
    return this.sim.s;
  }

  start() {
    return true;
  }

  stop() {}

  /**
   * Просуває симуляцію на dtReal реальних секунд (помножених на швидкість часу).
   */
  advance(dtReal) {
    this.acc += dtReal * this.settings.simSpeed;
    let n = Math.min(4000, Math.floor(this.acc / SIM_DT));
    this.acc -= n * SIM_DT;
    const sim = this.sim;
    while (n-- > 0 && !this.arrived) {
      const f = sim.step(SIM_DT);
      this.emit('sample', { t: SIM_T0 + f.t, a: f.a, r: f.r });
      if (f.h != null) this.emit('compass', { t: SIM_T0 + f.t, h: f.h });
      if (sim.t >= this.nextSecond) {
        this.nextSecond += 1;
        this.emit('second', { t: sim.t, truth: sim.s });
      }
      if (sim.s >= this.route.length - 0.5) {
        this.arrived = true;
        this.emit('arrived');
      }
    }
  }
}
