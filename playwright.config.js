import { defineConfig } from '@playwright/test';

/**
 * Наскрізні тести в справжньому браузері. Використовується встановлений у системі Google Chrome
 * (на GitHub Actions він є за замовчуванням), тому окреме завантаження браузера не потрібне.
 * Змінна PLAYWRIGHT_CHROME_PATH дозволяє вказати інший виконуваний файл.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 420, height: 900 },
    locale: 'uk-UA',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROME_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH, args: ['--no-sandbox'] }
      : { channel: 'chrome', args: ['--no-sandbox'] },
  },
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
