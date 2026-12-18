@echo off
setlocal EnableExtensions
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ensure-node.ps1" -Download -OutFile "%~dp0runtime\node-path.txt"
if errorlevel 1 (
  echo.
  pause
  exit /b 1
)
exit /b 0
