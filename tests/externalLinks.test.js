import { describe, it, expect } from 'vitest';
import demos from '../src/data/demoRoutes.json';
import { Route } from '../src/route/Route.js';
import { buildExternalLinks, routeWaypoints, parseShareHash } from '../src/route/externalLinks.js';
import { parseCoordText } from '../src/route/mapLinks.js';

const route = new Route(demos.foot_b.coords, { title: 'T' });

describe('externalLinks', () => {
  it('без збережених точок бере початок і кінець лінії', () => {
    const w = routeWaypoints(route, null);
    expect(w).toHaveLength(2);
    expect(w[0].lat).toBeCloseTo(route.pts[0][0], 6);
  });

  it('будує посилання для кожного сервісу з урахуванням режиму й проміжних точок', () => {
    const meta = {
      wps: [
        { lat: 50.45, lon: 30.52 },
        { lat: 50.451, lon: 30.53 },
        { lat: 50.46, lon: 30.54 },
      ],
    };
    const l = buildExternalLinks(route, meta, 'bike', 'https://example.github.io/app/?x=1#old');
    expect(l.google).toContain('travelmode=bicycling');
    expect(l.google).toContain('waypoints=50.451000,30.530000');
    expect(l.waze).toContain('ll=50.460000,30.540000');
    expect(l.osm).toContain('fossgis_osrm_bike');
    expect(l.share).toBe(
      'https://example.github.io/app/?x=1#r=50.450000,30.520000;50.451000,30.530000;50.460000,30.540000&m=bike',
    );
  });

  it('посилання «поділитися» читається назад', () => {
    const l = buildExternalLinks(route, null, 'car', 'https://x.test/');
    const parsed = parseShareHash('#' + l.share.split('#')[1], parseCoordText);
    expect(parsed.mode).toBe('car');
    expect(parsed.pts).toHaveLength(2);
    expect(parsed.pts[0].lat).toBeCloseTo(route.pts[0][0], 5);
  });

  it('некоректний хеш → null', () => {
    expect(parseShareHash('', parseCoordText)).toBeNull();
    expect(parseShareHash('#r=50.4,30.5', parseCoordText)).toBeNull();
    expect(parseShareHash('#foo', parseCoordText)).toBeNull();
  });
});
