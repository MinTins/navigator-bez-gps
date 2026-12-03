import { h } from '../dom.js';

/** Вкладка «Параметри»: форма будується за схемою, значення читаються й записуються через Settings. */
export class SettingsPanel {
  /**
   * @param {{settings: import('../../app/Settings.js').Settings, schema: object[], container: HTMLElement}} deps
   */
  constructor({ settings, schema, container }) {
    this.settings = settings;
    this.schema = schema;
    this.container = container;
    this.controls = new Map();
    this.build();
    // зміна з іншого місця (наприклад, кнопка «Курс угору») відображається у формі
    settings.on('change', () => this.sync());
  }

  build() {
    this.container.replaceChildren();
    for (const item of this.schema) {
      if (item.h) {
        this.container.append(h('h3', { class: 'set-h', text: item.h }));
        continue;
      }
      const id = 'set_' + item.k;
      const value = h('b', { id: id + '_v' });
      let input;
      let row;
      if (item.t === 'range') {
        input = h('input', { id, type: 'range', min: item.min, max: item.max, step: item.step });
        row = h(
          'div',
          { class: 'setrow' },
          h('div', { class: 'top' }, h('label', { for: id, text: item.label }), value),
          input,
        );
      } else if (item.t === 'switch') {
        input = h('input', { id, type: 'checkbox', role: 'switch' });
        row = h(
          'div',
          { class: 'switch-wrap' },
          h('label', { class: 'switch' }, h('span', { text: item.label }), input),
        );
      } else {
        input = h(
          'select',
          { id },
          item.options.map((o) => h('option', { value: o, text: item.fmt ? item.fmt(o) : String(o) })),
        );
        row = h(
          'div',
          { class: 'setrow' },
          h('div', { class: 'top' }, h('label', { for: id, text: item.label })),
          input,
        );
      }
      if (item.help) row.append(h('small', { class: 'help', text: item.help }));
      this.container.append(row);
      this.controls.set(item.k, { item, input, value });
      input.addEventListener('input', () => {
        const v = item.t === 'switch' ? input.checked : item.str ? input.value : parseFloat(input.value);
        this.settings.set(item.k, v);
      });
    }
    this.sync();
  }

  /** Показує поточні значення налаштувань у елементах форми. */
  sync() {
    for (const { item, input, value } of this.controls.values()) {
      const v = this.settings.get(item.k);
      if (item.t === 'switch') input.checked = !!v;
      else input.value = v;
      if (item.t === 'range') value.textContent = item.fmt(v);
    }
  }
}
