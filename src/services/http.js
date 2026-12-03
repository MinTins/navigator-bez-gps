/** HTTP-помилка з кодом статусу. */
export class HttpError extends Error {
  constructor(status) {
    super('HTTP ' + status);
    this.name = 'HttpError';
    this.status = status;
  }
}

/**
 * Запам'ятовує, коли востаннє не вдався мережевий запит. Від цього залежить, чи віддавати
 * перевагу вбудованій офлайн-карті над онлайн-сервісами.
 */
export class NetworkMonitor {
  constructor({ now = () => Date.now(), window: windowMs = 120000 } = {}) {
    this.now = now;
    this.windowMs = windowMs;
    this.failedAt = -Infinity;
  }

  reportFailure() {
    this.failedAt = this.now();
  }

  /** Чи була мережева помилка нещодавно. */
  get recentlyFailed() {
    return this.now() - this.failedAt < this.windowMs;
  }
}

/**
 * Тонка обгортка над fetch із таймаутом, зовнішнім сигналом скасування та обліком мережевих збоїв.
 * Усі залежності передаються ззовні, тому клас перевіряється без мережі.
 */
export class HttpClient {
  /**
   * @param {{fetchFn?: typeof fetch, monitor?: NetworkMonitor}} [options]
   */
  constructor({ fetchFn, monitor } = {}) {
    this.fetchFn = fetchFn || ((...args) => globalThis.fetch(...args));
    this.monitor = monitor || new NetworkMonitor();
  }

  /** Виконує запит із таймаутом; помилку мережі (TypeError) фіксує в моніторі. */
  async request(url, { timeout = 15000, signal, init = {} } = {}) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeout);
    if (signal) signal.addEventListener('abort', () => ac.abort(), { once: true });
    try {
      const res = await this.fetchFn(url, {
        referrerPolicy: 'strict-origin-when-cross-origin',
        ...init,
        signal: ac.signal,
      });
      if (!res.ok) throw new HttpError(res.status);
      return res;
    } catch (e) {
      if (e instanceof TypeError) this.monitor.reportFailure();
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async json(url, options) {
    return (await this.request(url, options)).json();
  }

  async bytes(url, options) {
    return new Uint8Array(await (await this.request(url, options)).arrayBuffer());
  }
}

/** Людське пояснення помилки запиту. */
export function describeError(e) {
  if (e && e.status === 403) return 'HTTP 403: сервер відхилив запит';
  if (e && e.status === 429) return 'HTTP 429: забагато запитів';
  if (e && e.status) return 'HTTP ' + e.status;
  if (e && e.name === 'AbortError') return 'таймаут';
  if (e instanceof TypeError) return 'запит заблоковано (мережа, CORS або політика безпеки)';
  return (e && e.message) || 'помилка';
}
