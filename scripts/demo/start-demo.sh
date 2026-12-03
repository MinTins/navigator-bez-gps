#!/bin/sh
# Запуск демо «Навігатор без GPS» на Linux і macOS. Потрібен Node.js 18+ або Python 3.
cd "$(dirname "$0")" || exit 1
URL="http://localhost:8080"
open_browser() {
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 &
  elif command -v open >/dev/null 2>&1; then open "$URL" >/dev/null 2>&1 &
  fi
}
if command -v node >/dev/null 2>&1; then
  open_browser
  exec node serve.mjs
elif command -v python3 >/dev/null 2>&1; then
  open_browser
  echo "Демо «Навігатор без GPS»: $URL (Ctrl+C — зупинити)"
  exec python3 -m http.server 8080 --bind 127.0.0.1 --directory app
else
  echo "Потрібен Node.js (https://nodejs.org) або Python 3." >&2
  exit 1
fi
