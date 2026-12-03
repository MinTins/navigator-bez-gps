import { routeKind } from '../core/modes.js';
import { stepsFromOSRM } from '../route/formats.js';
import { routeFromValhalla } from '../route/valhalla.js';

const OSRM_FOSSGIS = {
  walk: 'https://routing.openstreetmap.de/routed-foot/route/v1/driving/',
  bike: 'https://routing.openstreetmap.de/routed-bike/route/v1/driving/',
  car: 'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
};
const OSRM_DEMO = 'https://router.project-osrm.org/route/v1/driving/';
const VALHALLA = 'https://valhalla1.openstreetmap.de/route';
const VALHALLA_COSTING = { walk: 'pedestrian', bike: 'bicycle', car: 'auto' };

const NO_ROUTE = 'Між цими точками не знайдено маршруту. Перевірте, чи точки поряд із дорогами.';
const OSRM_ERRORS = {
  NoRoute: NO_ROUTE,
  NoSegment: 'Одна з точок занадто далеко від доріг. Посуньте її ближче.',
};

const coordString = (pts) => pts.map((p) => p.lon.toFixed(6) + ',' + p.lat.toFixed(6)).join(';');

/** Помилка, після якої перебирати інші сервіси марно (наприклад, маршруту справді немає). */
function finalError(message) {
  const e = new Error(message);
  e.final = true;
  return e;
}

/** @typedef {{coords:number[][], steps:object[]|null, dist:number, dur:number}} RouteAlternative */

class OsrmProvider {
  constructor(http, id, name, base) {
    Object.assign(this, { http, id, name, base });
  }

  async run(points) {
    const url = `${this.base}${coordString(points)}?overview=full&geometries=geojson&steps=true&alternatives=${points.length === 2}`;
    const j = await this.http.json(url, { timeout: 25000 });
    if (j.code !== 'Ok' || !j.routes || !j.routes.length) {
      throw finalError(OSRM_ERRORS[j.code] || j.message || j.code || 'Маршрут не знайдено');
    }
    return j.routes.map((r) => ({
      coords: r.geometry.coordinates.map((c) => [c[1], c[0]]),
      steps: stepsFromOSRM(r),
      dist: r.distance,
      dur: r.duration,
    }));
  }
}

class ValhallaProvider {
  constructor(http, costing) {
    Object.assign(this, { http, costing, id: 'valhalla:' + costing, name: 'Valhalla' });
  }

  async run(points) {
    const query = {
      locations: points.map((p) => ({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) })),
      costing: this.costing,
      directions_options: { language: 'uk-UA', units: 'kilometers' },
    };
    if (points.length === 2) query.alternates = 2;
    let j;
    try {
      j = await this.http.json(`${VALHALLA}?json=${encodeURIComponent(JSON.stringify(query))}`, {
        timeout: 25000,
      });
    } catch (e) {
      if (e.status === 400) throw finalError(NO_ROUTE);
      throw e;
    }
    if (!j.trip) throw new Error('Порожня відповідь Valhalla');
    return [j.trip, ...(j.alternates || []).map((a) => a.trip)].map(routeFromValhalla);
  }
}

class PackProvider {
  constructor(holder, mode) {
    Object.assign(this, { holder, mode, id: 'pack', name: 'Вбудована карта', local: true });
  }

  async run(points) {
    const pack = await this.holder.ready;
    if (!pack) throw new Error('Вбудована карта недоступна');
    return pack
      .route(
        points.map((p) => ({ lat: p.lat, lon: p.lon })),
        this.mode,
      )
      .map((r) => ({ coords: r.coords, steps: r.steps, dist: r.dist, dur: r.dur }));
  }
}

/**
 * Побудова маршруту: пробує сервіси по черзі (спершу ті, що відповідали, потім невідомі, потім зламані).
 * Вбудована офлайн-карта — перша, якщо мережа нещодавно відмовила, інакше остання.
 */
export class RoutingService {
  /**
   * @param {{http: import('./http.js').HttpClient, holder: import('./PackHolder.js').PackHolder,
   *          health: import('./ProviderHealth.js').ProviderHealth}} deps
   */
  constructor({ http, holder, health }) {
    this.http = http;
    this.holder = holder;
    this.health = health;
  }

  /** Список сервісів для режиму у порядку за замовчуванням. */
  providers(mode) {
    const kind = routeKind(mode);
    const http = this.http;
    const list = [new OsrmProvider(http, 'osrm:fossgis:' + kind, 'OSRM (FOSSGIS)', OSRM_FOSSGIS[kind])];
    if (kind === 'car') list.push(new OsrmProvider(http, 'osrm:demo', 'OSRM (demo)', OSRM_DEMO));
    list.push(new ValhallaProvider(http, VALHALLA_COSTING[kind]));
    list.push(new PackProvider(this.holder, kind));
    return list;
  }

  #ordered(mode) {
    const preferLocal = this.http.monitor.recentlyFailed;
    const rank = (p) => (p.local ? (preferLocal ? -1 : 3) : this.health.rank(p.id));
    return this.health.order(this.providers(mode), rank);
  }

  /**
   * @param {{lat:number, lon:number}[]} points початок, проміжні точки, кінець
   * @param {string} mode walk | bike | moto | car
   * @returns {Promise<RouteAlternative[]>}
   * @throws помилка з полями `list` (що відповів кожен сервіс) і `kind: 'route'`
   */
  async route(points, mode) {
    const failures = [];
    for (const provider of this.#ordered(mode)) {
      try {
        const result = await provider.run(points);
        this.health.markOk(provider.id);
        return result;
      } catch (e) {
        failures.push({ provider, error: e });
        if (!provider.local && !e.final) this.health.markBad(provider.id);
        if (e.final && !provider.local) break;
      }
    }
    const e = new Error('Сервіси маршрутів не відповіли');
    e.list = failures;
    e.kind = 'route';
    throw e;
  }
}
