import { h, setMessage } from '../dom.js';
import { fmtLen, fmtTime, f1, MODE_LABELS } from '../../app/format.js';
import { routeKind } from '../../core/modes.js';
import { parseRouteInput } from '../../route/formats.js';
import { parseMapLink, parseCoordText } from '../../route/mapLinks.js';
import { buildExternalLinks, parseShareHash } from '../../route/externalLinks.js';
import { explainServiceError } from '../../services/GeocodingService.js';
import { PointField } from './PointField.js';

const MAX_VIA = 8;

const shortName = (p) => {
  const l = (p.label || '').trim();
  return !l || /^-?\d+[.,]\d/.test(l) ? p.lat.toFixed(4) + ', ' + p.lon.toFixed(4) : l.split(',')[0].trim();
};

/**
 * Вкладка «Маршрут»: поля точок, побудова маршруту, варіанти, посилання з карт, імпорт, недавні й приклади.
 */
export class RoutePanel {
  /**
   * @param {object} deps
   * @param {import('../../app/NavigationSession.js').NavigationSession} deps.session
   * @param {import('../../app/Settings.js').Settings} deps.settings
   * @param {import('../../services/RoutingService.js').RoutingService} deps.routing
   * @param {import('../../services/GeocodingService.js').GeocodingService} deps.geocoding
   * @param {import('../../services/PackHolder.js').PackHolder} deps.holder
   * @param {import('../../app/RouteLibrary.js').RouteLibrary} deps.library
   * @param {import('../UiState.js').UiState} deps.ui
   * @param {Record<string, object>} deps.demos
   * @param {{toast: (m:string) => void, onModeChange: (mode:string) => void}} deps.actions
   */
  constructor({
    session,
    settings,
    routing,
    geocoding,
    holder,
    library,
    ui,
    demos,
    actions,
    root = document,
  }) {
    Object.assign(this, { session, settings, routing, geocoding, holder, library, ui, demos, actions, root });
    const $ = (s) => root.querySelector(s);
    this.el = {
      pts: $('#pts'),
      buildBtn: $('#btnBuild'),
      buildMsg: $('#buildMsg'),
      alts: $('#alts'),
      routeInfo: $('#routeInfo'),
      ext: $('#ext'),
      recent: $('#recent'),
      recentH: $('#recentH'),
      demos: $('#demos'),
      linkIn: $('#linkIn'),
      linkMsg: $('#linkMsg'),
      importText: $('#importText'),
      importMsg: $('#importMsg'),
      packInfo: $('#packInfo'),
    };
    this.building = false;
    /** @type {PointField[]} */
    this.vias = [];
    this.from = this.#makeField('from', 'Звідки: адреса, координати');
    this.to = this.#makeField('to', 'Куди: адреса, координати');
    this.el.pts.append(this.from.el, this.to.el);

    $('#btnAddVia').onclick = () => {
      const f = this.addVia();
      if (f) f.focus();
    };
    $('#btnSwap').onclick = () => this.swap();
    this.el.buildBtn.onclick = () => this.build();
    $('#btnLink').onclick = async () => {
      const n = await this.applyLink(this.el.linkIn.value, null, this.el.linkMsg);
      if (n >= 2) this.build();
    };
    $('#btnImport').onclick = () => this.importText(this.el.importText.value);
    $('#fileIn').onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        this.el.importText.value = String(reader.result).slice(0, 400000);
        this.importText(this.el.importText.value);
      };
      reader.readAsText(file);
    };
    this.#buildDemoList();
    this.renderRecent();
    session.on('route', () => this.onRouteChanged());
  }

  /* ---------------- поля ---------------- */

  #makeField(role, placeholder) {
    return new PointField({
      role,
      placeholder,
      geocoding: this.geocoding,
      hooks: {
        onPick: (f) => this.setPick(f),
        onRemove: (f) => this.removeVia(f),
        onSubmit: () => this.build(),
        onLink: (text, f) => this.applyLink(text, f, this.el.buildMsg).then((n) => n >= 2 && this.build()),
        onChange: () => this.ui.invalidate(),
      },
    });
  }

  get fields() {
    return [this.from, ...this.vias, this.to];
  }

  /** Точки, які користувач ввів (для малювання на карті, коли відкрита ця вкладка). */
  draftPoints() {
    if (this.ui.tab !== 'route') return [];
    return this.fields
      .filter((f) => f.place)
      .map((f) => ({ lat: f.place.lat, lon: f.place.lon, role: f.role }));
  }

  addVia(place) {
    if (this.vias.length >= MAX_VIA) {
      this.actions.toast('Не більше 8 зупинок');
      return null;
    }
    const f = this.#makeField('via', 'Проміжна зупинка');
    this.vias.push(f);
    this.el.pts.insertBefore(f.el, this.to.el);
    if (place) f.fill(place);
    return f;
  }

  removeVia(field) {
    if (this.ui.pickInput === field) this.setPick(field);
    this.vias = this.vias.filter((f) => f !== field);
    field.el.remove();
    this.ui.invalidate();
  }

  clearVias() {
    for (const f of this.vias) f.el.remove();
    this.vias = [];
  }

  swap() {
    const snapshot = (f) => (f.place ? { ...f.place } : { q: f.text });
    const a = snapshot(this.from);
    const b = snapshot(this.to);
    this.from.fill(b);
    this.to.fill(a);
    this.vias.reverse();
    for (const f of this.vias) this.el.pts.insertBefore(f.el, this.to.el);
  }

  /** Вмикає/вимикає режим «вказати точку дотиком по карті» для поля. */
  setPick(field) {
    this.ui.pickInput = this.ui.pickInput === field ? null : field;
    for (const f of this.fields) f.setPicking(f === this.ui.pickInput);
    if (this.ui.pickInput) this.actions.toast('Торкніться мапи, щоб указати точку');
    this.ui.invalidate();
  }

  /** Дотик по карті в режимі вибору точки. @returns {boolean} чи дотик оброблено */
  handleMapTap(lat, lon) {
    const field = this.ui.pickInput;
    if (!field) return false;
    field.fill({ lat, lon });
    this.setPick(field);
    return true;
  }

  /* ---------------- маршрут ---------------- */

  async #resolve(field) {
    if (field.place) return { ...field.place };
    const v = field.text;
    const parsed = parseMapLink(v);
    if (parsed && parsed.short)
      throw new Error('Скорочене посилання не розпізнати. Вставте повну адресу або координати.');
    if (parsed && parsed.points.length === 1 && parsed.points[0].lat != null) {
      const p = parsed.points[0];
      return { lat: p.lat, lon: p.lon, label: p.label || v };
    }
    const found = await this.geocoding.geocode(v);
    if (!found) throw new Error(`Не знайдено місце «${v}». Уточніть адресу або вкажіть його на мапі.`);
    field.fill(found);
    return found;
  }

  async build() {
    if (this.building) return;
    const msg = this.el.buildMsg;
    const filled = this.fields.filter((f) => f.text);
    if (filled.length < 2 || !this.from.text || !this.to.text)
      return setMessage(msg, 'err', 'Вкажіть початок і кінець маршруту.');
    this.building = true;
    this.el.buildBtn.disabled = true;
    setMessage(msg, '', 'Шукаю місця й будую маршрут…');
    const points = [];
    const mode = this.settings.get('mode');
    try {
      for (const f of filled) points.push(await this.#resolve(f));
      const alts = await this.routing.route(points, mode);
      const title = shortName(points[0]) + ' → ' + shortName(points[points.length - 1]);
      this.session.setRoute({
        coords: alts[0].coords,
        steps: alts[0].steps,
        title,
        stepsMode: mode,
        meta: { wps: points.map((p) => ({ lat: p.lat, lon: p.lon, label: p.label })), alts, idx: 0 },
      });
      setMessage(
        msg,
        'ok',
        `Готово: ${fmtLen(alts[0].dist)}, ≈ ${fmtTime(alts[0].dur)}.` +
          (alts.length > 1 ? ' Нижче є інші варіанти.' : ''),
      );
    } catch (e) {
      setMessage(
        msg,
        'err',
        explainServiceError(e, { packTitle: this.holder.pack && this.holder.pack.title }),
      );
    } finally {
      this.building = false;
      this.el.buildBtn.disabled = false;
    }
  }

  /** Розпізнає посилання Google Maps / Waze / OSM і заповнює поля. @returns {Promise<number>} скільки точок розпізнано (2 — достатньо для маршруту) */
  async applyLink(text, target, msgEl) {
    const parsed = parseMapLink(text);
    if (!parsed) {
      setMessage(
        msgEl,
        'err',
        'Не вдалося розпізнати посилання. Підтримую Google Maps, Waze, OpenStreetMap, Apple Maps і координати.',
      );
      return 0;
    }
    if (parsed.short) {
      setMessage(
        msgEl,
        'err',
        'Це скорочене посилання. Браузер не може розкрити його сам. Відкрийте посилання, скопіюйте повну адресу з рядка браузера й вставте сюди. Або вставте координати «широта, довгота».',
      );
      return 0;
    }
    if (parsed.mode && parsed.mode !== this.settings.get('mode')) this.actions.onModeChange(parsed.mode);
    const pts = parsed.points;
    if (pts.length >= 2) {
      this.clearVias();
      this.from.fill(pts[0]);
      this.to.fill(pts[pts.length - 1]);
      pts.slice(1, -1).forEach((p) => this.addVia(p));
    } else (target || this.to).fill(pts[0]);
    setMessage(
      msgEl,
      'ok',
      'Посилання розпізнано' +
        (parsed.mode ? ' (' + MODE_LABELS[parsed.mode] + ')' : '') +
        '.' +
        (parsed.approx ? ' Це лише центр карти, а не точка: перевірте положення.' : '') +
        (pts.length < 2 && !this.from.text ? ' Вкажіть ще початок маршруту.' : ''),
    );
    return pts.length >= 2 || (pts.length === 1 && this.from.text && this.to.text) ? 2 : pts.length;
  }

  importText(text) {
    const msg = this.el.importMsg;
    try {
      const res = parseRouteInput(text);
      this.session.setRoute({
        coords: res.coords,
        steps: res.steps,
        title: res.steps ? 'Імпортований маршрут (OSRM)' : 'Імпортований маршрут',
        stepsMode: res.steps ? this.settings.get('mode') : 'car',
      });
      setMessage(msg, 'ok', 'Маршрут завантажено: ' + fmtLen(this.session.route.length));
    } catch (e) {
      setMessage(msg, 'err', e.message);
    }
  }

  /** Відкриває маршрут із хеша сторінки (#r=lat,lon;lat,lon&m=walk), якщо він є. @returns {boolean} */
  openFromHash(hash) {
    const parsed = parseShareHash(hash, parseCoordText);
    if (!parsed) return false;
    if (parsed.mode && parsed.mode !== this.settings.get('mode')) this.actions.onModeChange(parsed.mode);
    this.from.fill(parsed.pts[0]);
    this.to.fill(parsed.pts[parsed.pts.length - 1]);
    parsed.pts.slice(1, -1).forEach((p) => this.addVia(p));
    this.build();
    return true;
  }

  /* ---------------- збережені, демо, недавні ---------------- */

  loadDemo(key) {
    const d = this.demos[key];
    this.settings.set('mode', d.mode);
    this.actions.onModeChange(d.mode);
    this.session.setRoute({
      coords: d.coords,
      steps: d.steps,
      title: d.title,
      stepsMode: d.mode,
      demoKey: key,
    });
  }

  loadSaved(d, mode) {
    const m = mode || d.mode || this.settings.get('mode');
    this.settings.set('mode', m);
    this.actions.onModeChange(m);
    this.session.setRoute({
      coords: d.coords,
      steps: d.steps,
      title: d.title,
      stepsMode: d.stepsMode,
      demoKey: d.demo,
      meta: d.wps && d.wps.length >= 2 ? { wps: d.wps } : undefined,
    });
  }

  #buildDemoList() {
    this.el.demos.replaceChildren(
      ...Object.entries(this.demos).map(([key, d]) =>
        h(
          'button',
          {
            type: 'button',
            'data-k': key,
            onclick: () => {
              this.loadDemo(key);
              this.actions.toast('Маршрут завантажено');
            },
          },
          h('span', { text: d.title }),
          h('small', { text: `${fmtLen(d.dist)}, ≈ ${fmtTime(d.dur)}` }),
        ),
      ),
    );
  }

  renderRecent() {
    const list = this.library.recents();
    this.el.recentH.hidden = !list.length;
    this.el.recent.replaceChildren(
      ...list.map((e) =>
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              this.loadSaved(e.data, e.mode);
              this.actions.toast('Маршрут завантажено');
            },
          },
          h('span', { text: e.title }),
          h('small', { text: `${MODE_LABELS[e.mode] || ''}, ${fmtLen(e.len)}` }),
        ),
      ),
    );
  }

  /** Оновлює все, що залежить від поточного маршруту. */
  onRouteChanged() {
    const { session } = this;
    for (const b of this.el.demos.querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(b.dataset.k === session.demoKey));
    this.#renderInfo();
    this.#renderAlternatives();
    this.#renderExternal();
    this.renderRecent();
    this.#syncFieldsFromMeta();
  }

  #syncFieldsFromMeta() {
    const { session } = this;
    const w = session.meta && session.meta.wps;
    if (session.demoKey || !w || w.length < 2) return;
    this.clearVias();
    this.from.fill(w[0]);
    this.to.fill(w[w.length - 1]);
    w.slice(1, -1).forEach((p) => this.addVia(p));
  }

  /** Спосіб пересування змінено: нагадати перебудувати маршрут. */
  onModeChanged() {
    const { session } = this;
    if (!session.route) return;
    this.#renderInfo();
    this.#renderExternal();
    if (!session.demoKey && session.meta && session.meta.wps && session.meta.wps.length >= 2) {
      setMessage(
        this.el.buildMsg,
        '',
        'Спосіб пересування змінено. Натисніть «Побудувати маршрут», щоб перерахувати для нього.',
      );
    }
  }

  #renderInfo() {
    const r = this.session.route;
    if (!r) {
      this.el.routeInfo.textContent = '';
      return;
    }
    const vAvg = r.length / r.timeAt(r.length);
    const mode = this.settings.get('mode');
    this.el.routeInfo.textContent =
      `${r.title}: довжина ${fmtLen(r.length)}, поворотів ${r.turns.length - 1}, середня швидкість за профілем ${f1(vAvg * 3.6)} км/год.` +
      (r.steps && r.stepsMode !== routeKind(mode)
        ? ' Профіль швидкості для цього режиму типовий, а не з мапи.'
        : '');
  }

  #renderAlternatives() {
    const { session, el } = this;
    const alts = session.meta && session.meta.alts;
    el.alts.replaceChildren();
    if (!alts || alts.length < 2) {
      el.alts.hidden = true;
      return;
    }
    el.alts.hidden = false;
    const minD = Math.min(...alts.map((a) => a.dist));
    const minT = Math.min(...alts.map((a) => a.dur));
    alts.forEach((a, i) => {
      const tags = [];
      if (a.dist === minD) tags.push('найкоротший');
      if (a.dur === minT) tags.push('найшвидший');
      const title = h(
        'span',
        { text: `Варіант ${i + 1}` },
        ...tags.map((t) => h('span', { class: 'tag', text: t })),
      );
      el.alts.append(
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': String(i === session.meta.idx),
            onclick: () => {
              const alt = session.meta.alts[i];
              session.setRoute({
                coords: alt.coords,
                steps: alt.steps,
                title: session.route.title,
                stepsMode: this.settings.get('mode'),
                meta: { ...session.meta, idx: i },
              });
            },
          },
          title,
          h('small', { text: `${fmtLen(a.dist)}, ≈ ${fmtTime(a.dur)}` }),
        ),
      );
    });
  }

  #renderExternal() {
    const { session, el } = this;
    el.ext.replaceChildren();
    if (!session.route) return;
    const mode = this.settings.get('mode');
    const links = buildExternalLinks(session.route, session.meta, mode, location.href);
    const a = (href, text) => h('a', { href, target: '_blank', rel: 'noopener', text });
    el.ext.append(
      a(links.google, 'Google Maps'),
      a(links.waze, 'Waze'),
      a(links.osm, 'OSM'),
      h('button', {
        type: 'button',
        text: 'Копіювати посилання на цей маршрут',
        onclick: async () => {
          const share = buildExternalLinks(
            session.route,
            session.meta,
            this.settings.get('mode'),
            location.href,
          ).share;
          try {
            await navigator.clipboard.writeText(share);
            this.actions.toast('Посилання скопійовано. Відкрийте його на телефоні.');
          } catch {
            window.prompt('Скопіюйте посилання', share);
          }
        },
      }),
    );
  }

  /** Повідомлення про вбудовану карту, коли її завантажено. */
  showPackInfo() {
    const pack = this.holder.pack;
    if (!pack) return;
    this.el.packInfo.hidden = false;
    this.el.packInfo.textContent = `Вбудована карта «${pack.title}» працює без інтернету: карта, маршрути (пішки, велосипед, авто) і пошук. Детально (будівлі, пішохідні доріжки, адреси, заклади) — центр Києва, далі по місту й області — дороги від магістралей до житлових вулиць, населені пункти, річки й ліси.`;
  }
}
