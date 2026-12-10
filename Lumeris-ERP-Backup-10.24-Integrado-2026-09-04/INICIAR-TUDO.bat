@echo off
cd /d "%~dp0"
start "ERP oficial" "%~dp0INICIAR-OFICIAL.bat"
start "ERP financeiro" "%~dp0INICIAR-ERP.bat"
start "Portal" "%~dp0INICIAR-PORTAL.bat"
timeout /t 7 /nobreak >nul
start "" "http://localhost:8080"
