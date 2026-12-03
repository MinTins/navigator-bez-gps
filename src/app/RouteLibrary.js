const KEYS = {
  current: 'navigator-bez-gps.route.v1',
  recent: 'navigator-bez-gps.recent.v1',
  resume: 'navigator-bez-gps.resume.v1',
};
const MAX_RECENT = 6;
const RESUME_TTL_MS = 6 * 3600e3;

/** Підпис маршруту: однаковий маршрут → однаковий підпис (для списку недавніх і відновлення позиції). */
export function routeSignature(route) {
  return Math.round(route.length) + ':' + route.pts[0][0].toFixed(4) + ',' + route.pts[0][1].toFixed(4);
}

/** Зберігаване представлення маршруту. */
export function serializeRoute(route, { mode, wps, demo }) {
  return {
    coords: route.pts.map((p) => [+p[0].toFixed(5), +p[1].toFixed(5)]),
    steps: route.steps,
    stepsMode: route.stepsMode,
    title: route.title,
    mode,
    wps,
    demo,
  };
}

/**
 * Збереження між сеансами: поточний маршрут, список недавніх і позиція для відновлення
 * (на випадок, коли браузер вивантажив сторінку посеред поїздки).
 */
export class RouteLibrary {
  /** @param {import('./storage.js').KeyValueStore} store @param {() => number} [now] */
  constructor(store, now = () => Date.now()) {
    this.store = store;
    this.now = now;
  }

  saveCurrent(data) {
    this.store.set(KEYS.current, data);
  }

  loadCurrent() {
    const d = this.store.get(KEYS.current);
    return d && Array.isArray(d.coords) && d.coords.length > 1 ? d : null;
  }

  recents() {
    const list = this.store.get(KEYS.recent);
    return Array.isArray(list) ? list : [];
  }

  /** Додає маршрут на початок списку недавніх; якщо сховище переповнене, скорочує список. */
  addRecent(route, data) {
    const sig = routeSignature(route);
    const list = this.recents().filter((e) => e.sig !== sig);
    list.unshift({ sig, title: route.title, len: Math.round(route.length), mode: data.mode, data });
    while (list.length > MAX_RECENT) list.pop();
    while (list.length && !this.store.set(KEYS.recent, list)) list.pop();
    return list;
  }

  saveResume(route, s) {
    this.store.set(KEYS.resume, { sig: routeSignature(route), s: Math.round(s), ts: this.now() });
  }

  clearResume() {
    this.store.remove(KEYS.resume);
  }

  /** Збережена позиція для цього маршруту, якщо вона свіжа й не на самому початку чи кінці. */
  findResume(route) {
    const r = this.store.get(KEYS.resume);
    if (!r || !route || r.sig !== routeSignature(route)) return null;
    if (this.now() - r.ts >= RESUME_TTL_MS || r.s <= 30 || r.s >= route.length - 30) return null;
    return r;
  }
}
