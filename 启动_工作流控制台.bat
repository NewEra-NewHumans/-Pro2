@echo off
rem Workflow console launcher. Keep this file ASCII-only: cmd misreads UTF-8 Chinese text in .bat files.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0core\scripts\workflow_console.ps1" %*
if errorlevel 1 pause
