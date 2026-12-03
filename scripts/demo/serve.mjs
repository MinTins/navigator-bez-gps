#!/usr/bin/env node
/**
 * Мінімальний статичний сервер для демо-пакета: віддає теку app/ на http://localhost:8080.
 * Без залежностей, потрібен лише Node.js 18+. Порт змінюється змінною PORT.
 * Слухає тільки 127.0.0.1: на localhost браузер дозволяє датчики руху, а ззовні сервер недоступний.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('./app/', import.meta.url)));
const PORT = Number(process.env.PORT) || 8080;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.map': 'application/json',
  '.gz': 'application/gzip',
};

const server = createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = resolve(join(ROOT, normalize(path)));
    if (!file.startsWith(ROOT + sep)) {
      res.writeHead(403).end('Заборонено');
      return;
    }
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(data);
  } catch {
    res.writeHead(404).end('Не знайдено');
  }
});

server.on('error', (err) => {
  console.error(
    err.code === 'EADDRINUSE'
      ? `Порт ${PORT} зайнятий. Запустіть із іншим портом: PORT=8081 node serve.mjs`
      : err.message,
  );
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Демо «Навігатор без GPS»: http://localhost:${PORT}`);
  console.log('Щоб зупинити сервер, натисніть Ctrl+C.');
});
