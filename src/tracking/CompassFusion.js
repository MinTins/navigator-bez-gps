import { DEG, clamp, randn, wrap180 } from '../core/math.js';
import { HISTORY_LENGTH as HLEN } from './TrackHistory.js';

/**
 * Компас як додаткове джерело абсолютного курсу.
 *  - довіряє компасу лише доки його короткочасні зміни збігаються зі змінами гіроскопа;
 *  - вивчає зсув кріплення (телефон у тримачі рідко дивиться точно вперед) на довгих прямих ділянках;
 *  - м'яко зважує частинки за збігом курсу;
 *  - якщо «форма» курсу за ~10 с стійко краще збігається з іншою ділянкою маршруту, переносить туди частину гіпотез.
 * Тримає посилання на DeadReckoner (`dr`) лише для читання спільного стану.
 */
export class CompassFusion {
  /**
   * @param {import('./DeadReckoner.js').DeadReckoner} dr
   * @param {object} cfg
   */
  constructor(dr, cfg) {
    this.dr = dr;
    this.cfg = cfg;
    this.state = {
      init: false,
      t: -100,
      cx: 0,
      sx: 0,
      c2x: 0,
      c2s: 0,
      hs: 0,
      raw: 0,
      stab: 1,
      trust: 1,
      err: 0,
      off: 0,
      offKnown: false,
      offN: 0,
      offX: 0,
      offY: 0,
      offW: 0,
      persist: 0,
      lastReloc: -100,
      relocs: 0,
      diff: 0,
      active: false,
      event: null,
      blockUntil: -1,
      relocTimes: [],
      candN: 0,
      candRel: 0,
      curCost: 0,
      bestCost: 0,
      resets: 0,
    };
  }

  /** Забути вивчений зсув кріплення (після ручного виправлення позиції) */
  resetOffset() {
    const c = this.state;
    c.offKnown = false;
    c.offN = 0;
    c.offX = c.offY = c.offW = 0;
    c.persist = 0;
  }

  /** Абсолютний курс пристрою, ° за годинниковою від півночі (магнітної) */
  onCompass(t, h) {
    const c = this.state;
    if (!isFinite(h)) return;
    const dt = c.init ? Math.max(0.001, Math.min(1, t - c.t)) : 1;
    const a1 = 1 - Math.exp(-dt / 1.2),
      a2 = 1 - Math.exp(-dt / 6),
      r = h * DEG;
    if (!c.init) {
      c.cx = Math.cos(r);
      c.sx = Math.sin(r);
      c.c2x = c.cx;
      c.c2s = c.sx;
      c.init = true;
    } else {
      c.cx += (Math.cos(r) - c.cx) * a1;
      c.sx += (Math.sin(r) - c.sx) * a1;
      c.c2x += (Math.cos(r) - c.c2x) * a2;
      c.c2s += (Math.sin(r) - c.c2s) * a2;
    }
    c.hs = (Math.atan2(c.sx, c.cx) / DEG + 360) % 360;
    c.stab = Math.hypot(c.c2x, c.c2s); // 1 — курс стійкий, →0 — «блукає»
    c.raw = h;
    c.t = t;
  }
  get fresh() {
    return this.state.init && this.dr.lastT - this.state.t < 2.5;
  }

