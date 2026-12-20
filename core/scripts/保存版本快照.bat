@echo off
rem Create a local git repository for the workflow rules and code. ASCII-only on purpose.
rem Needs Git for Windows: https://git-scm.com/download/win
cd /d "%~dp0..\.."
where git >nul 2>nul
if errorlevel 1 (
  echo Git is not installed. Install Git for Windows from https://git-scm.com/download/win and run this again.
  pause
  exit /b 1
)
if not exist ".git" (
  git init
  git config core.quotepath false
)
git config user.name >nul 2>nul || git config user.name "workflow"
git config user.email >nul 2>nul || git config user.email "workflow@localhost"
git add -A
git commit -m "snapshot %date% %time%"
echo.
echo Done. Every time you run this file, a new snapshot of rules and code is saved.
echo Show history: git log --oneline     Undo a file: git checkout -- ^<file^>
pause
