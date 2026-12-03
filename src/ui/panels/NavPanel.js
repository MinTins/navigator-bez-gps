import { f1, f2, fmtLen, fmtTime } from '../../app/format.js';
import { DeviceSensorSource } from '../../sensors/DeviceSensorSource.js';

const SOURCE_HINTS = {
  sensors:
    'Дані з акселерометра та гіроскопа телефона. GPS не використовується. Почніть рух із початку маршруту.',
  sim: 'Віртуальна людина йде по маршруту, а алгоритм бачить лише згенеровані дані датчиків із шумом. Справжня позиція показана для порівняння.',
};

/**
 * Вкладка «Рух»: кнопки керування, показники, порівняння точності в симуляції, вибір режиму й джерела даних.
 */
export class NavPanel {
  /**
   * @param {object} deps
   * @param {import('../../app/NavigationSession.js').NavigationSession} deps.session
   * @param {import('../../app/Settings.js').Settings} deps.settings
   * @param {import('../UiState.js').UiState} deps.ui
   * @param {import('../../sensors/SensorAccess.js').SensorAccess} deps.access
   * @param {import('../MapControls.js').MapControls} deps.controls
   * @param {{toast: (m:string)=>void, showTab: (n:string)=>void, runSensorTest: () => void, fitRoute: () => void,
   *          onModeChanged: () => void, onFixToggled: () => void}} deps.actions
   */
  constructor({ session, settings, ui, access, controls, actions, root = document }) {
    Object.assign(this, { session, settings, ui, access, controls, actions, root });
    const $ = (s) => root.querySelector(s);
    this.el = {
      start: $('#btnStart'),
      fix: $('#btnFix'),
      reset: $('#btnReset'),
      status: $('#status'),
      chip: $('#chip'),
      chipText: $('#chipText'),
      legend: $('#legend'),
      help: $('#sensorHelp'),
      helpText: $('#sensorHelpTxt'),
      perm: $('#btnPerm'),
      srcHint: $('#srcHint'),
      mRem: $('#mRem'),
      mEta: $('#mEta'),
      mSpeed: $('#mSpeed'),
      mStd: $('#mStd'),
      mFourthL: $('#mFourthL'),
      mFourth: $('#mFourth'),
      mK: $('#mK'),
      hRem: $('#hRem'),
      hEta: $('#hEta'),
      hSpd: $('#hSpd'),
      cmp: $('#cmp'),
      cmpA: $('#cmpA'),
      cmpB: $('#cmpB'),
      cmpNote: $('#cmpNote'),
      resumeBox: $('#resumeBox'),
      resumeText: $('#resumeTxt'),
    };
    this.resume = null;

    this.el.start.onclick = () => this.toggleRun();
    this.el.reset.onclick = () => {
      session.reset();
      this.hideResume(true);
      actions.fitRoute();
    };
    this.el.fix.onclick = () => {
      if (!session.route) return;
      this.setFixArmed(!ui.fixArmed);
      if (ui.fixArmed) actions.toast('Торкніться мапи біля маршруту або смуги під мапою');
    };
    $('#resumeYes').onclick = () => {
      if (this.resume) session.relocate(this.resume.s);
      this.el.resumeBox.hidden = true;
    };
    $('#resumeNo').onclick = () => this.hideResume(true);
    $('#btnSensorDiag').onclick = () => {
      actions.showTab('diag');
      actions.runSensorTest();
    };
    $('#btnSensorSim').onclick = () => {
      settings.set('source', 'sim');
      this.showSensorHelp(false);
      this.setStatus('Перемкнуто на симуляцію.');
      this.sync();
      this.update();
    };
    this.el.perm.onclick = async () => {
      const r = await access.request();
      actions.toast(
        r.asked
          ? r.state === 'granted'
            ? 'Доступ до датчиків надано'
            : 'Браузер відповів: ' + r.state
          : 'Цей браузер не питає дозволу на датчики',
      );
      if (r.asked && r.state !== 'granted') this.showSensorHelp(true);
    };
    for (const b of root.querySelectorAll('.modeSeg button')) b.onclick = () => this.setMode(b.dataset.v);
    for (const b of root.querySelectorAll('#srcSeg button')) {
      b.onclick = () => {
        if (session.running) session.stop(true);
        settings.set('source', b.dataset.v);
        this.sync();
        this.update();
      };
    }
    // перший дотик до сторінки одразу викликає системний запит дозволу (лише там, де браузер його підтримує)
    document.addEventListener(
      'click',
      () => {
        if (settings.get('source') === 'sensors' && !access.asked && access.needsPrompt) access.request();
      },
      { capture: true, once: true },
    );
    session.on('status', ({ text, kind }) => this.setStatus(text, kind));
    session.on('failed', () => {
      this.setChip('err', 'Немає даних');
      this.showSensorHelp(true);
    });
  }

  async toggleRun() {
    const { session } = this;
    if (session.running) {
      session.stop();
      this.setStatus('Пауза. Натисніть «Продовжити», щоб рухатися далі.');
      return;
    }
    this.setFixArmed(false);
    this.setStatus('');
    const wasStarted = session.started;
    this.showSensorHelp(false);
    const ok = await session.start();
    if (!ok) {
      this.setChip('err', 'Немає доступу');
      this.showSensorHelp(true);
      return;
    }
    this.ui.follow = true;
    if (!wasStarted) {
      const mode = this.settings.get('mode');
      this.controls.viewport.zoom = mode === 'walk' ? 17.5 : mode === 'bike' ? 17 : 16;
    }
    this.controls.sync();
    this.update();
  }

