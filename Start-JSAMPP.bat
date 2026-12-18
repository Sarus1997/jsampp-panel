@echo off
setlocal
cd /d "%~dp0"
title JSAMPP Panel

rem ---- 1) need Node.js (only for the first-time install) ----
if exist "node_modules\electron\dist\electron.exe" goto run
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is required for the first run.
  echo  Opening https://nodejs.org  -  install the LTS version, then double-click this file again.
  echo.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)

rem ---- 2) first run: install dependencies (needs internet, a few minutes) ----
echo.
echo  First run: installing components. Please wait...
echo.
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo  Install failed. Check your internet connection and try again.
  pause
  exit /b 1
)

:run
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
exit /b 0
