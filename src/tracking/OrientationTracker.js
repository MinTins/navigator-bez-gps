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
    this.ahEma = 0;
    this.pulseAt = -100; // момент останнього помітного розгону чи гальмування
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
   */
  updateTurnAccel(t, ax, ay, az, dt, moving) {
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
    // імпульс розгону/гальмування: горизонтальне прискорення без повільного дрейфу
    this.ahEma += (Math.hypot(hx - lp[0], hy - lp[1], hz - lp[2]) - this.ahEma) * (dt / (0.5 + dt));
    if (this.ahEma > 0.55) this.pulseAt = t;
  }
}
