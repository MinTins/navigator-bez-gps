/**
 * Безпечне сховище «ключ → JSON». У браузері це localStorage; у тестах і там, де сховище
 * недоступне (приватний режим, iframe), працює в пам'яті. Жодна операція не кидає виняток.
 */
export class KeyValueStore {
  /** @param {Storage|null} [backend] */
  constructor(backend) {
    this.backend = backend === undefined ? KeyValueStore.#browserStorage() : backend;
    this.memory = new Map();
  }

  static #browserStorage() {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch {
      return null;
    }
  }

  get(key) {
    try {
      if (this.backend) return JSON.parse(this.backend.getItem(key) || 'null');
    } catch {
      /* пошкоджений запис або заборонений доступ */
    }
    return this.memory.has(key) ? this.memory.get(key) : null;
  }

  /** @returns {boolean} чи вдалося зберегти */
  set(key, value) {
    try {
      if (this.backend) {
        this.backend.setItem(key, JSON.stringify(value));
        return true;
      }
    } catch {
      /* переповнене сховище */
    }
    this.memory.set(key, value);
    return !this.backend;
  }

  remove(key) {
    this.memory.delete(key);
    try {
      if (this.backend) this.backend.removeItem(key);
    } catch {
      /* ігноруємо */
    }
  }
}
