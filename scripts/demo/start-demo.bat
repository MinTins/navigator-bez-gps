@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if %errorlevel%==0 (
  start "" http://localhost:8080
  node serve.mjs
  goto :eof
)
where py >nul 2>nul
if %errorlevel%==0 (
  start "" http://localhost:8080
  py -m http.server 8080 --bind 127.0.0.1 --directory app
  goto :eof
)
echo Потрібен Node.js (https://nodejs.org) або Python 3.
pause
