# Lumeris - atualiza o programa NO SERVIDOR (27/11/2026). Chamado pelo PUBLICAR do notebook, pela VPN (SSH com chave).
#
# Ordem: para o sistema -> cópia de segurança do banco -> guarda a versão atual em ..\lumeris-versoes -> troca só o
# programa (backend, web, vendor, servidor e os .bat) -> sobe de novo -> confere a versão no /api/ping.
# Se a versão nova não subir, volta sozinho para a anterior. NUNCA mexe em dados, backups, logs nem configuracao.json.
#   -Voltar      volta para a última versão guardada (ou -Para <nome da pasta em lumeris-versoes>)
#   -SemTarefa   não para nem sobe a tarefa (teste num computador que não é o servidor)
param([string]$Pacote, [string]$Versao, [switch]$Voltar, [string]$Para, [switch]$SemTarefa, [string]$Pasta)
$ErrorActionPreference = "Stop"
if (-not $Pasta) { $Pasta = Split-Path -Parent $PSScriptRoot }
$Pasta = (Resolve-Path $Pasta).Path
$versoes = Join-Path (Split-Path -Parent $Pasta) "lumeris-versoes"
$PROGRAMA_DIRS = @("backend", "web", "vendor", "servidor")
$PROGRAMA_ARQS = @("INICIAR.bat", "RESETAR_ADMIN.bat")
$PORTA = 8765
try { $c = Get-Content (Join-Path $Pasta "configuracao.json") -Raw | ConvertFrom-Json; if ($c.porta) { $PORTA = [int]$c.porta } } catch { }
function Diz($t) { Write-Host "[servidor] $t" }

function Versao-Atual {
    $m = Select-String -Path (Join-Path $Pasta "backend\lumeris\server.py") -Pattern '^VERSION = "([^"]+)"' | Select-Object -First 1
    if ($m) { $m.Matches[0].Groups[1].Value } else { "desconhecida" }
}

function Ping {
    try { (Invoke-RestMethod -Uri "http://127.0.0.1:$PORTA/api/ping" -TimeoutSec 3).versao } catch { $null }
}

function Parar {
    if ($SemTarefa) { return }
    cmd /c "schtasks /End /TN Lumeris >nul 2>nul"
    $alvo = (Join-Path $Pasta "backend\main.py")
    for ($i = 0; $i -lt 30; $i++) {
        $proc = Get-CimInstance Win32_Process -Filter "Name like 'python%'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($alvo) }
        if (-not $proc -and -not (Ping)) { return }
        if ($i -eq 10) { $proc | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }
        Start-Sleep -Seconds 1
    }
    throw "O sistema não parou em 30 segundos."
}

function Subir([string]$esperada) {
    if ($SemTarefa) { return $true }
    cmd /c "schtasks /Run /TN Lumeris >nul 2>nul"
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Seconds 1
        $v = Ping
        if ($v -and (-not $esperada -or $v -eq $esperada)) { return $true }
    }
    return $false
}

function Copia-Banco([string]$rotulo) {
    $db = Join-Path $Pasta "dados\lumeris.db"
    if (-not (Test-Path $db)) { Diz "banco não encontrado em dados\ (nada a copiar)"; return }
    $dest = Join-Path $Pasta ("backups\lumeris_{0}_{1}.db" -f (Get-Date -Format "yyyyMMdd_HHmmss"), $rotulo)
    New-Item -ItemType Directory -Force (Split-Path $dest) | Out-Null
    $py = (Get-Command python.exe -ErrorAction SilentlyContinue).Source
    if ($py) {
        & $py -I -c "import sqlite3,sys;s=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True);d=sqlite3.connect(sys.argv[2]);s.backup(d);d.close();s.close()" $db $dest
    } else { Copy-Item $db $dest }                       # sistema parado: a cópia simples também é segura
    Diz "cópia de segurança do banco: $dest"
}

function Guardar-Atual {
    $nome = "{0}_{1}" -f (Versao-Atual), (Get-Date -Format "yyyyMMdd_HHmmss")
    $dest = Join-Path $versoes $nome
    New-Item -ItemType Directory -Force $dest | Out-Null
    foreach ($d in $PROGRAMA_DIRS) { if (Test-Path (Join-Path $Pasta $d)) { robocopy (Join-Path $Pasta $d) (Join-Path $dest $d) /E /XD __pycache__ /NFL /NDL /NJH /NJS /NP | Out-Null } }
    foreach ($a in $PROGRAMA_ARQS) { if (Test-Path (Join-Path $Pasta $a)) { Copy-Item (Join-Path $Pasta $a) $dest } }
    # guarda só as 5 últimas versões
    Get-ChildItem $versoes -Directory | Sort-Object LastWriteTime -Descending | Select-Object -Skip 5 | Remove-Item -Recurse -Force
    Diz "versão atual guardada em $dest"
    return $dest
}

function Instalar-De([string]$origem) {
    foreach ($d in $PROGRAMA_DIRS) {
        $o = Join-Path $origem $d
        if (Test-Path $o) {
            robocopy $o (Join-Path $Pasta $d) /MIR /XD __pycache__ /XF chave_notebook.pub /NFL /NDL /NJH /NJS /NP | Out-Null
            if ($LASTEXITCODE -ge 8) { throw "Falha ao copiar $d (robocopy $LASTEXITCODE)." }
        }
    }
    foreach ($a in $PROGRAMA_ARQS) { $o = Join-Path $origem $a; if (Test-Path $o) { Copy-Item $o $Pasta -Force } }
}

try {
    if ($Voltar) {
        $alvo = if ($Para) { Join-Path $versoes $Para } else { Get-ChildItem $versoes -Directory | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName }
        if (-not $alvo -or -not (Test-Path $alvo)) { throw "Nenhuma versão guardada para voltar." }
        Diz "voltando para $(Split-Path $alvo -Leaf)"
        Parar
        Copia-Banco "antes_voltar"
        Instalar-De $alvo
        if (-not (Subir $null)) { throw "O sistema não respondeu depois de voltar a versão." }
        Diz "OK: rodando a versão $(Versao-Atual)"
        exit 0
    }

    if (-not $Pacote -or -not (Test-Path $Pacote)) { throw "Pacote não encontrado: $Pacote" }
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("lumeris_pacote_" + [guid]::NewGuid().ToString("N"))
    Expand-Archive -Path $Pacote -DestinationPath $tmp -Force
    if (-not (Test-Path (Join-Path $tmp "backend\main.py"))) { throw "Pacote incompleto (sem backend\main.py)." }
    Diz "atualizando de $(Versao-Atual) para $Versao"
    Parar
    Copia-Banco "antes_$Versao"
    $guardada = Guardar-Atual
    try {
        Instalar-De $tmp
        if (-not (Subir $Versao)) { throw "A versão $Versao não respondeu em 60 segundos." }
    } catch {
        Diz "ERRO: $($_.Exception.Message) -> voltando para a versão anterior"
        Parar
        Instalar-De $guardada
        if (Subir $null) { Diz "voltou para a versão anterior ($(Versao-Atual)) e está rodando" } else { Diz "ATENÇÃO: nem a versão anterior subiu. Veja dados\logs\lumeris.log" }
        exit 2
    } finally {
        Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item $Pacote -Force -ErrorAction SilentlyContinue
    }
    Diz "OK: rodando a versão $(Versao-Atual)"
    exit 0
} catch {
    Diz "ERRO: $($_.Exception.Message)"
    exit 1
}
