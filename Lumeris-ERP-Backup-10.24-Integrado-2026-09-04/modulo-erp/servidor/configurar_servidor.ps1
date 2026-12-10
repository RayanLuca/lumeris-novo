# Lumeris - configuração única do SERVIDOR (27/11/2026). Rodar NO SERVIDOR, como administrador, pelo CONFIGURAR_SERVIDOR.bat.
#
# O que faz (nada é baixado da internet além do recurso OpenSSH do próprio Windows):
#  1. liga o OpenSSH Server do Windows, só com chave (sem senha), para o notebook publicar versões novas;
#  2. libera a porta 22 SÓ para a VPN (Tailscale, 100.64.0.0/10) e tira a regra padrão que libera para qualquer rede;
#  3. guarda a chave pública do notebook (arquivo chave_notebook.pub nesta pasta);
#  4. cria a tarefa "Lumeris" no Agendador: sobe o sistema sem janela quando o usuário entra no Windows e reinicia se cair;
#  5. impede o computador de suspender ou hibernar;
#  6. no configuracao.json, desliga a abertura do navegador (ninguém olha a tela do servidor).
# Não mexe no banco, nas senhas do Lumeris, no BitLocker nem na entrada automática do Windows (passos manuais, no fim).
param([string]$Usuario = $env:USERNAME)
$ErrorActionPreference = "Stop"
$pasta = Split-Path -Parent $PSScriptRoot            # pasta lumeris-financeiro
function Passo($t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Yellow }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host "Rode pelo CONFIGURAR_SERVIDOR.bat (ele pede para rodar como administrador)." -ForegroundColor Red; exit 1 }
if (-not (Test-Path (Join-Path $pasta "backend\main.py"))) { Write-Host "Esta pasta 'servidor' precisa estar dentro da pasta lumeris-financeiro." -ForegroundColor Red; exit 1 }
$chaveArq = Join-Path $PSScriptRoot "chave_notebook.pub"
if (-not (Test-Path $chaveArq)) {
    Write-Host "Falta o arquivo chave_notebook.pub nesta pasta. No notebook, rode o PUBLICAR uma vez: ele cria a chave e" -ForegroundColor Red
    Write-Host "mostra onde está o arquivo .pub. Copie esse arquivo para esta pasta com o nome chave_notebook.pub." -ForegroundColor Red
    exit 1
}
$chave = (Get-Content $chaveArq -Raw).Trim()
if ($chave -notmatch '^ssh-ed25519 [A-Za-z0-9+/=]+( .*)?$') { Write-Host "chave_notebook.pub não parece uma chave pública ed25519." -ForegroundColor Red; exit 1 }

Passo "1. OpenSSH Server (recurso do Windows)"
$cap = Get-WindowsCapability -Online -Name "OpenSSH.Server*"
if ($cap.State -ne "Installed") { Add-WindowsCapability -Online -Name $cap.Name | Out-Null }
Set-Service -Name sshd -StartupType Automatic
Start-Service sshd
$cfg = "$env:ProgramData\ssh\sshd_config"
$txt = Get-Content $cfg -Raw
foreach ($par in @(@("PasswordAuthentication", "no"), @("PubkeyAuthentication", "yes"), @("PermitEmptyPasswords", "no"))) {
    $re = "(?m)^\s*#?\s*$($par[0])\s+.*$"
    if ($txt -match $re) { $txt = [regex]::Replace($txt, $re, "$($par[0]) $($par[1])") } else { $txt = "$($par[0]) $($par[1])`r`n" + $txt }
}
Set-Content -Path $cfg -Value $txt -Encoding ascii
Write-Host "   Entrada só com chave (senha desligada)."

