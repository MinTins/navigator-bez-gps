import { describe, it, expect } from 'vitest';
import demos from '../src/data/demoRoutes.json';
import { NavigationSession } from '../src/app/NavigationSession.js';
import { Settings } from '../src/app/Settings.js';
import { KeyValueStore } from '../src/app/storage.js';
import { RouteLibrary } from '../src/app/RouteLibrary.js';

function makeSession(overrides = {}) {
  const store = new KeyValueStore(null);
  const settings = new Settings(store, { source: 'sim', simSpeed: 20, ...overrides });
  const library = new RouteLibrary(store);
  const session = new NavigationSession(settings, { library, seed: () => 7 });
  return { session, settings, library, store };
}

function loadDemo(session, key) {
  const d = demos[key];
  session.settings.set('mode', d.mode);
  session.setRoute({ coords: d.coords, steps: d.steps, title: d.title, stepsMode: d.mode, demoKey: key });
}

/** Крутить кадри, доки симуляція не завершиться (або не вичерпано ліміт). */
function runToEnd(session, limitSeconds = 4000) {
  let t = 0;
  while (session.running && t < limitSeconds) {
    session.tick(0.05);
    t += 0.05;
  }
  return t;
}

describe('NavigationSession', () => {
  it('пішохідна симуляція доходить до фіналу з малою помилкою', async () => {
    const { session } = makeSession();
    loadDemo(session, 'foot_b');
    const statuses = [];
    session.on('status', (s) => statuses.push(s));
    expect(await session.start()).toBe(true);
    runToEnd(session);
    expect(session.finished).toBe(true);
    expect(session.running).toBe(false);
    expect(session.errors.list.length).toBeGreaterThan(30);
    const mean = session.errors.list.reduce((a, b) => a + b, 0) / session.errors.list.length;
    expect(mean).toBeLessThan(60);
    expect(statuses.some((s) => s.kind === 'ok' && /прибули/.test(s.text))).toBe(true);
  });

  it('автомобільна симуляція теж завершується', async () => {
    const { session } = makeSession();
    loadDemo(session, 'car_a');
    await session.start();
    runToEnd(session);
    expect(session.finished).toBe(true);
    expect(session.sDisp).toBeCloseTo(session.route.length, 0);
  });

  it('пауза зупиняє рух, а старт продовжує з тієї самої позиції', async () => {
    const { session } = makeSession();
    loadDemo(session, 'foot_b');
    await session.start();
    for (let i = 0; i < 100; i++) session.tick(0.05);
    session.stop();
    expect(session.running).toBe(false);
    const s = session.sDisp;
    expect(s).toBeGreaterThan(0);
    await session.start();
    expect(session.running).toBe(true);
    expect(session.sDisp).toBeCloseTo(s, 5);
  });

  it('relocate переносить позицію й повідомляє користувача', () => {
    const { session } = makeSession();
    loadDemo(session, 'foot_b');
    const notices = [];
    session.on('notice', (m) => notices.push(m));
    session.relocate(250);
    expect(session.sDisp).toBe(250);
    expect(session.dr.sEst).toBeCloseTo(250, -1);
    expect(notices[0]).toMatch(/Позицію виправлено/);
  });

  it('reset скидає стан, але лишає маршрут', async () => {
    const { session } = makeSession();
    loadDemo(session, 'foot_b');
    await session.start();
    for (let i = 0; i < 100; i++) session.tick(0.05);
    session.reset();
    expect(session.started).toBe(false);
    expect(session.sDisp).toBe(0);
    expect(session.route).not.toBeNull();
    expect(session.log).toHaveLength(0);
  });

  it('зміна режиму перебудовує движок і зупиняє рух', async () => {
    const { session } = makeSession();
    loadDemo(session, 'foot_b');
    await session.start();
    session.changeMode('bike');
    expect(session.running).toBe(false);
    expect(session.dr.cfg.mode).toBe('bike');
  });

  it('живі налаштування застосовуються до движка', () => {
    const { session, settings } = makeSession();
    loadDemo(session, 'foot_b');
    settings.set('stepLen', 0.8);
    expect(session.dr.cfg.stepLen).toBe(0.8);
    settings.set('speedMul', 1.5);
    expect(session.dr.cfg.speedMul).toBeCloseTo(1.5 * 1, 6);
  });

  it('джерело датчиків, що не запустилося, повідомляє про помилку', async () => {
    const store = new KeyValueStore(null);
    const settings = new Settings(store, { source: 'sensors' });
    const fake = { on: () => () => {}, start: async () => false, stop() {} };
    const session = new NavigationSession(settings, { createSensorSource: () => fake });
    loadDemo(session, 'foot_b');
    const failed = [];
    session.on('failed', () => failed.push(1));
    expect(await session.start()).toBe(false);
    expect(session.running).toBe(false);
    expect(failed).toHaveLength(1);
  });

  it('журнал містить точки після прогону й експортується', async () => {
    const { session } = makeSession();
    loadDemo(session, 'foot_b');
    await session.start();
    for (let i = 0; i < 300; i++) session.tick(0.05);
    const log = session.exportLog();
    expect(log.points.length).toBeGreaterThan(3);
    expect(log.points[0]).toHaveProperty('truth');
  });

  it('зберігає поточний маршрут і список недавніх (крім демо)', () => {
    const { session, library } = makeSession();
    loadDemo(session, 'foot_b');
    expect(library.loadCurrent().demo).toBe('foot_b');
    expect(library.recents()).toHaveLength(0);
    const d = demos.car_a;
    session.setRoute({ coords: d.coords, steps: d.steps, title: 'Мій маршрут', stepsMode: d.mode });
    expect(library.recents()).toHaveLength(1);
    expect(library.recents()[0].title).toBe('Мій маршрут');
  });
});
