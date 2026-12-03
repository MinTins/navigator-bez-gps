import { describe, it, expect, vi } from 'vitest';
import { TileLayer } from '../src/map/tiles/TileLayer.js';
import { RenderQueue } from '../src/map/tiles/RenderQueue.js';
import { isBlockedPixels } from '../src/map/tiles/blockedTile.js';
import { tileOrder, TILE_SOURCES } from '../src/map/tiles/TileSources.js';
import { OpenFreeMapSource } from '../src/map/tiles/OpenFreeMapSource.js';
import { HttpClient } from '../src/services/http.js';
import { PackHolder } from '../src/services/PackHolder.js';
import { Settings } from '../src/app/Settings.js';
import { KeyValueStore } from '../src/app/storage.js';
import { Viewport } from '../src/map/Viewport.js';

describe('RenderQueue', () => {
  it('виконує задачі пачками в межах бюджету часу', () => {
    let clock = 0;
    const scheduled = [];
    const q = new RenderQueue({ budgetMs: 10, now: () => clock, schedule: (fn) => scheduled.push(fn) });
    const done = [];
    for (let i = 0; i < 5; i++) {
      q.push(() => {
        done.push(i);
        clock += 6;
      });
    }
    expect(scheduled).toHaveLength(1);
    scheduled.shift()();
    expect(done).toEqual([0, 1]);
    expect(scheduled).toHaveLength(1);
    while (scheduled.length) scheduled.shift()();
    expect(done).toEqual([0, 1, 2, 3, 4]);
    expect(q.busy).toBe(false);
  });

  it('помилка в задачі не зупиняє чергу', () => {
    const scheduled = [];
    const q = new RenderQueue({ now: () => 0, schedule: (fn) => scheduled.push(fn) });
    const ok = vi.fn();
    q.push(() => {
      throw new Error('поламаний тайл');
    });
    q.push(ok);
    scheduled.shift()();
    expect(ok).toHaveBeenCalled();
  });
});

describe('isBlockedPixels', () => {
  const fill = (n, rgb) => Array.from({ length: n }, () => [...rgb, 255]).flat();
  it('розпізнає заглушку: багато білого й трохи чорного', () => {
    expect(
      isBlockedPixels(
        new Uint8ClampedArray([
          ...fill(700, [255, 255, 255]),
          ...fill(40, [0, 0, 0]),
          ...fill(260, [120, 120, 120]),
        ]),
      ),
    ).toBe(true);
  });
  it('справжній тайл (мало білого) не вважається заглушкою', () => {
    expect(
      isBlockedPixels(
        new Uint8ClampedArray([
          ...fill(400, [255, 255, 255]),
          ...fill(40, [0, 0, 0]),
          ...fill(560, [120, 150, 120]),
        ]),
      ),
    ).toBe(false);
  });
});