Passo "2. Chave do notebook"
$ehAdmin = (Get-LocalGroupMember -Group "Administradores" -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*\$Usuario" }) -or
           (Get-LocalGroupMember -Group "Administrators" -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*\$Usuario" })
if ($ehAdmin) {
    $ak = "$env:ProgramData\ssh\administrators_authorized_keys"
    Set-Content -Path $ak -Value $chave -Encoding ascii
    icacls $ak /inheritance:r /grant "*S-1-5-32-544:F" /grant "SYSTEM:F" | Out-Null     # só Administradores e SYSTEM
} else {
    $dir = "C:\Users\$Usuario\.ssh"
    New-Item -ItemType Directory -Force $dir | Out-Null
    $ak = Join-Path $dir "authorized_keys"
    Set-Content -Path $ak -Value $chave -Encoding ascii
    icacls $ak /inheritance:r /grant "${Usuario}:F" /grant "SYSTEM:F" | Out-Null
}
Restart-Service sshd
Write-Host "   Chave guardada em $ak"

Passo "3. Firewall: porta 22 só pela VPN"
Get-NetFirewallRule -Name "OpenSSH-Server-In-TCP" -ErrorAction SilentlyContinue | Disable-NetFirewallRule
Get-NetFirewallRule -DisplayName "Lumeris SSH (so VPN)" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName "Lumeris SSH (so VPN)" -Direction Inbound -Protocol TCP -LocalPort 22 -RemoteAddress 100.64.0.0/10 -Action Allow | Out-Null
Write-Host "   Regra padrão do OpenSSH desligada; porta 22 aceita só 100.64.0.0/10 (Tailscale)."

Passo "4. Tarefa 'Lumeris' (sobe sem janela ao entrar no Windows)"
$pyw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $pyw) { $pyw = (Get-Command pyw.exe -ErrorAction SilentlyContinue).Source }
if (-not $pyw) { Write-Host "   Python não encontrado (pythonw.exe). Instale o Python com 'Add python.exe to PATH'." -ForegroundColor Red; exit 1 }
$argumentos = if ($pyw -like "*pyw.exe") { "-3 -X utf8 `"$pasta\backend\main.py`"" } else { "-X utf8 `"$pasta\backend\main.py`"" }
$acao = New-ScheduledTaskAction -Execute $pyw -Argument $argumentos -WorkingDirectory $pasta
$gat = New-ScheduledTaskTrigger -AtLogOn -User "$env:COMPUTERNAME\$Usuario"
$conf = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
$quem = New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\$Usuario" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName "Lumeris" -Action $acao -Trigger $gat -Settings $conf -Principal $quem -Force | Out-Null
Write-Host "   Tarefa criada: roda como $Usuario, na sessão dele (vê o Google Drive e as senhas guardadas)."

Passo "5. Energia: nunca suspender nem hibernar"
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
powercfg /hibernate off 2>$null

Passo "6. Navegador desligado no servidor"
$cj = Join-Path $pasta "configuracao.json"
$j = if (Test-Path $cj) { Get-Content $cj -Raw | ConvertFrom-Json } else { [pscustomobject]@{} }
$j | Add-Member -NotePropertyName abrir_navegador -NotePropertyValue $false -Force
$j | ConvertTo-Json -Depth 10 | Set-Content $cj -Encoding utf8

Write-Host ""
Write-Host "PRONTO. Falta fazer à mão neste servidor:" -ForegroundColor Green
Write-Host " a) Feche a janela preta do Lumeris, se estiver aberta, e rode:  schtasks /Run /TN Lumeris"
Write-Host "    Confira no navegador deste servidor: http://localhost:8765  (as mensagens ficam em dados\logs\lumeris.log)"
Write-Host " b) Instale o Tailscale, entre com a conta da empresa e aprove este aparelho no painel. Anote o nome dele."
Write-Host " c) Entrada automática do Windows para $Usuario (netplwiz) e BitLocker ligado (ver SERVIDOR_INTERNO.md)."
Write-Host " d) No notebook, preencha o publicar.json com o nome do servidor na VPN, o usuário '$Usuario' e a pasta:"
Write-Host "    $pasta"
