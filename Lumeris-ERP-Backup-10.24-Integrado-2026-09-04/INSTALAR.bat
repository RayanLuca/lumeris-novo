@echo off
chcp 65001 >nul
title Instalar Lumeris ERP (so precisa 1 vez)
where node >nul 2>nul || (echo Node.js 22 nao encontrado. Instale a versao LTS em https://nodejs.org & pause & exit /b 1)
cd /d "%~dp0"
node portal\preparar-env.js
cd modulo-oficial
call npm install || (echo Falha no npm install & pause & exit /b 1)
call npm run build || (echo Falha ao compilar a tela & pause & exit /b 1)
echo.
echo Pronto. Abra o arquivo .env desta pasta, confira a linha DATABASE_URL e depois use INICIAR-TUDO.bat
pause
