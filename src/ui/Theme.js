import { Emitter } from '../core/Emitter.js';

/**
 * Кольори теми, прочитані з CSS-змінних, для малювання на canvas. Відстежує перемикання теми
 * (атрибут data-theme і системну темну тему) та повідомляє підписників подією 'change'.
 */
export class Theme extends Emitter {
  constructor(root = document.documentElement) {
    super();
    this.root = root;
    this.colors = {};
    this.dark = false;
    this.read();
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this.read());
    new MutationObserver(() => this.read()).observe(root, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  read() {
    const cs = getComputedStyle(this.root);
    const g = (name) => cs.getPropertyValue(name).trim();
    const explicit = this.root.dataset.theme;
    this.dark =
      explicit === 'dark' || (explicit !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    this.colors = {
      bg: g('--mapbg'),
      grid: g('--mapgrid'),
      route: g('--route'),
      done: g('--done'),
      est: g('--est'),
      truth: g('--truth'),
      base: g('--base'),
      ink: g('--ink'),
      ink2: g('--ink2'),
      panel: g('--panel'),
      panel2: g('--panel2'),
      line: g('--line'),
      casing: g('--casing'),
      onRoute: g('--on-route'),
    };
    this.emit('change');
  }
}
