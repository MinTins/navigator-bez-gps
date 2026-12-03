import demos from '../data/demoRoutes.json';
import { Settings } from './Settings.js';
import { KeyValueStore } from './storage.js';
import { RouteLibrary } from './RouteLibrary.js';
import { NavigationSession } from './NavigationSession.js';
import { HttpClient } from '../services/http.js';
import { PackHolder } from '../services/PackHolder.js';
import { ProviderHealth } from '../services/ProviderHealth.js';
import { RoutingService } from '../services/RoutingService.js';
import { GeocodingService } from '../services/GeocodingService.js';
import { SensorAccess, isMobile } from '../sensors/SensorAccess.js';
import { Viewport } from '../map/Viewport.js';
import { TileLayer } from '../map/tiles/TileLayer.js';
import { tileOrder } from '../map/tiles/TileSources.js';
import { VectorTileRenderer } from '../map/render/VectorTileRenderer.js';
import { UiState } from '../ui/UiState.js';
import { Theme } from '../ui/Theme.js';
import { Toast } from '../ui/Toast.js';
import { MapView } from '../ui/MapView.js';
import { GestureController } from '../ui/GestureController.js';
import { StripView } from '../ui/StripView.js';
import { TurnCard } from '../ui/TurnCard.js';
import { MapControls } from '../ui/MapControls.js';
import { buildSettingsSchema } from '../ui/settingsSchema.js';
import { Tabs } from '../ui/panels/Tabs.js';
import { NavPanel } from '../ui/panels/NavPanel.js';
import { RoutePanel } from '../ui/panels/RoutePanel.js';
import { DiagPanel } from '../ui/panels/DiagPanel.js';
import { SettingsPanel } from '../ui/panels/SettingsPanel.js';

const PACK_URL = 'data/kyiv-oblast.drp.gz';

/**
 * Корінь застосунку: створює сервіси, сесію й екрани, з'єднує їх і запускає цикл кадрів.
 * Вся логіка живе в окремих класах; тут лише композиція.
 */
