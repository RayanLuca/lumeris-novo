@echo off
title ERP Lumeris - ligar a seguranca completa
cd /d "%~dp0"
set PYTHONUTF8=1
echo.
echo  Desliga o MODO DESENVOLVIMENTO: o administrador volta a precisar do codigo do celular.
echo  O administrador atual e zerado; na proxima abertura o sistema pede para cadastra-lo de novo, com o celular.
echo  Use antes de entregar ou de subir para o servidor. Feche antes a janela preta do ERP.
echo.
set /p OK=  Para continuar, digite LIGAR e aperte Enter:
if /i not "%OK%"=="LIGAR" (
  echo  Nada foi alterado.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "$f='configuracao.json'; $c=Get-Content $f -Raw | ConvertFrom-Json; $c | Add-Member -NotePropertyName modo_desenvolvimento -NotePropertyValue $false -Force; $c | ConvertTo-Json | Set-Content -Encoding utf8 $f"
if errorlevel 1 (
  echo  Nao foi possivel alterar o configuracao.json.
  pause
  exit /b 1
)
echo ZERAR| py -3 backend\resetar_admin.py
echo.
echo  Pronto: seguranca completa ligada. Abra o INICIAR.bat e cadastre o administrador com o celular.
echo.
pause
