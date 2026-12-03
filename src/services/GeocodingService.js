import { describeError } from './http.js';

const PHOTON = 'https://photon.komoot.io/api/';
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';

function photonLabel(p) {
  const street = p.street ? p.street + (p.housenumber ? ' ' + p.housenumber : '') : '';
  const first = p.name || street || p.city || p.state || '';
  const parts = [first];
  if (p.name && street) parts.push(street);
  const area = p.city || p.district || p.county || p.state;
  if (area && area !== first) parts.push(area);
  return parts.filter(Boolean).join(', ');
}

/** @typedef {{lat:number, lon:number, label:string, sub?:string}} Place */

/**
 * Пошук адрес і місць. Джерела: вбудована офлайн-карта, Photon, Nominatim.
 * Офлайн-пошук іде першим, коли мережа нещодавно відмовила; інакше він лише доповнює онлайн-підказки.
 */
export class GeocodingService {
  /**
   * @param {{http: import('./http.js').HttpClient, holder: import('./PackHolder.js').PackHolder,
   *          health: import('./ProviderHealth.js').ProviderHealth, center?: () => {lat:number, lon:number}}} deps
   *   center — поточний центр карти: за ним ранжуються результати
   */
  constructor({ http, holder, health, center = () => ({ lat: 50.4501, lon: 30.5234 }) }) {
    this.http = http;
    this.holder = holder;
    this.health = health;
    this.center = center;
  }

  /** Результати вбудованого пошуку (порожньо, якщо пакет ще не завантажено). */
  local(query, limit) {
    const pack = this.holder.pack;
    return pack ? pack.search(query, limit, this.center()) : [];
  }

  /** Підказки з Photon (для випадного списку під час набору). */
  async photon(query, limit, signal) {
    const c = this.center();
    const url = `${PHOTON}?q=${encodeURIComponent(query)}&limit=${limit}&lat=${c.lat.toFixed(4)}&lon=${c.lon.toFixed(4)}`;
    const j = await this.http.json(url, { timeout: 9000, signal });
    return (j.features || []).map((f) => ({
      lat: f.geometry.coordinates[1],
      lon: f.geometry.coordinates[0],
      label: photonLabel(f.properties),
      sub: f.properties.state || f.properties.country || '',
    }));
  }

  async nominatim(query, limit) {
    const url = `${NOMINATIM}?format=json&limit=${limit}&accept-language=uk&q=${encodeURIComponent(query)}`;
    const j = await this.http.json(url, { timeout: 12000 });
    return j.map((r) => ({
      lat: +r.lat,
      lon: +r.lon,
      label: (r.display_name || query).split(',').slice(0, 3).join(',').trim(),
      sub: '',
    }));
  }

  /**
   * Підказки під час набору: спершу миттєві офлайн-результати, потім онлайн.
   * @param {(places: Place[]) => void} onUpdate викликається щоразу, коли список поповнився
   */
  async suggest(query, { limit = 6, signal, onUpdate } = {}) {
    await this.holder.ready;
    const local = this.local(query, limit);
    if (local.length && onUpdate) onUpdate(local);
    const online = await this.photon(query, limit, signal);
    const seen = new Set(local.map((p) => p.label + '|' + p.lat.toFixed(3)));
    return local.concat(online.filter((p) => !seen.has(p.label + '|' + p.lat.toFixed(3)))).slice(0, 8);
  }

  /** Повний пошук одного місця: офлайн (якщо мережа лягла) → Photon → Nominatim → офлайн як остання надія. */
  async list(query, limit = 1) {
    await this.holder.ready;
    if (this.http.monitor.recentlyFailed) {
      const l = this.local(query, limit);
      if (l.length) return l;
    }
    const failures = [];
    let answered = false;
    const photonFirst = this.health.rank('geo:photon') < 2;
    const order = photonFirst
      ? [
          ['Photon', 'geo:photon', (q, n) => this.photon(q, n)],
          ['Nominatim', 'geo:nominatim', (q, n) => this.nominatim(q, n)],
        ]
      : [
          ['Nominatim', 'geo:nominatim', (q, n) => this.nominatim(q, n)],
          ['Photon', 'geo:photon', (q, n) => this.photon(q, n)],
        ];
    for (const [name, id, fn] of order) {
      try {
        const l = await fn(query, limit);
        this.health.markOk(id);
        answered = true;
        if (l.length) return l;
      } catch (e) {
        this.health.markBad(id);
        failures.push({ provider: { name }, error: e });
      }
    }
    const local = this.local(query, limit);
    if (local.length) return local;
    if (!answered) {
      const e = new Error('Пошук адрес недоступний');
      e.list = failures;
      e.kind = 'geo';
      throw e;
    }
    return [];
  }

  async geocode(query) {
    return (await this.list(query, 1))[0] || null;
  }
}

/**
 * Пояснення збою для користувача: що відповів кожен сервіс і що робити.
 * @param {Error & {list?: {provider:{name:string, local?:boolean}, error:Error}[], kind?: string}} e
 * @param {{packTitle?: string}} [ctx]
 * @returns {string} звичайний текст (без HTML)
 */
export function explainServiceError(e, ctx = {}) {
  if (!e.list) return e.message;
  const packFailure = e.list.find((x) => x.provider.local);
  if (packFailure) {
    const m = packFailure.error.message;
    if (/поза межами/i.test(m)) {
      return `${m}. Вбудована карта покриває лише область «${ctx.packTitle || '—'}», а зовнішні сервіси зараз недоступні. Вкажіть точки всередині цієї області.`;
    }
    if (
      /немає доріг|не знайдено маршруту/i.test(m) &&
      e.list.length > 1 &&
      e.list.every((x) => x.provider.local || isNetworkError(x.error))
    ) {
      return `${m}. Зовнішні сервіси маршрутів недоступні, тож працює лише вбудована карта: посуньте точку ближче до дороги.`;
    }
  }
  const what = e.kind === 'geo' ? 'Пошук адрес' : 'Сервіси маршрутів';
  const parts = e.list.map((x) => `${x.provider.name}: ${describeError(x.error)}`);
  let text = `${what} не відповіли. ${parts.join('; ')}.`;
  if (e.list.some((x) => x.error.status === 403)) {
    text +=
      ' HTTP 403 означає, що сервер сам відхилив запит для вашого з’єднання. Це не CORS і не помилка введених даних.';
  } else if (e.list.some((x) => isNetworkError(x.error))) {
    text += ' Запити не доходять до сервісу: перевірте інтернет, VPN, фільтри та блокувальники.';
  }
  return text;
}

function isNetworkError(e) {
  return e instanceof TypeError || e.status === 403 || e.status === 429 || e.name === 'AbortError';
}
