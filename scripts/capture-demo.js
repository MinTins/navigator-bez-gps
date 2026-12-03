#!/usr/bin/env node
/**
 * Знімає екрани демо в docs/img/: збирає застосунок, запускає його в Chrome (Playwright), проганяє симуляцію
 * руху за демо-маршрутом і зберігає зображення вкладок. Мобільний розмір вікна, карта береться з вбудованого пакета,
 * тож інтернет не потрібен.
 *
 *   npm run demo:screenshots
 *
 * Системний Chrome шукається автоматично; інший виконуваний файл можна вказати в PLAYWRIGHT_CHROME_PATH.
 */
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { build, preview } from 'vite';

const OUT = new URL('../docs/img/', import.meta.url).pathname;
const PORT = 4174;
const SETTINGS_KEY = 'navigator-bez-gps.settings.v1';

mkdirSync(OUT, { recursive: true });
await build({ logLevel: 'warn' });
const server = await preview({ preview: { port: PORT, strictPort: true, open: false } });

const launch = process.env.PLAYWRIGHT_CHROME_PATH
  ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH }
  : { channel: 'chrome' };
const browser = await chromium.launch({ ...launch, args: ['--no-sandbox'] });

try {
  const context = await browser.newContext({
    viewport: { width: 420, height: 900 },
    deviceScaleFactor: 2,
    locale: 'uk-UA',
  });
  await context.addInitScript((key) => {
    if (!localStorage.getItem(key))
      localStorage.setItem(key, JSON.stringify({ tileSource: 'pack', simSpeed: 20 }));
  }, SETTINGS_KEY);

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://localhost:${PORT}/`);
  await page.waitForFunction(() => window.navigatorApp && window.navigatorApp.holder.pack, null, {
    timeout: 30_000,
  });
  await page.waitForFunction(() => window.navigatorApp.tiles.shown);

  // Біжимо симуляцію, поки не пройдемо помітну частину маршруту (з поворотами), і ставимо на паузу.
  await page.click('#btnStart');
  await page.waitForFunction(() => window.navigatorApp.session.sDisp > 900, null, { timeout: 120_000 });
  await page.click('#btnStart');
  await page.waitForTimeout(1500);

  const shots = [
    ['nav', '01-ruh.png'],
    ['diag', '02-datchyky.png'],
    ['route', '03-marshrut.png'],
    ['set', '04-parametry.png'],
  ];
  for (const [tab, file] of shots) {
    await page.click(`.tabs button[data-tab=${tab}]`);
    await page.waitForTimeout(700);
    // кожна вкладка починається зверху (прокрутка попередньої не переноситься)
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      for (const el of document.querySelectorAll('*')) if (el.scrollTop) el.scrollTop = 0;
    });
    // на вкладці «Датчики» показуємо внутрішній стан алгоритму, а не лише доступ до сенсорів
    if (tab === 'diag')
      await page.evaluate(() => document.querySelector('#kv').scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: OUT + file });
    console.log('Збережено docs/img/' + file);
  }
  if (errors.length) throw new Error('Помилки на сторінці:\n' + errors.join('\n'));
} finally {
  await browser.close();
  server.httpServer.close();
}
