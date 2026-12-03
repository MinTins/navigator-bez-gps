import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { OfflinePack } from '../src/map/pack/OfflinePack.js';

const golden = JSON.parse(readFileSync(new URL('./fixtures/golden-pack.json', import.meta.url), 'utf8'));
const PACK_FILE = new URL('../public/data/kyiv-oblast.drp.gz', import.meta.url);

const sha = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16);

describe('OfflinePack: еталон оригінального прототипу', () => {
  let pack;
  beforeAll(async () => {
    pack = await OfflinePack.fromBytes(new Uint8Array(readFileSync(PACK_FILE)));
  });

  it('читає метадані пакета', () => {
    expect(pack.title).toMatch(/Київ/);
    expect(pack.bbox).toHaveLength(4);
    expect(pack.graph.N).toBeGreaterThan(1000);
  });

  for (const g of golden.routes) {
    it(`маршрут «${g.name}»`, () => {
      if (g.error) {
        expect(() => pack.route(g.wps, g.mode)).toThrow(g.error);
        return;
      }
      const routes = pack.route(g.wps, g.mode);
      expect(routes).toHaveLength(g.count);
      routes.forEach((r, i) => {
        const e = g.items[i];
        expect(r.dist).toBeCloseTo(e.dist, 6);
        expect(r.dur).toBeCloseTo(e.dur, 6);
        expect(r.coords).toHaveLength(e.pts);
        expect(r.steps).toHaveLength(e.steps);
        expect(sha([r.coords, r.steps])).toBe(e.hash);
      });
    });
  }

  for (const g of golden.searches) {
    it(`пошук «${g.q}»`, () => {
      const res = pack.search(g.q, 6, { lat: 50.45, lon: 30.52 });
      expect(res).toHaveLength(g.n);
      if (g.n) {
        expect(res[0].label).toBe(g.first);
        expect(sha(res)).toBe(g.hash);
      }
    });
  }
});
