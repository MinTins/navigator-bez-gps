/** Облік «здоров'я» зовнішніх сервісів: працівник, зламаний чи ще не пробували. */
export class ProviderHealth {
  #state = new Map();

  markOk(id) {
    this.#state.set(id, 'ok');
  }

  markBad(id) {
    this.#state.set(id, 'bad');
  }

  /** 0 — перевірений і робочий, 1 — невідомий, 2 — зламаний. */
  rank(id) {
    const s = this.#state.get(id);
    return s === 'ok' ? 0 : s === 'bad' ? 2 : 1;
  }

  reset() {
    this.#state.clear();
  }

  /** Стабільне сортування за здоров'ям (за рівних умов зберігається порядок списку). */
  order(list, rankOf = (p) => this.rank(p.id)) {
    return list
      .map((item, i) => [item, i])
      .sort((a, b) => rankOf(a[0]) - rankOf(b[0]) || a[1] - b[1])
      .map(([item]) => item);
  }
}