export class App {
  /** @param {{root?: Document, packUrl?: string|null, store?: KeyValueStore}} [options] */
  constructor({ root = document, packUrl = PACK_URL, store = new KeyValueStore() } = {}) {
    const $ = (s) => root.querySelector(s);
    this.root = root;

    // --- дані та сервіси ---
    this.settings = new Settings(store, { source: isMobile() ? 'sensors' : 'sim' });
    this.library = new RouteLibrary(store);
    this.access = new SensorAccess();
    this.holder = new PackHolder();
    this.http = new HttpClient();
    const health = new ProviderHealth();
    this.viewport = new Viewport();
    this.routing = new RoutingService({ http: this.http, holder: this.holder, health });
    this.geocoding = new GeocodingService({
      http: this.http,
      holder: this.holder,
      health,
      center: () => ({ lat: this.viewport.lat, lon: this.viewport.lon }),
    });
    this.session = new NavigationSession(this.settings, { library: this.library, access: this.access });

    // --- інтерфейс ---
    this.ui = new UiState();
    this.theme = new Theme();
    this.toast = new Toast($('#toast'));
    const say = (m) => this.toast.show(m);
    if (packUrl) this.holder.load(packUrl);
    this.tiles = new TileLayer({
      settings: this.settings,
      holder: this.holder,
      http: this.http,
      renderer: new VectorTileRenderer(),
      store,
      onDirty: () => this.ui.invalidate(),
      notify: say,
    });
    this.routePanel = new RoutePanel({
      session: this.session,
      settings: this.settings,
      routing: this.routing,
      geocoding: this.geocoding,
      holder: this.holder,
      library: this.library,
      ui: this.ui,
      demos,
      actions: { toast: say, onModeChange: (mode) => this.#setMode(mode) },
      root,
    });
    this.map = new MapView({
      canvas: $('#map'),
      viewport: this.viewport,
      tiles: this.tiles,
      theme: this.theme,
      session: this.session,
      settings: this.settings,
      draftPoints: () => this.routePanel.draftPoints(),
    });
    this.strip = new StripView({
      canvas: $('#strip'),
      theme: this.theme,
      session: this.session,
      ui: this.ui,
      dpr: () => this.viewport.dpr,
      onPick: (s) => this.#relocate(s),
    });
    this.turnCard = new TurnCard({ session: this.session, root });
    this.controls = new MapControls({
      viewport: this.viewport,
      ui: this.ui,
      settings: this.settings,
      session: this.session,
      toast: say,
      onResize: () => this.resize(),
      onToggleRun: () => this.nav.toggleRun(),
      root,
    });
    this.nav = new NavPanel({
      session: this.session,
      settings: this.settings,
      ui: this.ui,
      access: this.access,
      controls: this.controls,
      actions: {
        toast: say,
        showTab: (name) => this.tabs.show(name),
        runSensorTest: () => this.diag.runSensorTest(true),
        fitRoute: () => this.fitRoute(),
        onModeChanged: () => this.routePanel.onModeChanged(),
      },
      root,
    });
    this.diag = new DiagPanel({
      session: this.session,
      settings: this.settings,
      access: this.access,
      theme: this.theme,
      dpr: () => this.viewport.dpr,
      root,
    });
    this.settingsPanel = new SettingsPanel({
      settings: this.settings,
      schema: buildSettingsSchema(tileOrder(this.holder.enabled)),
      container: $('#setBox'),
    });
    this.tabs = new Tabs({
      ui: this.ui,
      root,
      onChange: (name) => {
        if (name !== 'route' && this.ui.pickInput) this.routePanel.setPick(this.ui.pickInput);
        if (name === 'diag') this.diag.runSensorTest(false);
      },
    });
    this.gestures = new GestureController({
      canvas: $('#map'),
      viewport: this.viewport,
      ui: this.ui,
      handlers: {
        onTap: (x, y) => this.#onMapTap(x, y),
        onUnfollow: () => this.controls.unfollow(),
        onManualRotate: () => this.controls.manualRotate(true),
        onViewChange: () => {
          this.controls.sync();
          this.ui.invalidate();
        },
      },
    });
    this.mapNote = $('#mapNote');
    this.attribution = $('#attrib');
    this.#wire();
  }

  #wire() {
    const { session, settings, ui } = this;
    session.on('route', () => {
      this.turnCard.invalidate();
      this.nav.setFixArmed(false);
      this.fitRoute();
      this.nav.checkResume();
    });
    session.on('reset', () => this.turnCard.invalidate());
    session.on('notice', (m) => this.toast.show(m));
    session.on('update', () => {
      this.nav.update();
      this.turnCard.update();
      ui.invalidate();
    });
    settings.on('change', ({ key, value }) => {
      if (key === 'headingUp') {
        if (!value) this.viewport.rot = 0;
        this.controls.sync();
      }
      if (key === 'tileSource') this.tiles.select(value);
      ui.invalidate();
    });
    this.theme.on('change', () => ui.invalidate());
    this.holder.ready.then((pack) => {
      if (!pack) return;
      this.tiles.reset();
      this.routePanel.showPackInfo();
      setTimeout(() => pack.warm(), 200);
    });
    new ResizeObserver(() => this.resize()).observe(this.map.canvas);
    new ResizeObserver(() => this.resize()).observe(this.strip.canvas);
    this.mapNote.onclick = () => {
      const note = this.tiles.note(this.viewport);
      if (note && note.kind === 'outside')
        this.toast.show('Тут немає даних вбудованої карти: поверніться до її меж');
      else this.tiles.reset();
    };
  }

