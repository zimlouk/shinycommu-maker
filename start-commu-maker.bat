@echo off
chcp 65001 >nul
setlocal
set "studio_dir=%~dp0"

where node >nul 2>&1
if errorlevel 1 goto :no_node

set "NODE_ARGS="
:parse_args
if "%~1"=="" goto :args_done
set "FIRST_CHAR=%~1"
if not "%FIRST_CHAR:~0,1%"=="-" if exist "%~1\*" (
  set "NODE_ARGS=%NODE_ARGS% --assets "%~1""
  shift
  goto :parse_args
)
set "NODE_ARGS=%NODE_ARGS% %1"
shift
goto :parse_args

:args_done
echo ============================================================
echo   シャニマスコミュ制作器 (ShinyCommu Maker)
echo   地址：http://127.0.0.1:18897/
echo   提示：关闭本窗口即可停止本地服务；也可直接把素材文件夹拖到本文件上启动
echo ============================================================
echo.

start "" /min cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:18897/"
node "%studio_dir%server.mjs"%NODE_ARGS%
if errorlevel 1 goto :run_err
exit /b 0

:no_node
echo [提示] 未检测到 Node.js，请先安装 Node.js 22 或以上版本：
echo        https://nodejs.org/
echo.
pause
exit /b 1

:run_err
echo.
echo [错误] 服务异常退出，请查看上方日志。
pause
exit /b 1
