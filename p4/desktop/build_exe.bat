@echo off
REM ── 打包成单文件 exe ─────────────────────────────────────
REM 产物：dist\大黑盒.exe（约 53 MB，双击即用，无需装 Python）
REM 依赖：pip install pywebview qrcode pillow pyinstaller
REM
REM 注意：config.json 里是登录 cookie，绝不能打进 exe。
REM      所以这里先把 client 拷到临时目录、剔掉 config.json 再打包。
setlocal
cd /d "%~dp0..\..\"
set PY=.venv\Scripts\python.exe
if not exist "%PY%" set PY=python

set STAGE=%TEMP%\heybox-build
if exist "%STAGE%" rmdir /s /q "%STAGE%"
robocopy "p4\client" "%STAGE%\client" /E /XD __pycache__ /XF config.json steam_bg_cache.json *.log >nul
robocopy "p4\desktop\icon" "%STAGE%\icon" /E >nul
if exist "%STAGE%\client\config.json" (
  echo [ERROR] config.json 仍在暂存目录，已中止（避免把登录态打进 exe）
  exit /b 1
)

"%PY%" -m PyInstaller --noconfirm --clean --onefile --windowed ^
  --name "大黑盒" ^
  --icon "p4\desktop\icon\heybox.ico" ^
  --hidden-import qrcode --collect-all qrcode ^
  --hidden-import PIL.Image ^
  --add-data "p1\xhh;xhh" ^
  --add-data "%STAGE%\client;client" ^
  --add-data "%STAGE%\icon;icon" ^
  --collect-all webview ^
  --exclude-module tkinter --exclude-module matplotlib --exclude-module mitmproxy ^
  "p4\desktop\app.py"

rmdir /s /q "%STAGE%"
echo.
echo 完成：dist\大黑盒.exe
echo 发布前请确认：exe 内不含 config.json（打包脚本已自动剔除）
