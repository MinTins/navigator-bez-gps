import { clamp } from '../../core/math.js';
import { f1, f2, fmtLen, escapeHtml } from '../../app/format.js';
import { DeviceSensorSource } from '../../sensors/DeviceSensorSource.js';
import { isIOS } from '../../sensors/SensorAccess.js';

const comma = (x, d = 2) => x.toFixed(d).replace('.', ',');

/** Вкладка «Датчики»: осцилографи, внутрішній стан алгоритму, перевірка доступу до датчиків, збереження журналу. */
export class DiagPanel {
  /**
   * @param {object} deps
   * @param {import('../../app/NavigationSession.js').NavigationSession} deps.session
   * @param {import('../../app/Settings.js').Settings} deps.settings
   * @param {import('../../sensors/SensorAccess.js').SensorAccess} deps.access
   * @param {import('../Theme.js').Theme} deps.theme
   * @param {() => number} deps.dpr
   */
  constructor({ session, settings, access, theme, dpr, root = document }) {
    Object.assign(this, { session, settings, access, theme, dpr });
    const $ = (s) => root.querySelector(s);
    this.el = {
      scope1: $('#scope1'),
      scope2: $('#scope2'),
      scopeSteps: $('#scopeSteps'),
      scopeYaw: $('#scopeYaw'),
      kv: $('#kv'),
      sensKv: $('#sensKv'),
      sensAdvice: $('#sensAdvice'),
      testBtn: $('#btnSensorTest'),
      logMsg: $('#logMsg'),
      logBox: $('#logBox'),
    };
    this.el.testBtn.onclick = () => this.runSensorTest();
    $('#btnLog').onclick = () => this.saveLog();
  }

  #drawScope(canvas, buffer, { min, max, marks }) {
    const dpr = this.dpr();
    const r = canvas.getBoundingClientRect();
    if (canvas.width !== Math.round(r.width * dpr)) {
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
    }
    const C = this.theme.colors;
    const ctx = canvas.getContext('2d');
    const W = r.width;
    const H = r.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    let amp = min;
    for (let i = 0; i < buffer.length; i++) amp = Math.max(amp, Math.abs(buffer[i]));
    amp = Math.min(amp * 1.15, max);
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();
    ctx.strokeStyle = C.est;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    const n = buffer.length;
    const scope = this.session.scope;
    for (let k = 0; k < n; k++) {
      const i = (scope.index + 1 + k) % n;
      const x = (k / (n - 1)) * W;
      const y = H / 2 - (clamp(buffer[i], -amp, amp) / amp) * (H / 2 - 4);
      if (k) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
    if (marks) {
      ctx.fillStyle = C.route;
      for (let k = 0; k < n; k++) {
        const i = (scope.index + 1 + k) % n;
        if (scope.stepMarks[i]) ctx.fillRect((k / (n - 1)) * W - 1.5, H - 10, 3, 8);
      }
    }
    ctx.fillStyle = C.ink2;
    ctx.font = '11px Onest, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('±' + amp.toFixed(max > 20 ? 0 : 1), 6, 4);
  }

  /** Перемальовує осцилографи й таблицю стану. */
  update() {
    const { session, settings } = this;
    const dr = session.dr;
    if (!dr) return;
    const walk = settings.get('mode') === 'walk';
    this.#drawScope(this.el.scope1, session.scope.steps, { min: 2, max: 12, marks: true });
    this.#drawScope(this.el.scope2, session.scope.yaw, { min: 20, max: 300 });
    const d = dr.diagnostics();
    this.el.scopeSteps.textContent = walk ? 'кроків: ' + d.stepCount : '';
    this.el.scopeYaw.textContent = 'нуль ' + comma(d.gyroBias) + ' °/с';
    const input = session.input;
    const hz = input instanceof DeviceSensorSource ? input.hz : 0;
    const compassSource = session.simulated ? 'симуляція' : (input && input.compassSource) || '—';
    const turn = d.turn;
    const c = d.compass;
    const rows = [
      [
        'Подій датчика за секунду',
        session.simulated && session.running ? 'симуляція' : hz ? Math.round(hz) + ' Гц' : '—',
      ],
      ['Модуль прискорення', f2(d.gravity) + ' м/с²'],
      ['Напрям «вгору» у системі телефона', d.up.map((x) => comma(x)).join('; ')],
      [
        'Вібрація (RMS) і поріг руху',
        `${comma(d.vibration, 3)} / ${comma(walk ? settings.get('motionThr') : d.motionThreshold, 3)}` +
          (!walk && d.sensorNoise != null ? ` (адаптивний, шум датчика ${comma(d.sensorNoise, 3)})` : ''),
      ],
      ...(!walk
        ? [
            [
              'Зміни положення телефона виявлено',
              String(d.reposeCount) + (d.reposeCount ? ', курс на ці секунди заморожено' : ''),
            ],
          ]
        : []),
      ['Пауз датчиків (екран, фон) відновлено', String(d.gaps || 0)],
      [
        'Крокова частота',
        walk ? `${f2(d.cadence)} Гц, довжина ${f2(d.stepLength)} м` : 'не використовується',
      ],
      ...(walk
        ? [['Кроків усього / слабких, прийнятих за ритмом', `${d.stepCount} / ${d.weakSteps || 0}`]]
        : []),
      [`Поворот за ${turn.window} с, гіроскоп`, Math.round(turn.meas) + '°'],
      [`Поворот за ${turn.window} с, маршрут`, Math.round(turn.route) + '°'],
      ['Ефективних частинок', `${Math.round(d.neff)} з ${d.particles}, перевибірок ${d.resamples}`],
      [
        'Компас',
        !settings.get('compass')
          ? 'вимкнено'
          : c.fresh
            ? `${Math.round(c.heading)}° (${compassSource}), довіра ${Math.round(c.trust * 100)}%, стійкість ${Math.round(c.stability * 100)}%`
            : 'немає даних',
      ],
      [
        'Зсув кріплення і розбіжність з маршрутом',
        c.offsetKnown
          ? `зсув ${Math.round(c.offset)}°, розбіжність ${Math.round(c.diff)}°, перенесень ${c.relocations}`
          : c.fresh
            ? 'вивчаю зсув на прямій ділянці…'
            : '—',
      ],
      ...(!walk
        ? [
            ['Поворот просто зараз', d.turning ? `так, ${Math.round(Math.abs(d.yawRate))} °/с` : 'ні'],
            [
              'Швидкість за відцентровим прискоренням',
              !settings.get('turnAccel')
                ? 'вимкнено'
                : d.turnSpeed > 0 && d.time - d.turnSpeedAt < 60
                  ? `${f1(d.turnSpeed * 3.6)} км/год, ${Math.max(0, Math.round(d.time - d.turnSpeedAt))} с тому`
                  : 'чекаю повороту',
            ],
          ]
        : []),
    ];
    if (session.simulated)
      rows.push([
        'Реальна позиція (симуляція)',
        `${fmtLen(input.truth)}, помилка ${Math.round(session.errors.now)} м`,
      ]);
    this.el.kv.innerHTML = rows
      .map((r) => `<tr><td>${escapeHtml(r[0])}</td><td>${escapeHtml(r[1])}</td></tr>`)
      .join('');
  }

