@echo off
cd /d %~dp0
echo Instalando dependencias do Lumeris ERP...
call npm install
if errorlevel 1 goto erro
echo.
echo Iniciando API e frontend...
call npm run dev
goto fim
:erro
echo Falha ao instalar dependencias. Confirme Node.js 20 ou superior.
pause
:fim
