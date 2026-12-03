import { DEG, clamp } from '../core/math.js';

/**
 * Орієнтація телефона за акселерометром і гіроскопом.
 *  - повільна гравітація й напрям «вгору» у системі пристрою (для виділення вертикального поштовху кроків);
 *  - нуль гіроскопа як вектор, виявлення зміни положення телефона;
 *  - швидкість повороту навколо вертикалі й інтегрований курс ψ (не залежить від того, як лежить телефон);
 *  - відцентрове прискорення в поворотах (a = v·ω), з якого, за потреби, можна оцінити швидкість.
 */
export class OrientationTracker {
  /** @param {object} cfg */
  constructor(cfg) {
    this.cfg = cfg;
    this.g = [0, 0, 9.81]; // повільна гравітація
    this.up = [0, 0, 1]; // напрям «вгору» (з акселерометра)
    this.gUp = [0, 0, 1]; // напрям «вгору», який веде гіроскоп
    this.gn = 9.81;
    this.gs = null; // дуже повільна гравітація (для виявлення зміни положення)
    this.ahLP = [0, 0, 0];
    this.Saw = [0, 0, 0];
    this.Sww = 0;
    this.turnE = 0;
    this.omEma = 0;
    this.turning = false;
    this.vTurn = 0;
    this.vTurnShow = 0;
    this.vTurnAt = -100;
    // зміна швидкості (гальмування): поздовжнє прискорення без вібрації, ударів, поворотів і нахилу
    this.eventFor = 0; // с, скільки поспіль «триває подія» (див. #speedChange)
    this.gRef = null; // вектор гравітації в системі телефона: знімається під час стоянки й не «слідкує» за рухом
    this.hLP = [0, 0, 0]; // горизонтальне прискорення (повне мінус гравітація), згладжене до ~1 Гц
    this.alon = 0; // його модуль без відцентрової частини, м/с²
    this.fwd = null; // одиничний вектор «вперед» у системі телефона: його дає розгін зі стану «стоїмо»
    this.fwdAcc = [0, 0, 0];
    this.fwdUntil = -1;
    this.evVec = [0, 0, 0]; // сума прискорення за останню подію зміни швидкості (будь-який напрям)
    this.evLast = -100; // момент, коли ця подія востаннє була помітною
    this.brakeSustain = 0; // с, скільки поспіль триває помітне гальмування
    this.brakeAt = -100; // момент останнього стійкого гальмування
    this.brakeDv = 0; // зняття швидкості за поточну подію гальмування, м/с
    this.brakeV0 = 0; // оцінка швидкості на початку цієї події, м/с
    this.brakeLast = -100; // момент, коли гальмування востаннє було помітним
    this.bvec = [0, 0, 0]; // нуль гіроскопа в системі пристрою
    this.bias = 0;
    this.wpEma = 0;
    this.reposeUntil = -1;
    this.reposeCount = 0;
    this.reposeReset = false;
    this.psi = 0; // інтегрований курс, ° за годинниковою
    this.yawRate = 0; // °/с, проти годинникової додатне
    this.dyn = 0;
    this.vert = 0;
    this.vf = 0; // відфільтроване вертикальне прискорення
  }

  /** Ініціалізація першим кадром сенсорів */
  seed(ax, ay, az) {
    this.g = [ax, ay, az];
    const n0 = Math.hypot(ax, ay, az) || 1;
    this.gUp = [ax / n0, ay / n0, az / n0];
    this.gs = [ax, ay, az];
  }

  /** Гравітація (ковзне середнє, τ≈1 с), динамічне прискорення та його вертикальна складова */
  updateGravity(ax, ay, az, dt) {
    const a = dt / (1.0 + dt);
    const g = this.g;
    g[0] += a * (ax - g[0]);
    g[1] += a * (ay - g[1]);
    g[2] += a * (az - g[2]);
    const gn = Math.hypot(g[0], g[1], g[2]) || 1;
    this.gn = gn;
    const up = this.up;
    up[0] = g[0] / gn;
    up[1] = g[1] / gn;
    up[2] = g[2] / gn;
    const dx = ax - g[0];
    const dy = ay - g[1];
    const dz = az - g[2];
    this.dyn = Math.hypot(dx, dy, dz);
    this.vert = dx * up[0] + dy * up[1] + dz * up[2];
    this.vf += (dt / (0.06 + dt)) * (this.vert - this.vf);
  }

