import { DEG, clamp, randn } from '../core/math.js';
import { Route } from '../route/Route.js';

/**
 * Симулятор датчиків: «віртуальна людина» (або авто) рухається маршрутом, а на виході дає кадри
 * акселерометра, гіроскопа й компаса з шумом. Алгоритм бачить лише ці кадри; справжню позицію знає тільки симулятор.
 */
export class Simulator {
  constructor(route, opts, rng) {
    opts = opts || {};
    this.route = route;
    this.rng = rng || Math.random;
    this.mode = opts.mode || 'walk';
    this.factor = opts.factor != null ? opts.factor : 0.88; // відносно «середньої» поведінки
    this.noise = opts.noise != null ? opts.noise : 1;
    this.assumedStep = opts.assumedStep || 0.7;
    this.t = 0;
    this.s = 0;
    this.v = 0;
    const nrm = (v) => {
      const l = Math.hypot(...v);
      return v.map((x) => x / l);
    };
    this.u = nrm([0.28, 0.42, 0.86]);
    this.w1 = nrm([this.u[1] * 0 - this.u[2] * 0, this.u[2] * 1 - this.u[0] * 0, -this.u[1] * 1]); // u × (1,0,0)
    const u = this.u,
      w1 = this.w1;
    this.w2 = [u[1] * w1[2] - u[2] * w1[1], u[2] * w1[0] - u[0] * w1[2], u[0] * w1[1] - u[1] * w1[0]];
    this.thSim = Route.unwrappedBearing(route.X, route.Y, 2);
    this.psi = this.thSim[0];
    this.wobble = 0;
    this.bias = (this.rng() - 0.5) * 1.2;
    this.phase = 0;
    this.stepLen = this.assumedStep * this.factor;
    this.cadence = 1.9;
    // startDelay: скільки секунд авто стоїть на початку (користувач натискає «Старт» у запаркованому авто)
    this.stopUntil = opts.startDelay || 0;
    this.nextStopS = 120 + this.rng() * 200;
    this.stops = opts.stops !== false;
    this.aLong = 0;
    this.wCw = 0;
    // компас: зсув кріплення, магнітне відхилення кузова, шум і повільний дрейф
    this.vibScale = opts.vibScale != null ? opts.vibScale : 1;
    // вибоїни й нерівності (разів на секунду під час їзди): короткі удари, які не є ні гальмуванням, ні розгоном
    // wobbleScale: частка «рискання» курсу (мікрокорекції керма): <1 — рівна траса, де бічне прискорення майже відсутнє
    this.wobbleScale = opts.wobbleScale != null ? opts.wobbleScale : 1;
    this.bumpRate = opts.bumps || 0;
    this.bumpAt = -10;
    this.bumpAmp = 0;
    // двигун на холостому ходу: вузькосмугова вібрація (RMS, м/с²) під час зупинки, порівнянна з їздою по гладкому асфальту
    this.idleVib = opts.idleVib || 0;
    // реалістичніша ходьба: на поворотах крок слабшає й сповільнюється, хват телефона змінюється, пауза на переходах
    this.walkStress = opts.walkStress === true ? 1 : opts.walkStress || 0;
    this.turnHold = 0;
    this.ampTurn = 1;
    this.ampDrift = 1;
    this.stepsTrue = 0;
    this.lastPhaseN = 0;
    this.yawJerk = 0;
    // телефон у руці іноді повертається незалежно від тіла (глянули на екран, перехопили): гіроскоп і компас це бачать, маршрут ні
    this.jerk = opts.yawJerk || 0;
    this.jOff = 0;
    this.jTarget = 0;
    this.jUntil = 0;
    this.jPrev = 0;
    this.jRate = 0;
    this.compassOn = opts.compass !== false;
    this.cOff = opts.compassOff != null ? opts.compassOff : (this.rng() - 0.5) * 70;
    this.cNoise = opts.compassNoise != null ? opts.compassNoise : 5;
    this.cDrift = 0;
    this.cGlitch = opts.compassGlitch || null;
  }