  setMode(mode) {
    if (this.settings.get('mode') === mode) return;
    this.session.changeMode(mode);
    this.sync();
    this.actions.onModeChanged();
    this.update();
  }

  setFixArmed(on) {
    this.ui.fixArmed = on;
    this.el.fix.textContent = on ? 'Торкніться мапи' : 'Я тут';
    this.el.fix.style.borderColor = on ? 'var(--route)' : '';
    this.ui.invalidate();
  }

  setStatus(text, kind) {
    this.el.status.textContent = text || '';
    this.el.status.className = 'status' + (kind ? ' ' + kind : '');
  }

  setChip(kind, text) {
    this.el.chip.className = 'chip ' + kind;
    this.el.chipText.textContent = text;
    this.el.chip.classList.toggle('on', kind === 'on' || kind === 'sim');
  }

  showSensorHelp(on) {
    this.el.help.hidden = !on;
    if (on) this.el.helpText.textContent = this.access.advice();
  }

  /** Узгоджує перемикачі режиму й джерела та підказки з налаштуваннями. */
  sync() {
    const { settings } = this;
    for (const b of this.root.querySelectorAll('.modeSeg button'))
      b.setAttribute('aria-checked', String(b.dataset.v === settings.get('mode')));
    for (const b of this.root.querySelectorAll('#srcSeg button'))
      b.setAttribute('aria-checked', String(b.dataset.v === settings.get('source')));
    this.el.srcHint.textContent = SOURCE_HINTS[settings.get('source')];
    this.el.perm.hidden = !(settings.get('source') === 'sensors' && this.access.needsPrompt);
    this.el.mFourthL.textContent = settings.get('mode') === 'walk' ? 'Кроки' : 'Стан руху';
  }

  /** Після завантаження маршруту: чи є збережена позиція для відновлення. */
  checkResume() {
    const r = this.session.findResume();
    if (!r) return this.hideResume(false);
    this.resume = r;
    const mins = Math.round((Date.now() - r.ts) / 60000);
    this.el.resumeText.textContent = `Збережена позиція: ${fmtLen(r.s)} від початку (${mins < 1 ? 'щойно' : mins + ' хв тому'}).`;
    this.el.resumeBox.hidden = false;
  }

  hideResume(clear) {
    if (clear && this.session.library) this.session.library.clearResume();
    this.el.resumeBox.hidden = true;
    this.resume = null;
  }

  /** Оновлення показників (≈5 разів на секунду під час руху). */
  update() {
    const { session, settings, el } = this;
    const { dr, route } = session;
    el.start.textContent = session.running
      ? 'Пауза'
      : session.started && !session.finished
        ? 'Продовжити'
        : session.finished
          ? 'Ще раз'
          : 'Почати рух';
    el.start.classList.toggle('running', session.running);
    this.controls.syncRunButton(session.running);
    el.legend.hidden = !session.simulated;
    if (!dr || !route) return;

    const walk = settings.get('mode') === 'walk';
    const remaining = Math.max(0, route.length - session.sDisp);
    const eta = session.started ? fmtTime(dr.etaSeconds()) : fmtTime(route.timeAt(route.length));
    const v = session.running ? session.vShow : 0;
    const speed = f1(v * 3.6) + '<small>км/год</small>';
    el.mRem.textContent = fmtLen(remaining);
    el.mEta.textContent = eta;
    el.mSpeed.innerHTML = speed;
    el.mStd.innerHTML = session.started ? '±' + Math.max(1, Math.round(dr.sStd)) + '<small>м</small>' : '—';
    el.mFourth.textContent = walk
      ? String(dr.stepCount)
      : session.started && session.running
        ? dr.moving
          ? 'їдемо'
          : 'стоїмо'
        : '—';
    el.mK.textContent = session.started ? '×' + f2(dr.kEst) : '—';
    el.hRem.textContent = fmtLen(remaining);
    el.hEta.textContent = eta;
    el.hSpd.innerHTML = speed;

    el.cmp.hidden = !session.simulated;
    if (session.simulated) {
      const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
      const e = session.errors;
      el.cmpA.textContent = `${Math.round(Math.abs(e.now))} м (серед. ${Math.round(mean(e.list))})`;
      el.cmpB.textContent = `${Math.round(Math.abs(e.baseNow))} м (серед. ${Math.round(mean(e.baseList))})`;
      el.cmpNote.textContent = `Реальна поведінка симуляції: ×${f2(settings.get('simFactor'))} від середньої. Алгоритм це не знає й підбирає сам.`;
    }
    if (session.running) {
      if (session.simulated) this.setChip('sim', 'Симуляція ×' + settings.get('simSpeed'));
      else {
        const hz = session.input instanceof DeviceSensorSource ? session.input.hz : 0;
        this.setChip('on', hz ? 'Датчики, ' + Math.round(hz) + ' Гц' : 'Датчики');
        if (session.input && session.input.noGyro) {
          this.setStatus(
            'У телефона немає гіроскопа або браузер його не віддає: корекція за поворотами працювати не буде.',
            'warn',
          );
        }
      }
    } else this.setChip('', 'Зупинено');
  }
}
