@echo off
title ERP oficial (porta 8787)
where node >nul 2>nul || (echo Node.js nao encontrado. Rode INSTALAR.bat primeiro. & pause & exit /b 1)
if not exist "%~dp0.env" ( echo Falta o arquivo .env. Rode INSTALAR.bat primeiro. & pause & exit /b 1 )
if not exist "%~dp0modulo-oficial\dist\index.html" ( echo A tela ainda nao foi compilada. Rode INSTALAR.bat primeiro. & pause & exit /b 1 )
cd /d "%~dp0modulo-oficial"
set PORT=8787
set NODE_ENV=development
node server\index.js
if errorlevel 1 ( echo. & echo Ocorreu um erro no ERP oficial. & pause )