  /** Щосекунди: довіра до компаса, зсув кріплення, м'яка вага та, за стійкої розбіжності, перенесення гіпотез */
  step(t) {
    const c = this.state,
      cfg = this.cfg,
      dr = this.dr,
      route = dr.route;
    c.active = false;
    if (!cfg.compass || !this.fresh) return;
    const hs = c.hs;
    dr.history.compass[dr.history.slot] = hs;
    const W = 3,
      old = (dr.history.slot - W + HLEN * 4) % HLEN;
    if (dr.marks > W) {
      // довіра: коротко-часові зміни компаса мають збігатися зі змінами гіроскопа
      const dh = wrap180(hs - dr.history.compass[old]),
        dpsi = dr.orient.psi - dr.history.psi[old];
      const dInst = Math.abs(wrap180(dh - dpsi));
      c.err += (dInst - c.err) * 0.2;
      if (dInst > 45 && c.offKnown) {
        // різкий стрибок: змінилось кріплення чи збій. Зсув вивчаємо заново
        c.offKnown = false;
        c.offN = 0;
        c.offX = c.offY = c.offW = 0;
        c.candN = 0;
        c.blockUntil = t + 12;
        c.resets++;
      }
    }
    c.trust = Math.exp(-Math.pow(c.err / 28, 2));
    const straight = Math.abs(dr.orient.yawRate) < 6;
    const th = route.bearingAt(dr.cloud.sEst);
    // зсув «компас − маршрут»: прямі й спокійні ділянки дають повну вагу, повороти малу (запізнення компаса на протилежних поворотах скасовується)
    const L = route.length;
    const routeStraight =
      Math.abs(
        wrap180(
          route.bearingAt(Math.min(L, dr.cloud.sEst + 20)) - route.bearingAt(Math.max(0, dr.cloud.sEst - 20)),
        ),
      ) < 8;
    const o3 = (dr.history.slot - 3 + HLEN * 4) % HLEN,
      o6 = (dr.history.slot - 6 + HLEN * 4) % HLEN;
    const calm =
      straight &&
      routeStraight &&
      c.stab > 0.92 &&
      dr.marks > 6 &&
      Math.abs(wrap180(hs - dr.history.compass[o3])) < 7 &&
      Math.abs(dr.orient.psi - dr.history.psi[o3]) < 6 &&
      Math.abs(dr.orient.psi - dr.history.psi[o6]) < 10;
    // розкид курсу маршруту по хмарі гіпотез: якщо він малий, зсув можна вивчати, навіть коли позиція невизначена (довга пряма)
    {
      let cx = 0,
        sx = 0;
      const { s: sp, w: wp, N: Np } = dr.cloud;
      for (let i = 0; i < Np; i += 4) {
        const th = route.thetaAt(sp[i]) * DEG;
        cx += wp[i] * Math.cos(th);
        sx += wp[i] * Math.sin(th);
      }
      let ws = 0;
      for (let i = 0; i < Np; i += 4) ws += wp[i];
      const R = Math.hypot(cx, sx) / Math.max(1e-9, ws);
      c.bearSpread = Math.sqrt(Math.max(0, 2 * (1 - Math.min(1, R)))) / DEG;
    }
    if (dr.motion.moving && c.stab > 0.8 && c.bearSpread < 8 && dr.cloud.sEst > 15) {
      const wgt = calm ? 1 : Math.abs(dr.orient.yawRate) < 12 ? 0.2 : 0;
      if (wgt > 0) {
        const d = wrap180(hs - th);
        if (!c.offKnown) {
          const dec = 0.985;
          c.offX = c.offX * dec + wgt * Math.cos(d * DEG);
          c.offY = c.offY * dec + wgt * Math.sin(d * DEG);
          c.offW = c.offW * dec + wgt;
          c.off = Math.atan2(c.offY, c.offX) / DEG;
          if (c.offW >= 5 && Math.hypot(c.offX, c.offY) / c.offW > 0.9) c.offKnown = true;
        } else if (Math.abs(wrap180(d - c.off)) < 30) {
          c.off += wrap180(d - c.off) * (1 - Math.exp(-wgt / 45));
        }
      }
    }
    if (!c.offKnown) return;
    c.active = true;
    const hc = hs - c.off; // курс, очікуваний від маршруту
    if (dr.motion.moving && straight && c.trust > 0.2 && c.stab > 0.7) {
      const sig = cfg.compassSigma,
        temper = cfg.compassTemper * c.trust * c.stab,
        { s, w, N } = dr.cloud;
      let sum = 0;
      for (let i = 0; i < N; i++) {
        const e = wrap180(hc - route.thetaAt(s[i])) / sig;
        w[i] *= Math.pow(0.8 * Math.exp(-0.5 * e * e) + 0.2, temper);
        sum += w[i];
      }
      dr.cloud.normalize(sum);
      dr.cloud.estimate();
    }
    c.diff = wrap180(hc - route.bearingAt(dr.cloud.sEst));
    if (dr.motion.moving && c.trust > 0.2 && c.stab > 0.5 && dr.marks > 10) this.#candidate(t);
    else {
      c.candN = 0;
    }
  }

