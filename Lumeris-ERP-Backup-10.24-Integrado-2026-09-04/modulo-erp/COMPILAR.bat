@echo off
chcp 65001 >nul
echo ==========================================================
echo  Lumeris Financeiro - compilar a tela (so precisa 1 vez)
echo  Requer Node.js instalado (https://nodejs.org - versao LTS) e internet.
echo ==========================================================
where node >nul 2>nul || (echo Node.js nao encontrado. Instale a versao LTS e rode este arquivo de novo. & pause & exit /b 1)
cd /d "%~dp0frontend"
call npm install || (echo Falha no npm install & pause & exit /b 1)
call npm run build || (echo Falha no build & pause & exit /b 1)
echo.
echo Pronto! Agora feche e abra o INICIAR.bat e aperte Ctrl+F5 no navegador.
pause
