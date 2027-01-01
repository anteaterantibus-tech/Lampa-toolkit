@echo off
chcp 65001 >nul
title SourceHub Proxy
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js не найден. Установите Node.js 18+ с https://nodejs.org
  pause
  exit /b 1
)
echo Запускаю локальный прокси SourceHub...
echo Не закрывайте это окно, пока смотрите HDrezka/CDNVideoHub на ТВ.
echo.
node "%~dp0sourcehub-proxy-local.js"
echo.
echo Прокси остановлен.
pause
