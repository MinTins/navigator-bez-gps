import { describe, it, expect } from 'vitest';
import { MotionDetector } from '../src/tracking/MotionDetector.js';
import { resolveConfig } from '../src/tracking/config.js';
import { demoRoute } from './helpers.js';
import { createScenario, stepScenario, SIM_DT } from '../src/simulation/ScenarioRunner.js';

const DT = 0.02;
const NO_BRAKE = { at: -1e9, dv: 0, v0: 0, last: -1e9 };

/**
 * Подає детектору стале «шумове» прискорення з потрібним RMS і повертає момент підтвердження зупинки.
 * З `untilStop` зупиняється одразу після підтвердження, щоб можна було оглянути стан у цю мить.
 */
function drive(det, from, seconds, vib, brake = NO_BRAKE, untilStop = false) {
  let stoppedAt = null;
  for (let t = from; t < from + seconds; t += DT) {
    const a = Math.round(t / DT) % 2 ? vib : -vib;
    const hp2 = det.updateVibration(a, 0, 9.81, DT);
    if (det.update(t, DT, hp2, -1e9, brake) === 'stopped' && stoppedAt === null) {
      stoppedAt = t;
      if (untilStop) break;
    }
  }
  return stoppedAt;
}

function movingCar(extra) {
  const det = new MotionDetector(resolveConfig({ mode: 'car', ...extra }));
  det.seed(0, 0, 9.81);
  drive(det, 0, 6, 0.3); // їдемо: вібрація вище порога
  expect(det.moving).toBe(true);
  return det;
}

describe('MotionDetector: стан «їдемо / стоїмо» в транспорті', () => {
  it('без гальмування коротка тиша (гладка траса) не зупиняє мітку', () => {
    const det = movingCar();
    expect(drive(det, 6, 10, 0.005)).toBeNull();
    expect(det.moving).toBe(true);
    expect(det.stopKind).toBeNull();
  });

  it('без гальмування довга тиша зупиняє лише після stopHold', () => {
    const cfg = resolveConfig({ mode: 'car' });
    const det = movingCar();
    const at = drive(det, 6, 40, 0.005);
    expect(at).not.toBeNull();
    // спершу повільна вібрація має згаснути (кілька секунд), і лише потім іде відлік stopHold
    const waited = at - 6;
    expect(waited).toBeGreaterThan(cfg.stopHold);
    expect(waited).toBeLessThan(cfg.stopHold + 8);
    expect(det.moving).toBe(false);
    expect(det.stopKind).toBe('quiet');
  });

  it('сплеск вібрації під час очікування скидає відлік довгої тиші', () => {
    const det = movingCar();
    expect(drive(det, 6, 12, 0.005)).toBeNull();
    expect(drive(det, 18, 3, 0.3)).toBeNull(); // знову їдемо
    expect(drive(det, 21, 12, 0.005)).toBeNull(); // 12 с < 15 с: ще не зупинка
    expect(det.moving).toBe(true);
  });

  it('після підтвердженого гальмування зупинка настає за кілька секунд, а не за stopHold', () => {
    const det = movingCar();
    const brake = { at: 8, dv: 8, v0: 10, last: 8 };
    const at = drive(det, 6, 30, 0.005, brake);
    expect(at).not.toBeNull();
    expect(at - brake.last).toBeLessThan(4);
    expect(det.stopKind).toBe('brake');
  });

  it('слабке гальмування (мала частка швидкості) швидкого шляху не відкриває', () => {
    const det = movingCar();
    const brake = { at: 8, dv: 1.0, v0: 10, last: 8 };
    expect(drive(det, 6, 10, 0.005, brake)).toBeNull();
    expect(det.moving).toBe(true);
  });

  it('старий дзвінок гальмування (поза brakeWindow) не рахується', () => {
    const cfg = resolveConfig({ mode: 'car' });
    const det = movingCar();
    const brake = { at: 6, dv: 8, v0: 10, last: 6 };
    const at = drive(det, 6 + cfg.brakeWindow + 1, 8, 0.005, brake);
    expect(at).toBeNull();
  });

  it('одразу після гальмування повільна вібрація ще висока, але зупинка не скасовується', () => {
    const det = movingCar();
    const brake = { at: 5.9, dv: 8, v0: 10, last: 6 };
    const at = drive(det, 6, 10, 0.005, brake, true);
    expect(at).not.toBeNull();
    expect(det.moving).toBe(false);
    // у цю мить повільне RMS ще вище порога старту: старт лише за ним спрацював би хибно
    expect(det.rmsG).toBeGreaterThan(det.thrOn);
    drive(det, at + DT, 1, 0.005, brake);
    expect(det.moving).toBe(false);
  });

  it('після зупинки справжній розгін знову вмикає рух', () => {
    const det = movingCar();
    const brake = { at: 5.9, dv: 8, v0: 10, last: 6 };
    const at = drive(det, 6, 10, 0.005, brake);
    expect(det.moving).toBe(false);
    drive(det, at + 4, 3, 0.3);
    expect(det.moving).toBe(true);
  });

  it('alwaysMoving вимикає зупинку за вібрацією', () => {
    const det = movingCar({ alwaysMoving: true });
    expect(drive(det, 6, 60, 0.005)).toBeNull();
    expect(det.moving).toBe(true);
  });

  it('пішохідний режим не залежить від вібрації: лише від кроків', () => {
    const det = new MotionDetector(resolveConfig({ mode: 'walk' }));
    det.seed(0, 0, 9.81);
    for (let t = 0; t < 3; t += DT) {
      const hp2 = det.updateVibration(0.3, 0, 9.81, DT);
      det.update(t, DT, hp2, t - 0.5, NO_BRAKE); // крок був пів секунди тому
    }
    expect(det.moving).toBe(true);
    for (let t = 3; t < 6; t += DT) {
      const hp2 = det.updateVibration(0.3, 0, 9.81, DT);
      det.update(t, DT, hp2, 2.5, NO_BRAKE); // кроків нема понад 1,5 с
    }
    expect(det.moving).toBe(false);
  });
});