  /**
   * Нуль гіроскопа, виявлення зміни положення телефона, курс.
   * @param {boolean} moving чи рухається пристрій (з MotionDetector)
   * @param {number} marks кількість пройдених секундних відміток
   */
  updateYaw(t, dt, ax, ay, az, wx, wy, wz, moving, marks) {
    const cfg = this.cfg;
    const g = this.g;
    const gn = this.gn;
    const wmag = Math.hypot(wx, wy, wz);
    const vehicle = cfg.mode !== 'walk';
    if (!moving && wmag < 4) {
      const kb = dt / (marks < 5 ? 1.0 : 6);
      this.bvec[0] += (wx - this.bvec[0]) * kb;
      this.bvec[1] += (wy - this.bvec[1]) * kb;
      this.bvec[2] += (wz - this.bvec[2]) * kb;
    }
    const wcx = wx - this.bvec[0];
    const wcy = wy - this.bvec[1];
    const wcz = wz - this.bvec[2];
    // повільна гравітація: порівняння зі швидкою показує, що нахил телефона справді змінився
    const gs = this.gs;
    const ks = dt / (3 + dt);
    gs[0] += ks * (ax - gs[0]);
    gs[1] += ks * (ay - gs[1]);
    gs[2] += ks * (az - gs[2]);
    const gsn = Math.hypot(gs[0], gs[1], gs[2]) || 1;
    const tilt = Math.acos(clamp((g[0] * gs[0] + g[1] * gs[1] + g[2] * gs[2]) / (gn * gsn), -1, 1)) / DEG;
    // для авто/вело ведемо «вгору» гіроскопом (не псується розгонами й нахилом на віражі)
    const yaxis = vehicle && cfg.yawGyroUp !== false ? this.gUp : this.up;
    const wyaw = wcx * yaxis[0] + wcy * yaxis[1] + wcz * yaxis[2];
    const wperp = Math.sqrt(Math.max(0, wcx * wcx + wcy * wcy + wcz * wcz - wyaw * wyaw));
    this.wpEma += (wperp - this.wpEma) * (dt / (0.4 + dt));
    if (vehicle && tilt > 20 && this.wpEma > 25 && t >= this.reposeUntil - 1.0) {
      this.reposeUntil = t + 2.5;
      this.reposeCount++;
      this.reposeReset = true;
      this.fwd = null; // телефон перемістили: напрям «вперед» треба дізнатися знову
    }
    const inRepose = t < this.reposeUntil;
    if (!inRepose && this.reposeReset) {
      // положення змінилось: перезапускаємо оцінки напрямку «вгору»
      this.reposeReset = false;
      g[0] = ax;
      g[1] = ay;
      g[2] = az;
      gs[0] = ax;
      gs[1] = ay;
      gs[2] = az;
      const n1 = Math.hypot(ax, ay, az) || 1;
      this.gUp[0] = ax / n1;
      this.gUp[1] = ay / n1;
      this.gUp[2] = az / n1;
      this.ahLP[0] = this.ahLP[1] = this.ahLP[2] = 0;
      this.Saw[0] = this.Saw[1] = this.Saw[2] = 0;
      this.Sww = 0;
    }
    if (!moving && Math.abs(wyaw) < 3) {
      this.bias = this.bvec[0] * yaxis[0] + this.bvec[1] * yaxis[1] + this.bvec[2] * yaxis[2];
    }
    this.yawRate = inRepose ? 0 : wyaw * cfg.yawSign; // проти годинникової — додатне
    this.psi += -this.yawRate * dt; // курс за годинниковою

    this.#gravityWithGyro(ax, ay, az, wx, wy, wz, dt, moving);
  }

