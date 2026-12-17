@echo off
cd /d "%~dp0"
if not exist "%~dp0scripts\launcher.ps1" (
  echo Missing scripts\launcher.ps1
  pause
  exit /b 1
)
rem Windows PowerShell 5.1: read UTF-8 explicitly and preserve PSScriptRoot.
start "MangaSketcherLauncher" powershell.exe -NoProfile -NoLogo -STA -ExecutionPolicy Bypass -Command "$path = (Resolve-Path -LiteralPath 'scripts\launcher.ps1').Path; $ast = [Management.Automation.Language.Parser]::ParseInput([IO.File]::ReadAllText($path), $path, [ref]$null, [ref]$null); & $ast.GetScriptBlock()"
if errorlevel 1 (
  echo Failed to start powershell.exe
  pause
  exit /b 1
)
