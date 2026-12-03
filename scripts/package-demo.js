#!/usr/bin/env node
/**
 * Збирає демо-пакет у release/navigator-bez-gps-demo/: зібраний застосунок, локальний сервер із скриптами запуску,
 * інструкція й знімки екрана. Архів із цієї теки створює workflow «Демо до релізу» (або `zip -r` вручну).
 *
 *   npm run demo:package
 */
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { build } from 'vite';

const root = new URL('../', import.meta.url).pathname;
const out = root + 'release/navigator-bez-gps-demo/';

await build({ logLevel: 'warn' });

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(root + 'dist', out + 'app', { recursive: true });
cpSync(root + 'scripts/demo', out, { recursive: true });
if (existsSync(root + 'docs/img')) cpSync(root + 'docs/img', out + 'screenshots', { recursive: true });

const files = readdirSync(out);
console.log('Демо-пакет зібрано в release/navigator-bez-gps-demo/:', files.join(', '));
