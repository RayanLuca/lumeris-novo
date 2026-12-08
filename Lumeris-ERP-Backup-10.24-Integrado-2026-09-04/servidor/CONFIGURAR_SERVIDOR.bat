@echo off
title Lumeris - configurar o servidor
rem Roda o configurar_servidor.ps1 como administrador (o Windows pergunta se permite).
powershell -NoProfile -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -NoExit -File \"%~dp0configurar_servidor.ps1\" -Usuario %USERNAME%'"
