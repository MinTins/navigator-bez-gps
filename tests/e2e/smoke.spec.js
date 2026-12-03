import { test, expect } from '@playwright/test';

// Підкладка — вбудований пакет, тож тести не залежать від інтернету.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    // Початкові налаштування задаємо лише раз: скрипт виконується й після перезавантаження сторінки.
    const key = 'navigator-bez-gps.settings.v1';
    if (!localStorage.getItem(key))
      localStorage.setItem(key, JSON.stringify({ tileSource: 'pack', simSpeed: 20 }));
  });
});

async function openApp(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.waitForFunction(() => window.navigatorApp && window.navigatorApp.holder.pack, null, {
    timeout: 30_000,
  });
  return errors;
}

test('карта малюється з вбудованого пакета без помилок у консолі', async ({ page }) => {
  const errors = await openApp(page);
  await page.waitForFunction(() => window.navigatorApp.tiles.shown);
  const state = await page.evaluate(() => {
    const app = window.navigatorApp;
    return { title: app.session.route.title, source: app.tiles.src, pack: app.holder.pack.title };
  });
  expect(state.source).toBe('pack');
  expect(state.pack).toContain('Київ');
  await expect(page.locator('#turnMain')).not.toHaveText('Оберіть маршрут');
  expect(errors).toEqual([]);
});

test('симуляція рухає позицію, а помилка залишається малою', async ({ page }) => {
  const errors = await openApp(page);
  await page.click('#btnStart');
  await expect(page.locator('#btnStart')).toHaveText('Пауза');
  await page.waitForFunction(() => window.navigatorApp.session.sDisp > 100, null, { timeout: 30_000 });
  const { s, err } = await page.evaluate(() => {
    const session = window.navigatorApp.session;
    return { s: session.sDisp, err: Math.abs(session.errors.now) };
  });
  expect(s).toBeGreaterThan(100);
  expect(err).toBeLessThan(40);
  await page.click('#btnStart');
  await expect(page.locator('#btnStart')).toHaveText('Продовжити');
  expect(errors).toEqual([]);
});

test('вкладки перемикаються, а діагностика показує стан алгоритму', async ({ page }) => {
  await openApp(page);
  await page.click('#btnStart');
  await page.waitForTimeout(1500);
  for (const tab of ['route', 'diag', 'set', 'nav']) {
    await page.click(`.tabs button[data-tab=${tab}]`);
    await expect(page.locator(`#pane-${tab}`)).toBeVisible();
  }
  await page.click('.tabs button[data-tab=diag]');
  await expect(page.locator('#kv tr').first()).toBeVisible();
  await expect(page.locator('#kv')).toContainText('Ефективних частинок');
});

test('маршрут будується офлайн за координатами через вбудовану карту', async ({ page }) => {
  await openApp(page);
  await page.click('.tabs button[data-tab=route]');
  await page.fill('#pts .pt[data-role=from] input', '50.4501, 30.5234');
  await page.fill('#pts .pt[data-role=to] input', '50.4486, 30.5143');
  await page.click('#btnBuild');
  await expect(page.locator('#buildMsg')).toContainText('Готово', { timeout: 60_000 });
  const length = await page.evaluate(() => Math.round(window.navigatorApp.session.route.length));
  expect(length).toBeGreaterThan(700);
  expect(length).toBeLessThan(1100);
});

test('зміна налаштувань зберігається між перезавантаженнями', async ({ page }) => {
  await openApp(page);
  await page.click('.tabs button[data-tab=set]');
  await page.locator('#set_particles').uncheck();
  await page.reload();
  await page.waitForFunction(() => window.navigatorApp);
  const stored = await page.evaluate(
    () => JSON.parse(localStorage.getItem('navigator-bez-gps.settings.v1')).particles,
  );
  expect(stored).toBe(false);
});
