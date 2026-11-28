@echo off
rem Lance ResoStretch depuis le code source (installe les dependances au premier lancement).
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo Installation des dependances, une seule fois...
  call npm install || exit /b 1
)
start "" "node_modules\electron\dist\electron.exe" .
