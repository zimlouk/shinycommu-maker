@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
set "studio_dir=%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [提示] 未检测到 Node.js，请先安装 Node.js 22 或以上版本：
  echo        https://nodejs.org/
  echo.
  pause
  exit /b 1
)

set "EXTRA_ARGS="
set "FIRST_ARG=%~1"
if defined FIRST_ARG (
  if not "!FIRST_ARG:~0,1!"=="-" (
    if exist "!FIRST_ARG!\*" (
      set "EXTRA_ARGS=--assets "!FIRST_ARG!""
      shift
    )
  )
)

echo ============================================================
echo   シャニマスコミュ制作器 (ShinyCommu Maker)
echo   地址：http://127.0.0.1:18897/
echo   提示：关闭本窗口即可停止本地服务；也可直接把素材文件夹拖到本文件上启动
echo ============================================================
echo.

start "" /min cmd /c "timeout /t 2 /nobreak >nul & start "" "http://127.0.0.1:18897/""
node "%studio_dir%server.mjs" %EXTRA_ARGS% %*
if errorlevel 1 (
  echo.
  echo [错误] 服务异常退出，请查看上方日志。
  pause
)
