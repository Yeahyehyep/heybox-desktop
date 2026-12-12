@echo off
REM 开发用重启：先杀掉残留的 WebView2 与 python，避免旧窗口继续显示旧样式
taskkill /IM msedgewebview2.exe /F >nul 2>&1
for /f "tokens=2 delims=," %%i in ('tasklist /FI "IMAGENAME eq python.exe" /FO CSV /NH') do taskkill /PID %%~i /F >nul 2>&1
timeout /t 2 >nul
start "" "%~dp0启动.bat"