  /**
   * «Вгору» у системі телефона: гіроскоп веде вектор, акселерометр лише повільно виправляє.
   * Звичайне згладжування за 1 с «з'їдає» відцентрове прискорення вже за пару секунд повороту, а так воно лишається видимим.
   */
  #gravityWithGyro(ax, ay, az, wx, wy, wz, dt, moving) {
    const gu = this.gUp;
    const wxr = wx * DEG;
    const wyr = wy * DEG;
    const wzr = wz * DEG;
    gu[0] -= (wyr * gu[2] - wzr * gu[1]) * dt; // d(g)/dt = −ω × g (світовий вектор у системі тіла)
    gu[1] -= (wzr * gu[0] - wxr * gu[2]) * dt;
    gu[2] -= (wxr * gu[1] - wyr * gu[0]) * dt;
    const an = Math.hypot(ax, ay, az) || 1;
    const trust = Math.exp(-(((an - 9.81) / 1.2) ** 2)); // довіряємо акселерометру, коли |a| ≈ g
    const beta = (moving ? (Math.abs(this.yawRate) > 3 ? 0 : dt / 6) : dt / 1.0) * trust; // у повороті виправлення вимкнено
    gu[0] += beta * (ax / an - gu[0]);
    gu[1] += beta * (ay / an - gu[1]);
    gu[2] += beta * (az / an - gu[2]);
    const n = Math.hypot(gu[0], gu[1], gu[2]) || 1;
    gu[0] /= n;
    gu[1] /= n;
    gu[2] /= n;
  }

  /**
   * Швидкість із відцентрового прискорення. У повороті горизонтальне прискорення a ≈ v·ω, а ω відомо з гіроскопа.
   * Кореляція a·ω по вікну дає вектор v·n, його модуль і є v. Поздовжні розгони та вібрація з ω не корельовані,
   * тож усереднюються; орієнтація телефона не потрібна.
   * @param {number} [vHint] поточна оцінка швидкості, м/с (потрібна, щоб відрізнити гальмування від відцентрового прискорення)
   */
  updateTurnAccel(t, ax, ay, az, dt, moving, vHint = 0) {
    const gu = this.gUp;
    const d = ax * gu[0] + ay * gu[1] + az * gu[2];
    const hx = ax - d * gu[0];
    const hy = ay - d * gu[1];
    const hz = az - d * gu[2]; // горизонтальна складова
    const kk = dt / (20 + dt);
    const lp = this.ahLP; // повільний дрейф (нахил кріплення) віднімаємо
    lp[0] += kk * (hx - lp[0]);
    lp[1] += kk * (hy - lp[1]);
    lp[2] += kk * (hz - lp[2]);
    const om = this.yawRate * DEG; // рад/с
    const dec = moving ? Math.exp(-dt / 2.5) : Math.exp(-dt / 1.0);
    const S = this.Saw;
    S[0] = S[0] * dec + (hx - lp[0]) * om * dt;
    S[1] = S[1] * dec + (hy - lp[1]) * om * dt;
    S[2] = S[2] * dec + (hz - lp[2]) * om * dt;
    this.Sww = this.Sww * dec + om * om * dt;
    this.turnE = this.Sww;
    this.omEma += (dt / (0.6 + dt)) * (Math.abs(om) - this.omEma); // згладжена швидкість повороту
    this.vTurn = this.Sww > 0.02 ? Math.hypot(S[0], S[1], S[2]) / this.Sww : 0;
    this.turning = this.omEma > 0.12; // ≈7°/с: поворот триває просто зараз
    if (this.cfg.turnAccel && this.turning && this.Sww > 0.06 && moving) {
      this.vTurnShow = this.vTurn;
      this.vTurnAt = t;
    }
    this.#speedChange(t, dt, ax, ay, az, vHint, moving);
  }

  /** Рух щойно почався зі стану «стоїмо»: найближчі секунди розгону показують, де в телефона «вперед». */
  beginStartLearning(t) {
    this.fwdUntil = t + 6;
    this.fwdAcc[0] = this.fwdAcc[1] = this.fwdAcc[2] = 0;
  }

  /**
   * Тривала тиша підтвердила зупинку, а перед нею була подія зміни швидкості: це майже напевно гальмування,
   * тож «вперед» — протилежний бік. Оцінка тимчасова; наступний розгін зі стану «стоїмо» її уточнить.
   */
  learnForwardFromStop(t) {
    const v = this.evVec;
    const n = Math.hypot(v[0], v[1], v[2]);
    if (t - this.evLast < 40 && n > 2) this.fwd = [-v[0] / n, -v[1] / n, -v[2] / n];
  }

  /**
   * Гальмування: стійке поздовжнє прискорення проти напряму руху.
   * Горизонтальне прискорення — це повний вектор мінус гравітація, знята під час стоянки. Вона «заморожена» під час
   * руху, тому розгін і гальмування не з'їдаються як нахил (на відміну від слідкування за гравітацією). Вертикальна
   * частина (вибоїни) відкидається, решта згладжується до ~1 Гц: вібрація й шум зникають. Напрям «вперед» відомий
   * з розгону зі стану «стоїмо»; гальмування — це компонента проти нього. Відцентрова частина v·ω перпендикулярна
   * напряму руху й не потрапляє в цю компоненту, а в самому повороті подію не рахуємо взагалі. Подія зараховується,
   * коли гальмування понад 0,5 м/с² триває понад 0,8 с. Без відомого «вперед» гальмування не розпізнається.
   */
  #speedChange(t, dt, ax, ay, az, vHint, moving) {
    if (!this.gRef) this.gRef = [ax, ay, az];
    const gr = this.gRef;
    // гравітацію уточнюємо швидко на стоянці й дуже повільно в русі; під час події вона заморожена. Подія триває
    // секунди; якщо «прискорення» не зникає понад 10 с, помилилась сама базова лінія (старт на ходу), тож її виправляємо
    if (this.alon > 0.25 || this.brakeSustain > 0) this.eventFor += dt;
    else this.eventFor = 0;
    const stale = this.eventFor > 10;
    if (this.eventFor === 0 || stale) {
      const kg = dt / ((stale ? 4 : moving ? 60 : 2) + dt);
      gr[0] += kg * (ax - gr[0]);
      gr[1] += kg * (ay - gr[1]);
      gr[2] += kg * (az - gr[2]);
    }
    const gn = Math.hypot(gr[0], gr[1], gr[2]) || 1;
    const ux = gr[0] / gn;
    const uy = gr[1] / gn;
    const uz = gr[2] / gn;
    let ex = ax - gr[0];
    let ey = ay - gr[1];
    let ez = az - gr[2];
    const ev = ex * ux + ey * uy + ez * uz; // вертикальна складова
    ex -= ev * ux;
    ey -= ev * uy;
    ez -= ev * uz;
    const hl = this.hLP;
    const k = dt / (0.7 + dt);
    hl[0] += k * (ex - hl[0]);
    hl[1] += k * (ey - hl[1]);
    hl[2] += k * (ez - hl[2]);
    const mag2 = hl[0] * hl[0] + hl[1] * hl[1] + hl[2] * hl[2];
    const lat = 1.4 * Math.max(0, vHint) * this.omEma;
    this.alon = Math.sqrt(Math.max(0, mag2 - lat * lat));

    const handled = t < this.reposeUntil || this.wpEma > 15; // телефон беруть у руки: це не зміна швидкості
    // напрям «вперед» із розгону після старту
    if (t < this.fwdUntil && !this.turning && !handled && this.alon > 0.3) {
      this.fwdAcc[0] += hl[0] * dt;
      this.fwdAcc[1] += hl[1] * dt;
      this.fwdAcc[2] += hl[2] * dt;
    } else if (this.fwdUntil > 0 && t >= this.fwdUntil) {
      const a = this.fwdAcc;
      const n = Math.hypot(a[0], a[1], a[2]);
      if (n > 0.8) this.fwd = [a[0] / n, a[1] / n, a[2] / n];
      this.fwdUntil = -1;
    }

    // подія зміни швидкості в будь-який бік: її вектор потрібен, щоб після зупинки зрозуміти, де «вперед»
    if (this.alon > 0.4 && !this.turning && !handled) {
      const ev = this.evVec;
      if (t - this.evLast > 2.5) ev[0] = ev[1] = ev[2] = 0;
      ev[0] += hl[0] * dt;
      ev[1] += hl[1] * dt;
      ev[2] += hl[2] * dt;
      this.evLast = t;
    }

    const f = this.fwd;
    const brake = f && !this.turning && !handled ? -(hl[0] * f[0] + hl[1] * f[1] + hl[2] * f[2]) : 0;
    if (brake > 0.5) this.brakeSustain += dt;
    else this.brakeSustain = Math.max(0, this.brakeSustain - 2 * dt);
    if (this.brakeSustain > 0.8) this.brakeAt = t;
    // інтеграл за подію: події, розділені паузою понад 2,5 с, не змішуються
    if (brake > 0.3) {
      if (t - this.brakeLast > 2.5) {
        this.brakeDv = 0;
        this.brakeV0 = vHint;
      }
      this.brakeDv += brake * dt;
      this.brakeLast = t;
    }
  }
}
