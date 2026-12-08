@echo off
title Lumeris Financeiro
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8

set "PY="
py -3 --version >nul 2>nul && set "PY=py -3"
if not defined PY (
  python --version >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo.
  echo  O Python nao foi encontrado neste computador.
  echo  Vou abrir a pagina de download. Instale o Python e MARQUE a opcao
  echo  "Add python.exe to PATH" na primeira tela do instalador.
  echo  Depois, de dois cliques em INICIAR.bat de novo.
  echo.
  start "" "https://www.python.org/downloads/windows/"
  pause
  exit /b 1
)

%PY% backend\main.py
if errorlevel 1 (
  echo.
  echo  Ocorreu um erro. Tire uma foto/print desta janela e envie para o suporte.
  pause
)