describe('TileSources', () => {
  it('порядок перемикання включає пакет лише коли він очікується', () => {
    expect(tileOrder(true)).toContain('pack');
    expect(tileOrder(false)).not.toContain('pack');
  });
  it('усі растрові джерела будують адресу тайла', () => {
    for (const [id, s] of Object.entries(TILE_SOURCES)) {
      if (!s.vector) expect(s.url(16, 38324, 22098), id).toMatch(/^https:\/\//);
    }
  });
});

describe('OpenFreeMapSource', () => {
  it('запам’ятовує шаблон і використовує збережений, коли мережі немає', async () => {
    const store = new KeyValueStore(null);
    let online = true;
    const fetchFn = async () => {
      if (!online) throw new TypeError('offline');
      return { ok: true, status: 200, json: async () => ({ tiles: ['https://t.test/{z}/{x}/{y}.pbf'] }) };
    };
    const first = new OpenFreeMapSource({ http: new HttpClient({ fetchFn }), store });
    expect(await first.template()).toBe('https://t.test/{z}/{x}/{y}.pbf');
    online = false;
    const second = new OpenFreeMapSource({ http: new HttpClient({ fetchFn }), store });
    expect(await second.template()).toBe('https://t.test/{z}/{x}/{y}.pbf');
  });

  it('без збереженого шаблону й мережі кидає помилку', async () => {
    const src = new OpenFreeMapSource({
      http: new HttpClient({
        fetchFn: async () => {
          throw new TypeError('offline');
        },
      }),
      store: new KeyValueStore(null),
    });
    await expect(src.template()).rejects.toBeInstanceOf(TypeError);
  });
});

describe('TileLayer', () => {
  const make = (overrides = {}, holder = new PackHolder()) => {
    const settings = new Settings(new KeyValueStore(null), overrides);
    const notices = [];
    let dirty = 0;
    const layer = new TileLayer({
      settings,
      holder,
      http: new HttpClient({ fetchFn: async () => ({ ok: false, status: 500 }) }),
      renderer: { render: () => ({}) },
      onDirty: () => dirty++,
      notify: (m) => notices.push(m),
      dom: { createCanvas: () => ({ getContext: () => ({}) }), createImage: () => ({}) },
    });
    return { layer, settings, notices, dirty: () => dirty };
  };

  it('стартує з бажаного джерела; «pack» без пакета замінюється на «topo»', () => {
    expect(make({ tileSource: 'osm' }).layer.src).toBe('osm');
    expect(make({ tileSource: 'pack' }).layer.src).toBe('topo');
    expect(make({ tileSource: 'pack' }, new PackHolder({ contains: () => true })).layer.src).toBe('pack');
  });

  it('після кількох збоїв перемикається на наступне джерело й повідомляє', async () => {
    const { layer, notices } = make({ tileSource: 'ofm', tileAuto: true });
    const ctx = { save() {}, restore() {}, translate() {}, rotate() {}, drawImage() {} };
    const vp = new Viewport({ width: 600, height: 600, zoom: 15 });
    expect(layer.src).toBe('ofm');
    layer.draw(ctx, vp, false); // запити тайлів завершаться помилкою HTTP 500
    await new Promise((r) => setTimeout(r, 20));
    expect(layer.isDead('ofm')).toBe(true);
    expect(layer.src).not.toBe('ofm');
    expect(notices[0]).toMatch(/Перемикаю підкладку/);
  });

  it('без автоперемикання лишається на поточному джерелі', async () => {
    const { layer, notices } = make({ tileSource: 'ofm', tileAuto: false });
    const ctx = { save() {}, restore() {}, translate() {}, rotate() {}, drawImage() {} };
    layer.draw(ctx, new Viewport({ width: 600, height: 600, zoom: 15 }), false);
    await new Promise((r) => setTimeout(r, 20));
    expect(layer.src).toBe('ofm');
    expect(notices).toHaveLength(0);
  });

  it('note: усі джерела мертві → повідомлення «offline»', () => {
    const { layer } = make();
    const vp = new Viewport();
    expect(layer.note(vp)).toBeNull();
    for (const k of layer.order) layer.stats[k] = { ok: 0, fail: 9, checked: 0 };
    expect(layer.note(vp)).toEqual({ kind: 'offline' });
  });

  it('note: поза межами вбудованої карти', () => {
    const holder = new PackHolder({ contains: () => false, title: 'Київ та область' });
    const { layer } = make({ tileSource: 'pack' }, holder);
    expect(layer.note(new Viewport())).toEqual({ kind: 'outside', title: 'Київ та область' });
  });

  it('select очищує лічильники й просить перемалювати', () => {
    const { layer, dirty } = make();
    layer.stats.topo = { ok: 0, fail: 9, checked: 0 };
    layer.select('osm');
    expect(layer.src).toBe('osm');
    expect(layer.isDead('topo')).toBe(false);
    expect(dirty()).toBe(1);
  });

  it('без увімкненої підкладки нічого не малює', () => {
    const { layer } = make({ tiles: false });
    const calls = [];
    layer.draw({ save: () => calls.push('save') }, new Viewport(), false);
    expect(calls).toHaveLength(0);
    expect(layer.attribution).toBe('');
  });
});
