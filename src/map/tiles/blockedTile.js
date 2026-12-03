/**
 * Чи схоже зображення на заглушку «Access blocked»: щонайменше 60% чисто білого й понад 3% чорного (текст, смуги).
 * Калібровано на справжній заглушці OSM і 84 справжніх плитках чотирьох джерел: у справжніх білого не більше 42%.
 */
export function looksBlocked(image, canvas) {
  try {
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, 256, 256);
    const d = ctx.getImageData(0, 0, 256, 256).data;
    return isBlockedPixels(d);
  } catch {
    return false; // CORS не дозволяє читати піксели: не можемо перевірити
  }
}

/** Та сама перевірка над масивом RGBA (окремо від canvas, щоб її можна було тестувати). */
export function isBlockedPixels(d) {
  let white = 0;
  let dark = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    if (r >= 250 && g >= 250 && b >= 250) white++;
    else if (r < 90 && g < 90 && b < 90) dark++;
  }
  const total = d.length / 4;
  return white / total > 0.6 && dark / total > 0.03;
}
