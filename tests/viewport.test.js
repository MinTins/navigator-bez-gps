import { describe, it, expect } from 'vitest';
import { Viewport } from '../src/map/Viewport.js';
import { worldPixel, unprojectPixel, metersPerPixel } from '../src/map/geo.js';

describe('geo', () => {
  it('worldPixel і unprojectPixel взаємно обернені', () => {
    const [x, y] = worldPixel(50.4501, 30.5234, 16);
    const [lat, lon] = unprojectPixel(x, y, 16);
    expect(lat).toBeCloseTo(50.4501, 8);
    expect(lon).toBeCloseTo(30.5234, 8);
  });

  it('метрів на піксель зменшується вдвічі з кожним масштабом', () => {
    expect(metersPerPixel(50, 16) / metersPerPixel(50, 17)).toBeCloseTo(2, 8);
    expect(metersPerPixel(0, 0)).toBeCloseTo(156543.03392, 3);
  });
});

describe('Viewport', () => {
  it('центр проєктується в середину екрана', () => {
    const v = new Viewport({ width: 400, height: 600 });
    const [x, y] = v.toScreen(v.lat, v.lon);
    expect(x).toBeCloseTo(200, 6);
    expect(y).toBeCloseTo(300, 6);
  });

  it('fromScreen обертає toScreen, у тому числі після повороту', () => {
    const v = new Viewport({ width: 400, height: 600, rot: 37, zoom: 16.5 });
    const [lat, lon] = v.fromScreen(120, 410);
    const [x, y] = v.toScreen(lat, lon);
    expect(x).toBeCloseTo(120, 5);
    expect(y).toBeCloseTo(410, 5);
  });

  it('pan зсуває карту разом із пальцем', () => {
    const v = new Viewport({ width: 400, height: 600, rot: 25 });
    const before = v.fromScreen(200, 300);
    v.pan(50, -30);
    const [x, y] = v.toScreen(before[0], before[1]);
    expect(x).toBeCloseTo(250, 5);
    expect(y).toBeCloseTo(270, 5);
  });

  it('applyGesture тримає точку під пальцем', () => {
    const v = new Viewport({ width: 400, height: 600, zoom: 15 });
    const anchor = v.fromScreen(150, 200);
    v.applyGesture(150, 200, 180, 220, 16.4, 30);
    const [x, y] = v.toScreen(anchor[0], anchor[1]);
    expect(x).toBeCloseTo(180, 4);
    expect(y).toBeCloseTo(220, 4);
    expect(v.zoom).toBe(16.4);
    expect(v.rot).toBe(30);
  });

  it('fitPoints вміщує маршрут у видиму область', () => {
    const v = new Viewport({ width: 400, height: 700 });
    const pts = [
      [50.4, 30.4],
      [50.5, 30.6],
    ];
    v.fitPoints(pts, { top: 100, bottom: 50, side: 30 });
    for (const p of pts) {
      const [x, y] = v.toScreen(p[0], p[1]);
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(400);
      expect(y).toBeGreaterThan(100 - 1);
      expect(y).toBeLessThan(700 - 50 + 1);
    }
    expect(v.rot).toBe(0);
  });

  it('centerOn із накладкою піднімає точку над нижньою панеллю', () => {
    const v = new Viewport({ width: 400, height: 700 });
    v.centerOn(50.45, 30.52, 300);
    const [, y] = v.toScreen(50.45, 30.52);
    expect(y).toBeCloseTo(350 - 150, 4);
  });

  it('clampZoom тримає масштаб у межах', () => {
    const v = new Viewport();
    expect(v.clampZoom(1)).toBe(3);
    expect(v.clampZoom(25)).toBe(19.5);
  });
});
