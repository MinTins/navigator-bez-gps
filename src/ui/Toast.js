/** Короткі повідомлення внизу карти. */
export class Toast {
  constructor(element, durationMs = 2600) {
    this.el = element;
    this.durationMs = durationMs;
    this.timer = 0;
  }

  show(message) {
    this.el.textContent = message;
    this.el.classList.add('show');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.el.classList.remove('show'), this.durationMs);
  }
}
