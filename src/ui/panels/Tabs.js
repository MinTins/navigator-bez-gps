/** Вкладки нижньої панелі: «Рух», «Маршрут», «Датчики», «Параметри». */
export class Tabs {
  /** @param {{ui: import('../UiState.js').UiState, onChange: (name: string) => void, root?: Document}} deps */
  constructor({ ui, onChange, root = document }) {
    this.ui = ui;
    this.onChange = onChange;
    this.buttons = Array.from(root.querySelectorAll('.tabs button'));
    this.panes = Array.from(root.querySelectorAll('.pane'));
    for (const b of this.buttons) b.onclick = () => this.show(b.dataset.tab);
  }

  show(name) {
    this.ui.tab = name;
    for (const b of this.buttons) b.setAttribute('aria-selected', String(b.dataset.tab === name));
    for (const p of this.panes) {
      const on = p.id === 'pane-' + name;
      p.classList.toggle('active', on);
      p.hidden = !on;
    }
    this.ui.invalidate();
    this.onChange(name);
  }
}
