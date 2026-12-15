@echo off
title Lumeris ERP - Aplicacao 3
cd /d "%~dp0backend"
if not exist target\lumeris-erp.jar (
  echo.
  echo  O servidor ainda nao foi compilado. Veja o LEIA-ME.md ^(mvn package^).
  pause
  exit /b 1
)
if not defined LUMERIS_DB_URL set "LUMERIS_DB_URL=jdbc:postgresql://localhost:5433/lumeris_app3?stringtype=unspecified"
if not defined LUMERIS_DB_SENHA set /p "LUMERIS_DB_SENHA=Senha do PostgreSQL: "
if not defined LUMERIS_DADOS set "LUMERIS_DADOS=%~dp0dados"
start "" http://localhost:8790
java -jar target\lumeris-erp.jar
if errorlevel 1 (
  echo.
  echo  Ocorreu um erro. Tire um print desta janela e envie para o suporte.
  pause
)
