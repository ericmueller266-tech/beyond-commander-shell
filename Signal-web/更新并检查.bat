@echo off
powershell.exe -STA -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-and-check.ps1"
echo.
pause
