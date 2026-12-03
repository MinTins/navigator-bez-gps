import { describe, it, expect } from 'vitest';
import demos from '../src/data/demoRoutes.json';
import { Route } from '../src/route/Route.js';
import { Settings, SETTING_DEFAULTS } from '../src/app/Settings.js';
import { KeyValueStore } from '../src/app/storage.js';
import { RouteLibrary, routeSignature } from '../src/app/RouteLibrary.js';
import { fmtDist, fmtLen, fmtTime, f1, f2, escapeHtml } from '../src/app/format.js';
import { nextTurn, turnText, turnIconSvg, turnSubtitle } from '../src/app/maneuvers.js';
import { SensorAccess } from '../src/sensors/SensorAccess.js';
import { DeviceSensorSource } from '../src/sensors/DeviceSensorSource.js';
import { Emitter } from '../src/core/Emitter.js';

const memoryBackend = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

describe('format', () => {
  it('форматує відстані й час українською', () => {
    expect(fmtDist(10)).toBe('зараз');
    expect(fmtDist(63)).toBe('60 м');
    expect(fmtDist(340)).toBe('350 м');
    expect(fmtDist(1340)).toBe('1,3 км');
    expect(fmtLen(640)).toBe('640 м');
    expect(fmtLen(12400)).toBe('12,4 км');
    expect(fmtTime(20)).toBe('< 1 хв');
    expect(fmtTime(23 * 60)).toBe('23 хв');
    expect(fmtTime(3900)).toBe('1 год 05 хв');
    expect(fmtTime(Infinity)).toBe('—');
    expect(f1(1.25)).toBe('1,3');
    expect(f2(0.5)).toBe('0,50');
  });

  it('екранує HTML', () => {
    expect(escapeHtml('<b>"&"</b>')).toBe('&lt;b&gt;&quot;&amp;&quot;&lt;/b&gt;');
  });
});

describe('Settings', () => {
  it('зберігає й відновлює значення', () => {
    const backend = memoryBackend();
    const a = new Settings(new KeyValueStore(backend));
    a.set('stepLen', 0.8);
    a.set('mode', 'car');
    const b = new Settings(new KeyValueStore(backend));
    expect(b.get('stepLen')).toBe(0.8);
    expect(b.get('mode')).toBe('car');
  });

  it('відкидає значення неправильного типу й невідомі ключі', () => {
    const backend = memoryBackend();
    backend.setItem(
      'navigator-bez-gps.settings.v1',
      JSON.stringify({ stepLen: 'багато', tiles: false, зайве: 1 }),
    );
    const s = new Settings(new KeyValueStore(backend));
    expect(s.get('stepLen')).toBe(SETTING_DEFAULTS.stepLen);
    expect(s.get('tiles')).toBe(false);
    expect(s.snapshot()).not.toHaveProperty('зайве');
  });

  it('повідомляє про зміни й кидає помилку для невідомого ключа', () => {
    const s = new Settings(new KeyValueStore(null));
    const seen = [];
    s.on('change', (e) => seen.push(e));
    s.set('mode', 'bike');
    s.set('mode', 'bike');
    expect(seen).toEqual([{ key: 'mode', value: 'bike' }]);
    expect(() => s.set('nope', 1)).toThrow();
  });
});

describe('KeyValueStore', () => {
  it('працює в пам’яті, коли сховища немає, і не падає на пошкоджених даних', () => {
    const s = new KeyValueStore(null);
    s.set('k', { a: 1 });
    expect(s.get('k')).toEqual({ a: 1 });
    const backend = memoryBackend();
    backend.setItem('bad', '{не json');
    expect(new KeyValueStore(backend).get('bad')).toBeNull();
  });
});

describe('RouteLibrary', () => {
  const route = () => new Route(demos.foot_b.coords, { title: 'T' });

  it('тримає не більше 6 недавніх і не дублює маршрути', () => {
    const lib = new RouteLibrary(new KeyValueStore(null));
    const r = route();
    lib.addRecent(r, { mode: 'walk' });
    lib.addRecent(r, { mode: 'walk' });
    expect(lib.recents()).toHaveLength(1);
    for (let i = 0; i < 8; i++) {
      const c = demos.foot_b.coords.map((p) => [p[0] + i * 0.01, p[1]]);
      lib.addRecent(new Route(c, { title: 'R' + i }), { mode: 'walk' });
    }
    expect(lib.recents()).toHaveLength(6);
  });

  it('позицію для відновлення пропонує лише свіжу й не на краях маршруту', () => {
    let now = 1_000_000;
    const lib = new RouteLibrary(new KeyValueStore(null), () => now);
    const r = route();
    lib.saveResume(r, 200);
    expect(lib.findResume(r).s).toBe(200);
    lib.saveResume(r, 10);
    expect(lib.findResume(r)).toBeNull();
    lib.saveResume(r, 200);
    now += 7 * 3600e3;
    expect(lib.findResume(r)).toBeNull();
    expect(routeSignature(r)).toMatch(/^\d+:/);
  });
});