/** Прогін сценарію з фіксацією того, як рушій бачить «їдемо / стоїмо» порівняно з правдою симулятора */
function observe(routeKey, mode, seed, simOptions) {
  const route = demoRoute(routeKey, mode);
  const sc = createScenario(route, { mode, seed, simOptions });
  const { dr, sim } = sc;
  let driving = 0;
  let falseStops = 0;
  const stops = [];
  let cur = null;
  let n = 0;
  while (sim.s < route.length - 0.5 && sim.t < 4000) {
    stepScenario(sc, SIM_DT);
    if (++n % 50) continue; // раз на секунду
    if (sim.v > 3) {
      driving++;
      if (!dr.moving) falseStops++;
    }
    if (sim.v < 0.1 && sim.t > 8) {
      cur ||= { t0: sim.t, detectedAfter: null };
      if (!dr.moving && cur.detectedAfter === null) cur.detectedAfter = sim.t - cur.t0;
    } else if (cur) {
      cur.duration = sim.t - cur.t0;
      stops.push(cur);
      cur = null;
    }
  }
  return { falseFraction: falseStops / driving, stops: stops.filter((s) => s.duration >= 8) };
}

describe('рушій на симуляції авто: помилкові зупинки й пропущені зупинки', () => {
  const smooth = [
    ['car_a', 1],
    ['car_a', 2],
    ['car_b', 1],
  ];
  for (const [key, seed] of smooth) {
    it(`${key}, зерно ${seed}: на ходу мітка майже не «стоїть», а світлофори помічаються`, () => {
      const { falseFraction, stops } = observe(key, 'car', seed);
      expect(falseFraction).toBeLessThan(0.01);
      expect(stops.length).toBeGreaterThan(10);
      const quick = stops.filter((s) => s.detectedAfter !== null && s.detectedAfter < 8);
      expect(quick.length / stops.length).toBeGreaterThan(0.8);
    }, 60000);
  }

  it('вибоїни, сильніші поштовхи й двигун на холостому ході не зупиняють мітку на ходу', () => {
    const { falseFraction } = observe('car_a', 'car', 3, { wobbleScale: 1.5, bumps: 0.1, idleVib: 0.03 });
    expect(falseFraction).toBeLessThan(0.01);
  }, 60000);
});
