@echo off
title ERP financeiro (porta 8775)
if not exist "%~dp0.env" ( echo Falta o arquivo .env. Rode INSTALAR.bat primeiro. & pause & exit /b 1 )
cd /d "%~dp0modulo-erp"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
set "PY="
py -3 --version >nul 2>nul && set "PY=py -3"
if not defined PY ( python --version >nul 2>nul && set "PY=python" )
if not defined PY (
  echo Python nao encontrado. Instale em https://www.python.org/downloads/windows/ e marque "Add python.exe to PATH".
  pause
  exit /b 1
)
%PY% backend\main.py
if errorlevel 1 ( echo. & echo Ocorreu um erro no ERP financeiro. & pause )
