@echo off
title Lumeris ERP - portal (porta 8080)
where node >nul 2>nul || (echo Node.js nao encontrado. Instale a versao LTS em https://nodejs.org & pause & exit /b 1)
cd /d "%~dp0portal"
node server.js