  /** Крок симуляції; повертає кадр сенсорів */
  step(dt) {
    const r = this.route,
      rng = this.rng,
      nz = this.noise;
    this.t += dt;
    let vt;
    if (this.mode === 'walk') {
      vt =
        this.stepLen * this.cadence * (this.walkStress && this.turnHold > 0 ? 1 - 0.2 * this.walkStress : 1);
    } else {
      vt = r.speedAt(this.s) * this.factor;
      // фізичні межі: бічне прискорення в повороті ≤ 8 м/с² і швидкість ≤ 50 м/с (інакше при великому множнику темпу виходять неможливі перевантаження)
      {
        const i = clamp(Math.round(this.s), 5, r.n - 6),
          kap = (Math.abs(r.theta[i + 5] - r.theta[i - 5]) * DEG) / 10;
        if (kap > 1e-4) vt = Math.min(vt, Math.sqrt(8 / kap));
        vt = Math.min(vt, 50);
      }
      if (this.stops) {
        if (this.stopUntil > this.t) vt = 0;
        else {
          const d = this.nextStopS - this.s;
          if (d < (this.v * this.v) / (2 * 2.2) + 3) {
            vt = 0;
            if (this.v < 0.15) {
              this.stopUntil = this.t + 8 + rng() * 18;
              this.nextStopS = this.s + 150 + rng() * 350;
            }
          }
        }
      }
    }
    const aCmd = clamp((vt - this.v) / 0.8, -2.5, 1.6);
    const v0 = this.v;
    this.v = Math.max(0, this.v + aCmd * dt);
    this.aLong = (this.v - v0) / dt;
    this.s = Math.min(r.length, this.s + this.v * dt);
    if (this.mode === 'walk') this.cadence = 1.9 + 0.12 * Math.sin(this.t / 7);

    // курс: відстеження напряму маршруту із запізненням + збурення
    const target = this.thSim[clamp(Math.round(this.s), 0, r.n - 1)];
    const psiPrev = this.psi;
    this.psi += (target - this.psi) * (1 - Math.exp(-dt / 0.8));
    this.wobble +=
      (-this.wobble * dt) / 2 +
      randn(rng) * (this.mode === 'walk' ? 6 : 2.2 * this.wobbleScale) * Math.sqrt(dt) * nz;
    let wCw = (this.psi - psiPrev) / dt + (this.v > 0.2 ? this.wobble : 0);
    this.wCw = wCw;
    if (this.jerk > 0) {
      if (this.t > this.jUntil && rng() < dt / 22) {
        this.jTarget = (rng() < 0.5 ? -1 : 1) * (25 + rng() * 35) * this.jerk;
        this.jUntil = this.t + 1.6;
      }
      if (this.t > this.jUntil) this.jTarget = 0;
      this.jPrev = this.jOff;
      this.jOff += (this.jTarget - this.jOff) * Math.min(1, dt / (this.jTarget ? 0.35 : 1.0));
      this.jRate = (this.jOff - this.jPrev) / dt;
      wCw += this.jRate; // гіроскоп бачить поворот телефона
    }
    let wup = -wCw + this.bias + randn(rng) * 0.5 * nz; // проти годинникової додатне

    // прискорення
    const G = 9.81;
    const u = this.u,
      w1 = this.w1,
      w2 = this.w2;
    let dUp = 0,
      dW1 = 0,
      dW2 = 0;
    if (this.mode === 'walk') {
      if (this.v > 0.2) {
        let cad = this.cadence;
        if (this.walkStress) {
          if (Math.abs(this.wCw) > 8) this.turnHold = 2.5;
          else this.turnHold = Math.max(0, this.turnHold - dt);
          this.ampTurn +=
            ((this.turnHold > 0 ? 1 - 0.6 * this.walkStress : 1) - this.ampTurn) * Math.min(1, dt / 0.6); // слабший удар кроку на повороті
          this.ampDrift +=
            (-(this.ampDrift - 1) / 15) * dt + randn(rng) * 0.12 * this.walkStress * Math.sqrt(dt); // зміна хвату / кишеня
          this.ampDrift = clamp(this.ampDrift, 1 - 0.5 * this.walkStress, 1 + 0.5 * this.walkStress);
          if (this.turnHold > 0) cad *= 1 - 0.2 * this.walkStress;
        }
        this.phase += 2 * Math.PI * cad * dt;
        const nTrue = Math.floor(this.phase / (2 * Math.PI));
        if (nTrue > this.lastPhaseN) {
          this.stepsTrue += nTrue - this.lastPhaseN;
          this.lastPhaseN = nTrue;
        }
        const A = 2.6 * (cad / 1.9) * (this.walkStress ? this.ampTurn * this.ampDrift : 1);
        dUp = A * (Math.sin(this.phase) + 0.35 * Math.sin(2 * this.phase + 0.6));
        dW1 = 0.8 * Math.sin(this.phase / 2);
        dW2 = 1.2 * Math.sin(this.phase + 1);
        wup += 10 * Math.sin(this.phase / 2) * Math.min(1, this.v);
      }
      dUp += randn(rng) * 0.15 * nz;
      dW1 += randn(rng) * 0.1 * nz;
      dW2 += randn(rng) * 0.1 * nz;
    } else {
      const sig = this.v > 0.3 ? (0.05 + 0.02 * this.v) * this.vibScale : 0.012; // vibScale: 1 — звичайна дорога, <1 — гладкий асфальт (вібрація падає разом зі швидкістю)
      dUp = randn(rng) * sig * nz * 1.2;
      dW1 = randn(rng) * sig * nz * 0.8;
      dW2 = randn(rng) * sig * nz * 0.8;
      dW1 += this.aLong;
      dW2 += this.v * wCw * DEG;
      if (this.v > 2 && this.bumpRate > 0 && rng() < this.bumpRate * dt) {
        this.bumpAt = this.t;
        this.bumpAmp = (rng() < 0.5 ? -1 : 1) * (2 + rng() * 2.5);
      }
      const bt = this.t - this.bumpAt;
      if (bt >= 0 && bt < 0.15) {
        const b = this.bumpAmp * Math.sin((Math.PI * bt) / 0.15);
        dUp += b;
        dW1 += 0.4 * b;
      }
      if (this.idleVib > 0 && this.v < 0.3) {
        dUp += this.idleVib * 1.41 * Math.sin(2 * Math.PI * 29 * this.t);
        dW1 += this.idleVib * 0.7 * Math.sin(2 * Math.PI * 29 * this.t + 1);
      }
    }
    const a = [0, 0, 0],
      rr = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      a[i] = G * u[i] + dUp * u[i] + dW1 * w1[i] + dW2 * w2[i];
      rr[i] = wup * u[i] + randn(rng) * 0.4 * nz;
    }
    let h = null;
    if (this.compassOn) {
      this.cDrift += (-this.cDrift * dt) / 20 + randn(rng) * 2 * Math.sqrt(dt);
      h =
        this.psi +
        this.jOff +
        this.cOff +
        8 * Math.sin(2 * this.psi * DEG) +
        this.cDrift +
        randn(rng) * this.cNoise * nz;
      if (this.cGlitch && this.t >= this.cGlitch[0] && this.t < this.cGlitch[1])
        h = this.cGlitch[2] != null ? this.cGlitch[2] : rng() * 360;
      h = ((h % 360) + 360) % 360;
    }
    return { t: this.t, a, r: rr, h };
  }
}
