import { fmtDist } from '../app/format.js';
import { nextTurn, turnText, turnSubtitle, turnIconSvg } from '../app/maneuvers.js';

/** Картка наступного маневру вгорі карти. Оновлює DOM лише коли змінюється маневр чи відстань. */
export class TurnCard {
  constructor({ session, root = document }) {
    this.session = session;
    this.dist = root.querySelector('#turnDist');
    this.main = root.querySelector('#turnMain');
    this.sub = root.querySelector('#turnSub');
    this.icon = root.querySelector('#turnIco');
    this.lastKey = '';
  }

  /** Забути попередній маневр (після нового маршруту чи скидання). */
  invalidate() {
    this.lastKey = '';
  }

  update() {
    const { route, sDisp } = this.session;
    const turn = nextTurn(route, sDisp);
    if (!turn) {
      this.dist.textContent = '—';
      this.main.textContent = 'Оберіть маршрут';
      this.sub.textContent = '';
      this.icon.innerHTML = '';
      this.lastKey = '';
      return;
    }
    const d = Math.max(0, turn.s - sDisp);
    const key = turn.s + '|' + turn.type;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.icon.innerHTML = turnIconSvg(turn);
      this.main.textContent = turnText(turn);
      this.sub.textContent = turnSubtitle(route, turn);
    }
    this.dist.textContent = turn.type === 'arrive' && d < 15 ? 'Фініш' : fmtDist(d);
  }
}