  /** Вартість позиції s0: розбіжність між історією курсу компаса й курсом маршруту, яким ми б ішли до s0 (форма, а не одне значення) */
  #cost(s0, H, v) {
    const dr = this.dr,
      route = dr.route,
      off = this.state.off;
    let sum = 0;
    for (let j = 0; j <= H; j++) {
      const hh = dr.history.compass[(dr.history.slot - j + HLEN * 4) % HLEN];
      sum += Math.abs(wrap180(hh - off - route.bearingAt(Math.max(0, s0 - j * v))));
    }
    return sum / (H + 1);
  }

  /** Шукаємо ділянку, курсова «форма» якої за ~10 с збігається з компасом краще, ніж у поточній оцінці. Якщо той самий кандидат стійко кращий, переносимо гіпотези */
  #candidate(t) {
    const c = this.state,
      dr = this.dr,
      route = dr.route,
      L = route.length,
      sE = dr.cloud.sEst,
      N = dr.cloud.N;
    const H = Math.min(10, dr.marks - 2),
      v = Math.max(0.8, dr.vEma || dr.vAvg);
    const cur = this.#cost(sE, H, v);
    let best = null;
    for (let s0 = Math.max(0, sE - 400); s0 <= Math.min(L, sE + 600); s0 += 5) {
      const cost = this.#cost(s0, H, v) + (3 * Math.abs(s0 - sE)) / 100; // 3° штрафу на 100 м віддалі від оцінки
      if (!best || cost < best.cost) best = { s: s0, cost };
    }
    const better =
      best &&
      Math.abs(best.s - sE) >= 30 &&
      best.cost < (this.cfg.compassMaxCost || 22) &&
      cur - best.cost > (this.cfg.compassGain || 16);
    c.curCost = cur;
    c.bestCost = best ? best.cost : 0;
    const fitsGyro = dr.turnLikelihood.residual < 18 && t - dr.turnLikelihood.residualAt < 60; // поточна позиція добре пояснює повороти гіроскопа
    if (!better || t < c.blockUntil || (fitsGyro && cur - best.cost < 35)) {
      c.candN = Math.max(0, (c.candN || 0) - 1);
      return;
    }
    const rel = best.s - sE;
    if (c.candN > 0 && Math.abs(rel - c.candRel) < 45) {
      c.candN++;
      c.candRel += (rel - c.candRel) * 0.3;
    } else {
      c.candN = 1;
      c.candRel = rel;
    }
    if (c.candN < this.cfg.compassPersist || t - c.lastReloc < 25) return;
    // перенесення: найнижчі за вагою гіпотези стають у знайденій позиції
    const idx = Array.from({ length: N }, (_, i) => i).sort((a, b) => dr.cloud.w[a] - dr.cloud.w[b]);
    const M = Math.round(this.cfg.compassInject * N),
      target = sE + c.candRel;
    for (let j = 0; j < M; j++) {
      const i = idx[j],
        src = idx[N - 1 - Math.floor(dr.rng() * Math.max(1, N - M))];
      dr.cloud.s[i] = clamp(target + randn(dr.rng) * 6, 0, L);
      dr.cloud.k[i] = dr.cloud.k[src];
      dr.cloud.e[i] = dr.cloud.e[src];
      dr.cloud.w[i] = 1.5 / N;
      for (let h = 0; h < HLEN; h++) {
        const age = (dr.history.slot - h + HLEN * 4) % HLEN;
        dr.history.particles[i * HLEN + h] = Math.max(0, dr.cloud.s[i] - age * v);
      }
    }
    // знайдена ділянка стійко кращо пояснює компас: надаємо їй більшість маси, щоб позначка справді перемістилась, а не зависла посередині
    const inj = new Uint8Array(N);
    for (let j = 0; j < M; j++) inj[idx[j]] = 1;
    let oldSum = 0;
    for (let i = 0; i < N; i++) if (!inj[i]) oldSum += dr.cloud.w[i];
    const fOld = 0.3 / Math.max(1e-12, oldSum);
    for (let i = 0; i < N; i++) dr.cloud.w[i] = inj[i] ? 0.7 / M : dr.cloud.w[i] * fOld;
    c.lastReloc = t;
    c.relocs++;
    c.candN = 0;
    c.event = { t, from: sE, to: target };
    c.relocTimes = c.relocTimes.filter((x) => t - x < 120);
    c.relocTimes.push(t);
    if (c.relocTimes.length > 2) {
      c.offKnown = false;
      c.offN = 0;
      c.offX = c.offY = c.offW = 0;
      c.blockUntil = t + 60;
      c.relocTimes = [];
      c.resets++;
    } // занадто часто: компас бреше
    dr.cloud.estimate();
  }
}
