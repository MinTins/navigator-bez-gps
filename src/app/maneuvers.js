import { fmtLen } from './format.js';

/** Найближчий маневр попереду (поточна позиція s, м від старту); після останнього повертає фініш. */
export function nextTurn(route, s) {
  if (!route) return null;
  for (const t of route.turns) if (t.s > s + 4) return t;
  return route.turns[route.turns.length - 1];
}

/** Текст маневру українською. */
export function turnText(t) {
  if (!t) return '';
  if (t.type === 'arrive') return 'Ви прибули в пункт призначення';
  if (t.type === 'via') return 'Проміжна зупинка';
  if (t.type === 'exit roundabout' || t.type === 'exit rotary') return 'З’їзд з кільця';
  if (/roundabout|rotary/.test(t.type)) return 'На кільці';
  if (t.type === 'fork') return t.angle < 0 ? 'Тримайтеся лівіше' : 'Тримайтеся правіше';
  if (t.type === 'on ramp' || t.type === 'off ramp') return 'З’їзд';
  const a = t.angle;
  const ab = Math.abs(a);
  if (ab >= 150) return 'Розворот';
  if (ab >= 110) return a > 0 ? 'Різко праворуч' : 'Різко ліворуч';
  if (ab >= 60) return a > 0 ? 'Праворуч' : 'Ліворуч';
  if (ab >= 20) return a > 0 ? 'Трохи праворуч' : 'Трохи ліворуч';
  return 'Прямо';
}

/** Другий рядок картки маневру: назва вулиці або «Далі: …». */
export function turnSubtitle(route, t) {
  if (t.name) return t.name;
  const after = route.turns[route.turns.indexOf(t) + 1];
  return after ? `Далі: ${turnText(after).toLowerCase()} через ${fmtLen(Math.max(0, after.s - t.s))}` : '';
}

/** Вміст SVG-піктограми маневру (viewBox 0 0 48 48). */
export function turnIconSvg(t) {
  if (!t) return '';
  const stroke =
    'stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" fill="none"';
  if (t.type === 'arrive' || t.type === 'via') {
    return `<path d="M24 42s-12-10.5-12-20a12 12 0 0 1 24 0c0 9.5-12 20-12 20z" ${stroke}/><circle cx="24" cy="22" r="4" fill="currentColor"/>`;
  }
  if (Math.abs(t.angle) >= 150) {
    const m = t.angle >= 0 ? 1 : -1;
    return `<path d="M${24 - 9 * m} 44V20a9 9 0 0 1 ${18 * m} 0V30M${24 + 9 * m - 6 * m} 25l${6 * m} 7 ${6 * m}-7" ${stroke}/>`;
  }
  const a = (t.angle * Math.PI) / 180;
  const cx = 24;
  const cy = 27;
  const len = 17;
  const ex = cx + len * Math.sin(a);
  const ey = cy - len * Math.cos(a);
  const bx = -Math.sin(a);
  const by = Math.cos(a);
  const head = 9;
  const rot = (x, y, f) => [x * Math.cos(f) - y * Math.sin(f), x * Math.sin(f) + y * Math.cos(f)];
  const h1 = rot(bx, by, 0.62);
  const h2 = rot(bx, by, -0.62);
  const p = (v) => v.toFixed(1);
  return (
    `<path d="M24 45V${cy}L${p(ex)} ${p(ey)}M${p(ex + h1[0] * head)} ${p(ey + h1[1] * head)}` +
    `L${p(ex)} ${p(ey)}L${p(ex + h2[0] * head)} ${p(ey + h2[1] * head)}" ${stroke}/>`
  );
}
