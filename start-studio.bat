@echo off
setlocal
set "studio_dir=%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 or later is required.
  pause
  exit /b 1
)
echo ShinyColors Studio  http://127.0.0.1:18897/
node "%studio_dir%server.mjs" %*
if errorlevel 1 pause
