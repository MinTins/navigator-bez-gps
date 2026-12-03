/**
 * Мітка на карті. Їде з модельною швидкістю оцінки, а корекції (повороти, компас, перенесення гіпотез) застосовує поступово:
 * назад майже не повертається, не смикається й не зупиняється посеред дороги, поки модель рухається.
 */
export class MarkerSmoother {
  constructor(opts) {
    this.s = 0;
    this.v = 0;
    this.init = false;
    this.opts = Object.assign(
      {
        tau: 9.0,
        backBase: 0.25,
        backGain: 0.25,
        fwdK: 0.6,
        stopBack: 0.15,
        stopBackBig: 0.8,
        stopFwd: 3.0,
      },
      opts || {},
    );
  }
  snap(s) {
    this.s = s;
    this.init = true;
  }
  update(dt, dr) {
    const L = dr.route.length,
      walk = dr.cfg.mode === 'walk',
      o = this.opts;
    if (!this.init) {
      this.s = dr.sEst;
      this.init = true;
      return this.s;
    }
    dt = Math.min(dt, 0.25);
    const vb = Math.max(0, dr.vSm); // гладка швидкість моделі (не стрибки оцінки)
    const err = dr.sEst - this.s,
      ae = Math.abs(err);
    const vr = Math.max(vb, walk ? 0.4 : 0.8);
    const tau = Math.max(1.5, o.tau * (1 - Math.min(0.7, ae / 250))); // великі розбіжності долаємо швидше
    let vc = err / tau;
    if (vb < 0.3) {
      // стоїмо: назад майже не їдемо, вперед можемо підповзти
      const bl = ae > 80 ? o.stopBackBig : o.stopBack;
      vc = Math.max(-bl, Math.min(o.stopFwd, vc));
    } else {
      const back = (o.backBase + Math.min(o.backGain, ae / 500)) * vr,
        fwd = o.fwdK * vr + 1.0;
      vc = Math.max(-back, Math.min(fwd, vc));
    }
    this.s = Math.max(0, Math.min(L, this.s + (vb + vc) * dt));
    return this.s;
  }
}
