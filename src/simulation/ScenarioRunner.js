import { mulberry32 } from '../core/math.js';
import { speedBase } from '../core/modes.js';
import { DeadReckoner } from '../tracking/DeadReckoner.js';
import { Simulator } from './Simulator.js';

/** Початковий час симуляції, с (щоб відрізнити від 0 у діагностиці) */
export const SIM_T0 = 1000;
/** Крок дискретизації віртуальних датчиків, с (50 Гц) */
export const SIM_DT = 0.02;

/**
 * Створює пару «симулятор + алгоритм» для маршруту. Використовується і застосунком (режим «Симуляція»),
 * і тестами, і скриптом оцінювання, тому поведінка скрізь однакова.
 * @param {import('../route/Route.js').Route} route
 * @param {object} o
 * @param {string} o.mode walk | bike | moto | car
 * @param {number} [o.seed] зерно генераторів; без нього використовується Math.random
 * @param {object} [o.drConfig] додаткові параметри DeadReckoner
 * @param {object} [o.simOptions] додаткові параметри Simulator
 */
export function createScenario(route, { mode, seed, drConfig, simOptions }) {
  const base = speedBase(mode);
  const rngDr = seed != null ? mulberry32(seed) : undefined;
  const rngSim = seed != null ? mulberry32(seed + 1000) : undefined;
  const dr = new DeadReckoner(route, { mode, speedMul: base, nParticles: 400, ...drConfig }, rngDr);
  const sim = new Simulator(
    route,
    {
      mode,
      factor: mode === 'walk' ? 0.88 : 0.88 * base,
      noise: 1,
      // транспорт перші секунди стоїть: користувач натискає «Старт» у запаркованому авто, а датчик встигає виміряти свій шум
      startDelay: mode === 'walk' ? 0 : 5,
      ...simOptions,
    },
    rngSim,
  );
  return { dr, sim };
}

/** Подає один кадр симулятора в алгоритм. Повертає кадр. */
export function stepScenario({ dr, sim }, dt = SIM_DT) {
  const f = sim.step(dt);
  dr.onSample(SIM_T0 + f.t, f.a[0], f.a[1], f.a[2], f.r[0], f.r[1], f.r[2]);
  if (f.h != null) dr.onCompass(SIM_T0 + f.t, f.h);
  return f;
}

/**
 * Проганяє симуляцію до кінця маршруту й збирає похибку позиції щосекунди.
 * @returns {{errors:number[], meanError:number, maxError:number, finalError:number, duration:number, dr:DeadReckoner, sim:Simulator}}
 */
export function runScenario(route, options) {
  const scenario = createScenario(route, options);
  const { dr, sim } = scenario;
  const maxT = options.maxSeconds || 4000;
  const errors = [];
  const onSecond = options.onSecond;
  let nextStat = 1;
  while (sim.s < route.length - 0.5 && sim.t < maxT) {
    stepScenario(scenario);
    if (sim.t >= nextStat) {
      nextStat++;
      errors.push(Math.abs(dr.sEst - sim.s));
      if (onSecond) onSecond(dr, sim, errors.length);
    }
  }
  const mean = errors.reduce((a, b) => a + b, 0) / Math.max(1, errors.length);
  return {
    errors,
    meanError: mean,
    maxError: Math.max(0, ...errors),
    finalError: errors[errors.length - 1] || 0,
    duration: sim.t,
    dr,
    sim,
  };
}