  /** Таблиця можливостей браузера; з run = true ще й запитує дозвіл і слухає датчики. */
  async runSensorTest(run = true) {
    const { access, el } = this;
    const api = access.api();
    const w = access.win || {};
    const rows = [
      ['Захищене з’єднання (HTTPS)', w.isSecureContext ? 'так' : 'ні'],
      ['DeviceMotion', api.motion ? 'є' : 'немає'],
      ['Запит дозволу (requestPermission)', api.reqMotion || api.reqOrient ? 'є' : 'немає, браузер не питає'],
      ['Результат запиту', access.asked ? access.states.join(', ') : access.state],
      ['Generic Sensor API', api.genericAcc ? 'є' + (api.genericGyro ? ', з гіроскопом' : '') : 'немає'],
      ['Платформа', isIOS(access.nav) ? 'iOS' : /Android/i.test(access.nav.userAgent) ? 'Android' : 'інша'],
    ];
    if (run) {
      el.testBtn.disabled = true;
      el.testBtn.textContent = 'Перевіряю…';
      el.sensAdvice.className = 'msg';
      el.sensAdvice.textContent = '';
      await access.request();
      rows[3][1] = access.asked ? access.states.join(', ') : access.state;
      const ps = await access.permissionStates();
      const motion = await access.probeMotion(2000);
      const generic = await access.probeGeneric(1500);
      rows.push([
        'Дозволи (Permissions API)',
        `акселерометр ${ps.accelerometer}, гіроскоп ${ps.gyroscope}, магнітометр ${ps.magnetometer}`,
      ]);
      rows.push([
        'Події DeviceMotion за 2 с',
        `${motion.events}` +
          (motion.events ? ` (≈ ${Math.round(motion.hz)} Гц), гіроскоп ${motion.gyro ? 'є' : 'немає'}` : ''),
      ]);
      rows.push([
        'Показання Generic Sensor за 1,5 с',
        `${generic.readings}` + (generic.error ? ', помилка: ' + generic.error : ''),
      ]);
      const ok = motion.events > 0 || generic.readings > 0;
      el.sensAdvice.className = 'msg ' + (ok ? 'ok' : 'err');
      el.sensAdvice.textContent = ok
        ? 'Датчики працюють. Тепер оберіть «Датчики телефона» й натисніть «Почати рух».'
        : access.advice();
      el.testBtn.disabled = false;
      el.testBtn.textContent = 'Запитати дозвіл і перевірити ще раз';
    }
    el.sensKv.innerHTML = rows
      .map((r) => `<tr><td>${escapeHtml(r[0])}</td><td>${escapeHtml(r[1])}</td></tr>`)
      .join('');
  }

  /** Зберігає журнал як файл JSON; якщо завантаження недоступне, копіює в буфер обміну. */
  async saveLog() {
    const { el, session } = this;
    const log = session.exportLog();
    if (!log) {
      el.logMsg.className = 'msg';
      el.logMsg.textContent = 'Журнал порожній: спочатку запустіть рух.';
      return;
    }
    const payload = JSON.stringify(log, null, 1);
    try {
      const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = 'navigator-log.json';
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      el.logMsg.className = 'msg ok';
      el.logMsg.textContent = 'Журнал збережено як navigator-log.json.';
      return;
    } catch {
      /* завантаження недоступне: показуємо текст */
    }
    el.logBox.hidden = false;
    el.logBox.value = payload;
    el.logBox.select();
    try {
      await navigator.clipboard.writeText(payload);
      el.logMsg.className = 'msg ok';
      el.logMsg.textContent = 'Журнал скопійовано в буфер обміну.';
    } catch {
      el.logMsg.className = 'msg';
      el.logMsg.textContent = 'Скопіюйте текст нижче вручну.';
    }
  }
}