  #setMode(mode) {
    this.settings.set('mode', mode);
    this.nav.sync();
  }

  #relocate(s) {
    this.session.relocate(s);
    this.nav.setFixArmed(false);
  }

  #onMapTap(px, py) {
    const [lat, lon] = this.viewport.fromScreen(px, py);
    if (this.routePanel.handleMapTap(lat, lon)) return;
    if (this.ui.fixArmed && this.session.route) {
      const p = this.session.route.project(lat, lon);
      if (p.dist > 160) return this.toast.show('Торкніться ближче до лінії маршруту');
      this.#relocate(p.s);
    }
  }

  resize() {
    this.map.resize();
    this.strip.resize();
    this.ui.invalidate();
  }

  /** Підганяє карту під весь маршрут (під карткою маневру, плашкою статусу й нижньою панеллю). */
  fitRoute() {
    const route = this.session.route;
    if (!route) return;
    this.viewport.fitPoints(route.pts, {
      top: 128,
      bottom: 34 + (this.ui.compact ? this.ui.overlay : 0),
      side: 35,
    });
    this.ui.follow = false;
    this.controls.sync();
    this.ui.invalidate();
  }

  /** Початковий маршрут: збережений у попередньому сеансі, інакше демо. */
  #openInitialRoute() {
    const saved = this.library.loadCurrent();
    if (saved) {
      try {
        this.routePanel.loadSaved(saved, saved.mode);
        return;
      } catch {
        /* пошкоджений запис: беремо демо */
      }
    }
    const first = this.settings.get('mode') === 'walk' ? 'foot_b' : 'car_a';
    this.routePanel.loadDemo(demos[first] ? first : Object.keys(demos)[0]);
  }

  /** Запускає застосунок. */
  start() {
    this.theme.read();
    this.nav.sync();
    this.controls.sync();
    this.resize();
    this.#openInitialRoute();
    if (this.tiles.src !== this.settings.get('tileSource')) this.tiles.probePreferred();
    this.tabs.show('nav');
    this.nav.setChip('', 'Зупинено');
    this.#last = performance.now();
    requestAnimationFrame((t) => this.#frame(t));
    this.routePanel.openFromHash(location.hash) && this.tabs.show('route');
    return this;
  }

  /* ---------------- цикл кадрів ---------------- */

  #last = 0;
  #uiAcc = 0;
  #diagAcc = 0;
  #lastRender = 0;

  #frame(now) {
    requestAnimationFrame((t) => this.#frame(t));
    try {
      this.#tick(now);
    } catch (e) {
      if (!this.#warned) {
        this.#warned = true;
        console.error('Помилка кадру', e);
      }
    }
  }
  #warned = false;

  #tick(now) {
    const { session, ui, settings } = this;
    const dt = Math.min(0.1, (now - this.#last) / 1000);
    this.#last = now;
    session.tick(dt);

    if (session.running) {
      this.#uiAcc += dt;
      if (this.#uiAcc > 0.2) {
        this.#uiAcc = 0;
        this.nav.update();
        this.turnCard.update();
      }
    }
    if (ui.tab === 'diag' && session.dr && (session.running || ui.dirty)) {
      this.#diagAcc += dt;
      if (this.#diagAcc > 0.1 || !session.running) {
        this.#diagAcc = 0;
        this.diag.update();
      }
    }
    // менше кадрів = менше батареї, а на швидкості плавність важливіша
    const v = session.vShow;
    const interval = session.simulated ? 33 : v > 8 ? 50 : v > 2.5 ? 70 : 100;
    if ((session.running || ui.dirty) && (ui.dirty || now - this.#lastRender > interval)) {
      this.#lastRender = now;
      this.#followMarker(dt);
      this.#updateMapNote();
      this.map.render();
      this.strip.render();
      ui.dirty = false;
    }
    void settings;
  }

  /** Центрує карту на позиції, а в режимі «курс угору» плавно повертає її за напрямком руху. */
  #followMarker(dt) {
    const { session, ui, settings, viewport: vp } = this;
    if (!(ui.follow && session.route && session.started)) return;
    if (settings.get('headingUp')) {
      const target = session.route.bearingAt(Math.min(session.route.length, session.sDisp + 15));
      const d = ((target - vp.rot + 540) % 360) - 180;
      vp.rot = (vp.rot + d * Math.min(1, dt * 3) + 360) % 360;
    }
    const ll = session.route.latLonAt(session.sDisp);
    vp.centerOn(ll[0], ll[1], ui.compact ? ui.overlay : 0); // позначку піднімаємо над нижньою панеллю
    if (settings.get('headingUp')) this.controls.sync();
  }

  #updateMapNote() {
    const note = this.tiles.note(this.viewport);
    const show = note && (note.kind === 'outside' || !this.session.running);
    if (show) {
      this.mapNote.textContent =
        note.kind === 'outside'
          ? `Поза межами вбудованої карти («${note.title}»)`
          : 'Підкладка карти недоступна. Спробувати знову';
    }
    this.mapNote.style.display = show ? 'block' : 'none';
    const attr = this.tiles.attribution;
    if (this.attribution.textContent !== attr) {
      this.attribution.textContent = attr;
      this.attribution.hidden = !attr;
    }
  }
}
