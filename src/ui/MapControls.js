const HUD_ICON = {
  play: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
  pause:
    '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/></svg>',
};

const wrap180 = (d) => ((d + 540) % 360) - 180;

/**
 * Кнопки на карті (повний екран, курс угору, стеження, масштаб) і компактна панель «HUD» для повноекранного режиму.
 */
export class MapControls {
  /**
   * @param {object} deps
   * @param {import('../map/Viewport.js').Viewport} deps.viewport
   * @param {import('./UiState.js').UiState} deps.ui
   * @param {import('../app/Settings.js').Settings} deps.settings
   * @param {import('../app/NavigationSession.js').NavigationSession} deps.session
   * @param {(msg: string) => void} deps.toast
   * @param {() => void} deps.onResize перемір полотен після зміни макета
   * @param {() => void} deps.onToggleRun натиснуто велику кнопку у HUD
   */
  constructor({ viewport, ui, settings, session, toast, onResize, onToggleRun, root = document }) {
    Object.assign(this, { viewport, ui, settings, session, toast, onResize, root });
    const $ = (s) => root.querySelector(s);
    this.el = {
      fs: $('#btnFs'),
      rot: $('#btnRot'),
      follow: $('#btnFollow'),
      zin: $('#btnZoomIn'),
      zout: $('#btnZoomOut'),
      hudGo: $('#hudGo'),
      hudMore: $('#hudMore'),
      dock: $('.dock'),
    };
    this.fsApi = false;
    this.hudIcon = '';
    this.lastRot = null;

    this.el.fs.onclick = () => this.setCompact(!ui.compact);
    this.el.hudMore.onclick = () => this.setHudOpen(!ui.hudOpen);
    this.el.hudGo.onclick = onToggleRun;
    this.el.follow.onclick = () => this.follow();
    this.el.rot.onclick = () => this.toggleHeadingUp();
    this.el.zin.onclick = () => this.zoomBy(0.75);
    this.el.zout.onclick = () => this.zoomBy(-0.75);
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement && ui.compact && this.fsApi) {
        this.fsApi = false;
        this.setCompact(false);
      }
    });
    new ResizeObserver(() => this.measureDock()).observe(this.el.dock);
  }

  zoomBy(delta) {
    this.viewport.zoom = this.viewport.clampZoom(this.viewport.zoom + delta);
    this.ui.invalidate();
  }

  /** Повернути стеження за позицією. */
  follow() {
    this.ui.follow = true;
    if (this.session.route && this.viewport.zoom < 15)
      this.viewport.zoom = this.settings.get('mode') === 'walk' ? 17.5 : 16;
    this.sync();
    this.ui.invalidate();
  }

  /** Користувач перетягнув карту: стеження вимикається. */
  unfollow() {
    this.ui.follow = false;
    this.sync();
  }

  /** «Курс угору» → «північ угору» після ручного повороту → знову «курс угору». */
  toggleHeadingUp() {
    const vp = this.viewport;
    if (this.settings.get('headingUp')) {
      this.settings.set('headingUp', false);
      vp.rot = 0;
    } else if (Math.abs(wrap180(vp.rot)) > 0.5) vp.rot = 0;
    else this.settings.set('headingUp', true);
    this.sync();
    this.ui.invalidate();
  }

  /** Після ручного повороту карти режим «курс угору» вимикається. */
  manualRotate(announce) {
    if (this.settings.get('headingUp')) {
      this.settings.set('headingUp', false);
      if (announce) this.toast('Курс угору вимкнено: карту повернуто вручну');
    }
    this.sync();
  }

  /** Узгоджує вигляд кнопок зі станом. */
  sync() {
    const { ui, settings, viewport: vp } = this;
    this.el.follow.setAttribute('aria-pressed', String(ui.follow));
    const up = settings.get('headingUp');
    this.el.rot.setAttribute('aria-pressed', String(up));
    const off = Math.abs(wrap180(vp.rot)) > 0.5;
    const label = up
      ? 'Курс угору. Торкніться, щоб повернути північ угору'
      : off
        ? 'Скинути поворот: північ угору'
        : 'Курс угору';
    this.el.rot.title = label;
    this.el.rot.setAttribute('aria-label', label);
    if (this.lastRot !== vp.rot) {
      this.lastRot = vp.rot;
      this.el.rot.firstElementChild.style.transform = `rotate(${-vp.rot}deg)`; // стрілка завжди вказує на північ
    }
  }

  /** Піктограма великої кнопки HUD: пуск або пауза. */
  syncRunButton(running) {
    const key = running ? 'pause' : 'play';
    if (this.hudIcon === key) return;
    this.hudIcon = key;
    this.el.hudGo.innerHTML = HUD_ICON[key];
    this.el.hudGo.setAttribute('aria-label', running ? 'Пауза' : 'Почати рух');
  }

  measureDock() {
    const { ui } = this;
    const h = ui.compact ? Math.round(this.el.dock.getBoundingClientRect().height) : 0;
    if (h !== ui.overlay) {
      ui.overlay = h;
      this.root.documentElement.style.setProperty('--ov', h + 'px');
      ui.invalidate();
    }
    if (!ui.compact) this.root.documentElement.style.setProperty('--ov', '0px');
  }

  setHudOpen(on) {
    const { ui } = this;
    ui.hudOpen = on;
    document.body.classList.toggle('hud-open', on);
    this.el.hudMore.setAttribute('aria-expanded', String(on));
    this.el.hudMore.setAttribute('aria-label', on ? 'Сховати подробиці' : 'Показати подробиці');
    requestAnimationFrame(() => this.measureDock());
    ui.invalidate();
  }

  setCompact(on) {
    const { ui } = this;
    ui.compact = on;
    document.body.classList.toggle('compact', on);
    const b = this.el.fs;
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Вийти з повного екрана' : 'Повний екран';
    b.setAttribute('aria-label', b.title);
    if (!on) this.setHudOpen(false);
    // справжній повний екран браузера (де дозволено); без нього працює лише компактний макет
    try {
      const el = document.documentElement;
      if (on && el.requestFullscreen && !document.fullscreenElement) {
        el.requestFullscreen({ navigationUI: 'hide' })
          .then(() => {
            this.fsApi = true;
          })
          .catch(() => {});
      } else if (!on && document.fullscreenElement && document.exitFullscreen) {
        this.fsApi = false;
        document.exitFullscreen().catch(() => {});
      }
    } catch {
      /* не підтримується */
    }
    requestAnimationFrame(() => {
      this.measureDock();
      this.onResize();
    });
    ui.invalidate();
    if (on && this.session.route && !this.session.started)
      this.toast('Повний екран: торкніться стрілки внизу, щоб показати всі параметри');
  }
}
