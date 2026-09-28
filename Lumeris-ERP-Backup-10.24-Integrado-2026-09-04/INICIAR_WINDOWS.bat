@echo off
setlocal
cd /d "%~dp0"
echo ================================================
echo  LUMERIS ERP - REACT + REALTIME
ECHO ================================================
if not exist node_modules (
  echo Instalando dependencias pela primeira vez...
  call npm install
  if errorlevel 1 goto :erro
)
echo.
echo Iniciando frontend e backend...
echo Abra http://localhost:5173
call npm run dev
exit /b
:erro
echo.
echo Falha na instalacao. Confira se Node.js LTS esta instalado.
pause
