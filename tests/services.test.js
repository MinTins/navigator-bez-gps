import { describe, it, expect } from 'vitest';
import { HttpClient, NetworkMonitor, HttpError, describeError } from '../src/services/http.js';
import { PackHolder } from '../src/services/PackHolder.js';
import { ProviderHealth } from '../src/services/ProviderHealth.js';
import { RoutingService } from '../src/services/RoutingService.js';
import { GeocodingService, explainServiceError } from '../src/services/GeocodingService.js';

const A = { lat: 50.4501, lon: 30.5234 };
const B = { lat: 50.4486, lon: 30.5143 };

const jsonResponse = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

const osrmBody = {
  code: 'Ok',
  routes: [
    {
      distance: 700,
      duration: 500,
      geometry: {
        coordinates: [
          [30.5234, 50.4501],
          [30.5143, 50.4486],
        ],
      },
      legs: [{ steps: [] }],
    },
  ],
};

function makeServices(fetchFn, holder = new PackHolder()) {
  const monitor = new NetworkMonitor();
  const http = new HttpClient({ fetchFn, monitor });
  const health = new ProviderHealth();
  return {
    http,
    monitor,
    health,
    holder,
    routing: new RoutingService({ http, holder, health }),
    geo: new GeocodingService({ http, holder, health }),
  };
}

describe('HttpClient', () => {
  it('кидає HttpError для статусу >= 400', async () => {
    const { http } = makeServices(async () => jsonResponse({}, 403));
    await expect(http.json('https://x.test')).rejects.toMatchObject({ status: 403 });
  });

  it('мережеву помилку фіксує в моніторі', async () => {
    const { http, monitor } = makeServices(async () => {
      throw new TypeError('fail');
    });
    await expect(http.json('https://x.test')).rejects.toBeInstanceOf(TypeError);
    expect(monitor.recentlyFailed).toBe(true);
  });

  it('describeError дає зрозумілий текст', () => {
    expect(describeError(new HttpError(403))).toMatch(/403/);
    expect(describeError(new TypeError('x'))).toMatch(/заблоковано/);
    expect(describeError({ name: 'AbortError' })).toBe('таймаут');
  });
});

describe('RoutingService', () => {
  it('повертає маршрут від першого працюючого сервісу', async () => {
    const urls = [];
    const { routing } = makeServices(async (url) => {
      urls.push(url);
      return jsonResponse(osrmBody);
    });
    const routes = await routing.route([A, B], 'walk');
    expect(routes).toHaveLength(1);
    expect(routes[0].coords[0]).toEqual([50.4501, 30.5234]);
    expect(urls[0]).toContain('routed-foot');
  });

  it('переходить на запасний сервіс, коли основний недоступний', async () => {
    let calls = 0;
    const { routing, health } = makeServices(async (url) => {
      calls++;
      if (url.includes('routing.openstreetmap.de')) throw new TypeError('blocked');
      return jsonResponse(osrmBody);
    });
    const routes = await routing.route([A, B], 'car');
    expect(routes).toHaveLength(1);
    expect(calls).toBe(2);
    expect(health.rank('osrm:fossgis:car')).toBe(2);
    expect(health.rank('osrm:demo')).toBe(0);
  });

  it('«немає маршруту» — остаточна відповідь, інші сервіси не опитуються', async () => {
    let calls = 0;
    const { routing } = makeServices(async () => {
      calls++;
      return jsonResponse({ code: 'NoRoute' });
    });
    await expect(routing.route([A, B], 'car')).rejects.toMatchObject({ kind: 'route' });
    expect(calls).toBe(1);
  });

  it('після мережевого збою вбудована карта стає першою', async () => {
    const holder = new PackHolder({
      route: () => [{ coords: [[1, 1]], steps: [], dist: 10, dur: 5 }],
    });
    const { routing, monitor } = makeServices(async () => {
      throw new TypeError('offline');
    }, holder);
    monitor.reportFailure();
    const routes = await routing.route([A, B], 'walk');
    expect(routes[0].dist).toBe(10);
  });

  it('усі сервіси відмовили → помилка зі списком причин і зрозумілим поясненням', async () => {
    const { routing } = makeServices(async () => {
      throw new TypeError('offline');
    });
    const err = await routing.route([A, B], 'walk').catch((e) => e);
    expect(err.list.length).toBeGreaterThanOrEqual(2);
    expect(explainServiceError(err)).toMatch(/Сервіси маршрутів не відповіли/);
  });
});

describe('GeocodingService', () => {
  it('Photon → Nominatim, якщо перший не відповів', async () => {
    const { geo } = makeServices(async (url) => {
      if (url.includes('photon')) throw new HttpError(503);
      return jsonResponse([{ lat: '50.45', lon: '30.52', display_name: 'Київ, Україна' }]);
    });
    const place = await geo.geocode('Київ');
    expect(place).toMatchObject({ lat: 50.45, lon: 30.52 });
  });

  it('використовує офлайн-пошук, коли мережа нещодавно відмовила', async () => {
    const holder = new PackHolder({ search: () => [{ lat: 1, lon: 2, label: 'Локально' }] });
    const { geo, monitor } = makeServices(async () => {
      throw new TypeError('offline');
    }, holder);
    monitor.reportFailure();
    expect((await geo.geocode('щось')).label).toBe('Локально');
  });

  it('усі джерела недоступні → помилка kind=geo', async () => {
    const { geo } = makeServices(async () => {
      throw new TypeError('offline');
    });
    await expect(geo.list('Київ')).rejects.toMatchObject({ kind: 'geo' });
  });

  it('підказки поєднують офлайн і онлайн без дублікатів', async () => {
    const holder = new PackHolder({ search: () => [{ lat: 50.45, lon: 30.52, label: 'Хрещатик' }] });
    const { geo } = makeServices(
      async () =>
        jsonResponse({
          features: [
            { geometry: { coordinates: [30.52, 50.45] }, properties: { name: 'Хрещатик' } },
            { geometry: { coordinates: [30.6, 50.4] }, properties: { name: 'Інша вулиця' } },
          ],
        }),
      holder,
    );
    const updates = [];
    const list = await geo.suggest('хре', { onUpdate: (l) => updates.push(l) });
    expect(updates).toHaveLength(1);
    expect(list.map((p) => p.label)).toEqual(['Хрещатик', 'Інша вулиця']);
  });
});

describe('ProviderHealth', () => {
  it('сортує стабільно: робочі → невідомі → зламані', () => {
    const h = new ProviderHealth();
    h.markBad('b');
    h.markOk('c');
    const ordered = h.order([{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]);
    expect(ordered.map((p) => p.id)).toEqual(['c', 'a', 'd', 'b']);
  });
});