describe('maneuvers', () => {
  const route = new Route(demos.foot_b.coords, { steps: demos.foot_b.steps, stepsMode: 'walk', title: 'T' });

  it('nextTurn іде вперед за позицією й завершується фінішем', () => {
    const first = nextTurn(route, 0);
    expect(first.s).toBeGreaterThan(4);
    expect(nextTurn(route, route.length).type).toBe('arrive');
    expect(nextTurn(null, 0)).toBeNull();
  });

  it('turnText розрізняє кути', () => {
    expect(turnText({ type: 'turn', angle: 90 })).toBe('Праворуч');
    expect(turnText({ type: 'turn', angle: -90 })).toBe('Ліворуч');
    expect(turnText({ type: 'turn', angle: 170 })).toBe('Розворот');
    expect(turnText({ type: 'turn', angle: 5 })).toBe('Прямо');
    expect(turnText({ type: 'arrive', angle: 0 })).toMatch(/прибули/);
  });

  it('піктограма і підпис будуються без помилок для всіх маневрів', () => {
    for (const t of route.turns) {
      expect(turnIconSvg(t)).toContain('<path');
      expect(typeof turnSubtitle(route, t)).toBe('string');
    }
    expect(turnIconSvg(null)).toBe('');
  });
});

describe('SensorAccess і DeviceSensorSource', () => {
  const nav = { userAgent: 'Android Mobile', platform: 'Linux', maxTouchPoints: 5 };

  class FakeWindow extends Emitter {
    DeviceMotionEvent = function () {};
    DeviceOrientationEvent = function () {};
    addEventListener(type, fn) {
      this.on(type, fn);
    }
    removeEventListener(type, fn) {
      this.off(type, fn);
    }
  }

  it('без requestPermission запит не потрібен', async () => {
    const access = new SensorAccess({ win: new FakeWindow(), nav });
    expect(access.needsPrompt).toBe(false);
    await access.request();
    expect(access.asked).toBe(false);
    expect(access.state).toBe('запит не потрібен');
  });

  it('iOS-подібний requestPermission обробляється', async () => {
    const w = new FakeWindow();
    w.DeviceMotionEvent.requestPermission = async () => 'granted';
    w.DeviceOrientationEvent.requestPermission = async () => 'denied';
    const access = new SensorAccess({ win: w, nav });
    await access.request();
    expect(access.asked).toBe(true);
    expect(access.state).toBe('granted');
    expect(access.states).toEqual(['granted', 'denied']);
  });

  it('DeviceSensorSource перетворює події devicemotion на кадри', async () => {
    const w = new FakeWindow();
    const access = new SensorAccess({ win: w, nav });
    const src = new DeviceSensorSource(access, { win: w, now: () => 5000 });
    const samples = [];
    src.on('sample', (s) => samples.push(s));
    expect(await src.start()).toBe(true);
    w.emit('devicemotion', {
      accelerationIncludingGravity: { x: 1, y: 2, z: 9.8 },
      rotationRate: { alpha: 3, beta: 1, gamma: 2 },
      timeStamp: 2000,
    });
    src.stop();
    expect(samples).toEqual([{ t: 2, a: [1, 2, 9.8], r: [1, 2, 3] }]);
  });

  it('повідомляє про відсутність даних і відфільтровує порожні події', async () => {
    const w = new FakeWindow();
    const src = new DeviceSensorSource(new SensorAccess({ win: w, nav }), { win: w });
    const failed = [];
    src.on('failed', () => failed.push(1));
    await src.start();
    w.emit('devicemotion', { accelerationIncludingGravity: null });
    await new Promise((r) => setTimeout(r, 1900));
    expect(failed).toHaveLength(1);
    src.stop();
  }, 5000);

  it('компас iOS читається з webkitCompassHeading', async () => {
    const w = new FakeWindow();
    const src = new DeviceSensorSource(new SensorAccess({ win: w, nav }), { win: w });
    const heads = [];
    src.on('compass', (h) => heads.push(h));
    await src.start();
    w.emit('deviceorientation', { webkitCompassHeading: 123, timeStamp: 1000 });
    src.stop();
    expect(heads[0]).toMatchObject({ h: 123, source: 'iOS' });
  });

  it('порада залежить від причини відмови', () => {
    const access = new SensorAccess({ win: { isSecureContext: false }, nav });
    expect(access.advice()).toMatch(/HTTPS/);
    const denied = new SensorAccess({ win: { isSecureContext: true }, nav });
    denied.asked = true;
    denied.state = 'denied';
    expect(denied.advice()).toMatch(/Chrome/);
  });
});
