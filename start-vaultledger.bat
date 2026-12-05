@echo off
set "PATH=C:\Users\patri\AppData\Local\Programs\nodejs;%PATH%"
cd /d "%~dp0"
echo Starting VaultLedger at http://127.0.0.1:4173 ...
start "" "http://127.0.0.1:4173"
node dist\server\index.js
pause
