@echo off
setlocal DisableDelayedExpansion
for %%N in (node.exe) do set "runtime=%%~$PATH:N"
if not defined runtime (
  echo Waitdeck requires Node.js 22.15+
  pause
  exit /b 1
)
"%runtime%" "%~dp0bin\waitdeck.js" --start --port 0
if errorlevel 1 (
  pause
  exit /b 1
)
exit /b 0
