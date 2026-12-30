@echo off
setlocal DisableDelayedExpansion
if not exist "%~dp0bin\waitdeck.js" (
  echo Waitdeck is incomplete. In File Explorer, choose Extract all on the ZIP.
  echo Then open Start-Waitdeck.cmd from the extracted folder.
  echo.
  echo Faltan archivos de Waitdeck. Pulsa Extraer todo en el ZIP.
  echo Abre Start-Waitdeck.cmd desde la carpeta descomprimida.
  pause
  exit /b 1
)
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
