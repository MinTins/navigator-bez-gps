/** Спільний стан інтерфейсу, який читають і змінюють кілька екранів. */
export class UiState {
  constructor() {
    /** Карта стежить за позицією. */
    this.follow = true;
    /** Користувач натиснув «Я тут» і чекає на дотик по карті. */
    this.fixArmed = false;
    /** Поле введення, яке зараз заповнюється дотиком по карті. */
    this.pickInput = null;
    this.tab = 'nav';
    /** Компактний (повноекранний) режим. */
    this.compact = false;
    this.hudOpen = false;
    /** Висота нижньої панелі в компактному режимі, px. */
    this.overlay = 0;
    this.dirty = true;
  }

  /** Просить перемалювати карту й смугу в наступному кадрі. */
  invalidate() {
    this.dirty = true;
  }
}
