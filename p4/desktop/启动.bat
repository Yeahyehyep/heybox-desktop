@echo off
setlocal
set "HERE=%~dp0"
if exist "%HERE%start.ps1" (
    powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%HERE%start.ps1"
    exit /b 0
)
set "PY=%HERE%..\..\.venv\Scripts\python.exe"
if not exist "%PY%" goto nopy
"%PY%" -u "%HERE%app.py" > "%HERE%run.log" 2>&1
exit /b 0
:nopy
echo [ERROR] venv not found: %PY%
pause
exit /b 1
