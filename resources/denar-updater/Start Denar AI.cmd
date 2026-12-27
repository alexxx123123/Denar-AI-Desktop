@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0resources\denar-updater\Start-Denar.ps1"
if errorlevel 1 (
  echo.
  echo Denar could not start. See the diagnostic above.
  pause
  exit /b 1
)
exit /b 0
