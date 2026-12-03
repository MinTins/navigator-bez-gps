import { h } from '../dom.js';
import { escapeHtml } from '../../app/format.js';
import { describeError } from '../../services/http.js';
import { parseCoordText } from '../../route/mapLinks.js';

const PIN_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>';

const DOT = { from: 'A', to: 'B', via: '•' };

/**
 * Поле точки маршруту: текст, підказки під час набору, кнопка «вказати на мапі».
 * Поле «знає» координати, лише поки текст збігається з обраним місцем; після редагування вони скидаються.
 */
export class PointField {
  /**
   * @param {object} deps
   * @param {'from'|'to'|'via'} deps.role
   * @param {string} deps.placeholder
   * @param {import('../../services/GeocodingService.js').GeocodingService} deps.geocoding
   * @param {{onPick: (f: PointField) => void, onRemove: (f: PointField) => void, onSubmit: () => void,
   *          onLink: (text: string, f: PointField) => void, onChange: () => void}} deps.hooks
   */
  constructor({ role, placeholder, geocoding, hooks }) {
    this.role = role;
    this.geocoding = geocoding;
    this.hooks = hooks;
    /** @type {{lat:number, lon:number, label:string}|null} */
    this.chosen = null;
    this.timer = 0;
    this.abort = null;

    this.input = h('input', {
      type: 'text',
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      placeholder,
      'aria-label': placeholder,
    });
    this.clearBtn = h('button', {
      type: 'button',
      class: 'x',
      'aria-label': role === 'via' ? 'Прибрати зупинку' : 'Очистити',
      text: '×',
      hidden: true,
    });
    this.list = h('ul', { class: 'sug', hidden: true });
    this.pickBtn = h('button', {
      type: 'button',
      class: 'pk',
      'aria-pressed': 'false',
      'aria-label': 'Вказати на мапі',
      title: 'Вказати на мапі',
      html: PIN_SVG,
    });
    this.el = h(
      'div',
      { class: 'pt', 'data-role': role },
      h('span', { class: 'dot', text: DOT[role] }),
      h('div', { class: 'inp' }, this.input, this.clearBtn, this.list),
      this.pickBtn,
    );

    this.input.addEventListener('input', () => this.#onInput());
    this.input.addEventListener('blur', () => setTimeout(() => this.#hide(), 180));
    this.input.addEventListener('keydown', (e) => this.#onKey(e));
    this.clearBtn.onclick = () => {
      if (role === 'via') return hooks.onRemove(this);
      this.clear();
      this.input.focus();
    };
    this.pickBtn.onclick = () => hooks.onPick(this);
    this.#syncClear();
  }

  get text() {
    return this.input.value.trim();
  }

  /** Обране місце, якщо текст не змінювався після вибору. */
  get place() {
    return this.chosen && this.chosen.label === this.text ? this.chosen : null;
  }

  /** Заповнює поле місцем ({lat, lon, label?}) або просто текстом ({q}). */
  fill(p) {
    if (p.lat != null) {
      const label = p.label || `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
      this.input.value = label;
      this.chosen = { lat: p.lat, lon: p.lon, label };
    } else {
      this.input.value = p.q || '';
      this.chosen = null;
    }
    this.#syncClear();
    this.hooks.onChange();
  }

  clear() {
    this.input.value = '';
    this.chosen = null;
    this.#hide();
    this.#syncClear();
    this.hooks.onChange();
  }

  setPicking(on) {
    this.pickBtn.setAttribute('aria-pressed', String(on));
  }

  focus() {
    this.input.focus();
  }

  #syncClear() {
    this.clearBtn.hidden = this.role === 'via' ? false : !this.input.value;
  }

  #hide() {
    this.list.hidden = true;
    this.list.replaceChildren();
  }

  #render(places) {
    this.list.replaceChildren(
      ...places.map((p) => {
        const b = h('button', { type: 'button', text: p.label });
        if (p.sub) b.append(h('small', { text: p.sub }));
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => {
          this.fill(p);
          this.#hide();
        };
        return h('li', {}, b);
      }),
    );
    this.list.hidden = !places.length;
  }

  #onInput() {
    this.#syncClear();
    clearTimeout(this.timer);
    if (this.chosen && this.chosen.label !== this.text) this.chosen = null;
    this.hooks.onChange();
    const v = this.text;
    if (/^(https?:\/\/|geo:)/i.test(v)) {
      this.hooks.onLink(v, this);
      this.#hide();
      return;
    }
    if (v.length < 3 || parseCoordText(v)) return this.#hide();
    this.timer = setTimeout(() => this.#suggest(v), 350);
  }

  async #suggest(query) {
    if (this.abort) this.abort.abort();
    this.abort = new AbortController();
    try {
      const places = await this.geocoding.suggest(query, {
        signal: this.abort.signal,
        onUpdate: (local) => this.text === query && this.#render(local),
      });
      if (this.text === query) this.#render(places);
    } catch (e) {
      if (e.name === 'AbortError' || (this.list.children.length && !this.list.hidden)) return;
      this.list.innerHTML = `<li><span class="sug-note">Підказки недоступні (${escapeHtml(describeError(e))}). Натисніть «Побудувати маршрут»: адресу знайдемо запасним сервісом.</span></li>`;
      this.list.hidden = false;
    }
  }

  #onKey(e) {
    if (e.key === 'Escape') this.#hide();
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = this.list.querySelector('button');
    if (!this.list.hidden && first) first.click();
    else {
      this.input.blur();
      this.hooks.onSubmit();
    }
  }
}
