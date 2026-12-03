import { DEG } from '../core/math.js';

/** Курс у градусах за годинниковою від півночі з кутів DeviceOrientation (alpha, beta, gamma); для вертикально триманого телефона це напрям задньої камери, для лежачого — верхнього краю */
export function headingFromEuler(alpha, beta, gamma) {
  const a = alpha * DEG,
    b = beta * DEG,
    g = gamma * DEG;
  const cA = Math.cos(a),
    sA = Math.sin(a),
    cB = Math.cos(b),
    sB = Math.sin(b),
    cG = Math.cos(g),
    sG = Math.sin(g);
  const top = [-cB * sA, cA * cB],
    back = [-(cA * sG + cG * sA * sB), -(sA * sG - cA * cG * sB)];
  const v = Math.hypot(back[0], back[1]) > Math.hypot(top[0], top[1]) ? back : top;
  return (Math.atan2(v[0], v[1]) / DEG + 360) % 360;
}
