/** Кількість збережених секундних відміток історії */
export const HISTORY_LENGTH = 16;

/**
 * Кільцевий буфер історії: положення кожної частинки, інтегрований курс гіроскопа й курс компаса
 * на останні HISTORY_LENGTH секунд. Потрібен, щоб порівнювати «виміряну зміну курсу за вікно»
 * із зміною курсу маршруту на тій самій ділянці шляху.
 */
export class TrackHistory {
  /** @param {number} particleCount */
  constructor(particleCount) {
    this.slot = 0;
    this.particles = new Float64Array(particleCount * HISTORY_LENGTH);
    this.psi = new Float64Array(HISTORY_LENGTH);
    this.compass = new Float64Array(HISTORY_LENGTH);
  }

  /** Індекс слота, записаного `back` відміток тому */
  slotBack(back) {
    return (this.slot - back + HISTORY_LENGTH * 4) % HISTORY_LENGTH;
  }

  /** Перейти до наступного слота (викликається раз на секунду) */
  advance() {
    this.slot = (this.slot + 1) % HISTORY_LENGTH;
  }
}
