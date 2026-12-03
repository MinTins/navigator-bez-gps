/** Мінімальний емітер подій: on / off / emit. Без залежностей від DOM, працює в Node і браузері. */
export class Emitter {
  #handlers = new Map();

  /** Підписка. Повертає функцію скасування. */
  on(type, fn) {
    if (!this.#handlers.has(type)) this.#handlers.set(type, new Set());
    this.#handlers.get(type).add(fn);
    return () => this.off(type, fn);
  }

  off(type, fn) {
    const set = this.#handlers.get(type);
    if (set) set.delete(fn);
  }

  emit(type, payload) {
    const set = this.#handlers.get(type);
    if (!set) return;
    for (const fn of Array.from(set)) fn(payload);
  }
}
