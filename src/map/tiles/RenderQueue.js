/**
 * Черга важких задач малювання: виконує їх у межах часового бюджету за кадр,
 * щоб не гальмувати інтерфейс, поки малюються векторні тайли.
 */
export class RenderQueue {
  /** @param {{budgetMs?: number, now?: () => number, schedule?: (fn: () => void) => void}} [opts] */
  constructor({ budgetMs = 12, now = () => performance.now(), schedule = (fn) => setTimeout(fn, 0) } = {}) {
    this.budgetMs = budgetMs;
    this.now = now;
    this.schedule = schedule;
    this.tasks = [];
    this.busy = false;
  }

  push(task) {
    this.tasks.push(task);
    if (!this.busy) {
      this.busy = true;
      this.schedule(() => this.#pump());
    }
  }

  clear() {
    this.tasks.length = 0;
  }

  #pump() {
    const t0 = this.now();
    while (this.tasks.length && this.now() - t0 < this.budgetMs) {
      try {
        this.tasks.shift()();
      } catch {
        /* пропускаємо поламаний тайл */
      }
    }
    if (this.tasks.length) this.schedule(() => this.#pump());
    else this.busy = false;
  }
}
