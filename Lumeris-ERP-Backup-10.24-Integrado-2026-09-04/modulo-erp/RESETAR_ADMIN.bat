@echo off
title Lumeris - resetar administrador
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8

set "PY="
py -3 --version >nul 2>nul && set "PY=py -3"
if not defined PY (
  python --version >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo  O Python nao foi encontrado neste computador.
  pause
  exit /b 1
)

%PY% backend\resetar_admin.py
pause
