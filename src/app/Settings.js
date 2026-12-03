import { Emitter } from '../core/Emitter.js';

const STORAGE_KEY = 'navigator-bez-gps.settings.v1';

/** Значення за замовчуванням: їх типи також задають, які збережені значення вважаємо коректними. */
export const SETTING_DEFAULTS = Object.freeze({
  mode: 'walk',
  source: 'sim',
  tileSource: 'topo',
  tileAuto: true,
  stepLen: 0.7,
  stepThr: 0.9,
  motionThr: 0.07,
  speedMul: 1,
  nParticles: 400,
  turnCorr: true,
  turnAccel: false,
  alwaysMoving: false,
  compass: true,
  compassArrow: true,
  invertYaw: false,
  particles: true,
  tiles: true,
  headingUp: false,
  simSpeed: 10,
  simFactor: 0.88,
  simNoise: 1,
  simStress: 0,
});

/**
 * Налаштування застосунку з автозбереженням. Події: 'change' → { key, value }.
 * Невідомі ключі й значення неправильного типу зі сховища відкидаються.
 */
export class Settings extends Emitter {
  /**
   * @param {import('./storage.js').KeyValueStore} store
   * @param {Partial<typeof SETTING_DEFAULTS>} [overrides] значення за замовчуванням для цього пристрою
   */
  constructor(store, overrides = {}) {
    super();
    this.store = store;
    this.defaults = { ...SETTING_DEFAULTS, ...overrides };
    this.values = { ...this.defaults };
    const saved = store.get(STORAGE_KEY);
    if (saved && typeof saved === 'object') {
      for (const key of Object.keys(this.defaults)) {
        if (typeof saved[key] === typeof this.defaults[key]) this.values[key] = saved[key];
      }
    }
  }

  get(key) {
    return this.values[key];
  }

  /** Змінює значення, зберігає й повідомляє підписників (якщо значення справді змінилося). */
  set(key, value) {
    if (!(key in this.defaults)) throw new Error(`Невідоме налаштування: ${key}`);
    if (this.values[key] === value) return;
    this.values[key] = value;
    this.store.set(STORAGE_KEY, this.values);
    this.emit('change', { key, value });
  }

  /** Копія всіх значень (для журналу й діагностики). */
  snapshot() {
    return { ...this.values };
  }
}
