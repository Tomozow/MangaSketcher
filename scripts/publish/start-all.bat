@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

if /I not "%~1"=="__run" (
  wscript //nologo "%~dp0MangaSketcher.vbs"
  exit /b 0
)

set "NODE_PATH_FILE=%~dp0runtime\node-path.txt"
if exist "%NODE_PATH_FILE%" del /q "%NODE_PATH_FILE%" >nul 2>&1

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0ensure-node.ps1" -Probe -OutFile "%NODE_PATH_FILE%"
if not exist "%NODE_PATH_FILE%" (
  start "MangaSketcher - Node.js" /wait cmd /c call "%~dp0download-node.bat"
)

set "NODE_EXE="
if exist "%NODE_PATH_FILE%" (
  set /p NODE_EXE=<"%NODE_PATH_FILE%"
)
if not defined NODE_EXE exit /b 1
if not exist "%NODE_EXE%" (
  start "" cmd /c "echo Node.js を準備できませんでした。& echo.& pause"
  exit /b 1
)

for %%I in ("%NODE_EXE%") do set "NODE_DIR=%%~dpI"
set "PATH=%NODE_DIR%;%PATH%"

if not exist "out\index.html" (
  start "" cmd /c "echo out\index.html is missing. This publish folder is incomplete.& echo.& pause"
  exit /b 1
)

for %%P in (3001 3002 3443 13443) do (
  for /f "tokens=*" %%L in ('netstat -ano ^| findstr /C:":%%P " ^| findstr "LISTENING"') do (
    set "KILL_PID="
    for %%X in (%%L) do set "KILL_PID=%%X"
    taskkill /F /PID !KILL_PID! >nul 2>&1
  )
)

set /a WAITED=0
:wait_lan_free
set "BUSY="
for %%P in (3001 3002 3443 13443) do (
  netstat -ano | findstr /C:":%%P " | findstr "LISTENING" >nul
  if not errorlevel 1 set "BUSY=1"
)
if defined BUSY (
  if !WAITED! geq 30 (
    start "" cmd /c "echo Timed out waiting for ports 3001/3002/3443/13443 to be free.& echo.& pause"
    exit /b 1
  )
  timeout /t 1 /nobreak >nul
  set /a WAITED+=1
  goto wait_lan_free
)

"%NODE_EXE%" scripts/static-host/start.mjs --lan --chrome
endlocal
