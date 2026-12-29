#!/usr/bin/env bash
# Publica o app de vendedores no servidor da empresa. Só mexe em ~/app-vendedores*; não lê nem altera a pasta do ERP.
#   bash publicar.sh            publica a versão da main
#   bash publicar.sh --voltar   volta à versão anterior do app
set -euo pipefail
REPO="${REPO:-https://github.com/RayanLuca/lumeris-novo.git}"; RAMO="${RAMO:-main}"; CASA="${CASA:-$HOME}"
# a montagem das telas precisa do Node 22; o app em si roda também no 16
if [[ -d /opt/cpanel/ea-nodejs22/bin ]]; then export PATH="/opt/cpanel/ea-nodejs22/bin:$PATH"; fi
[[ -n "$CASA" && -d "$CASA" ]] || { echo "Pasta de destino não encontrada."; exit 1; }
ATUAL="$CASA/app-vendedores"; ANTES="$CASA/app-vendedores-anterior"
# reinicia só o processo deste app; o do ERP (lsnode:.../lumeris-erp/) não entra no filtro
reiniciar() { mkdir -p "$ATUAL/tmp"; touch "$ATUAL/tmp/restart.txt"; pkill -u "$(id -u)" -f "lsnode:.*/app-vendedores/" 2>/dev/null || true; }
if [[ "${1:-}" == "--voltar" ]]; then
  [[ -d "$ANTES" ]] || { echo "Não há versão anterior do app."; exit 1; }
  TROCA="$CASA/app-vendedores-troca-$$"; mv "$ATUAL" "$TROCA"; mv "$ANTES" "$ATUAL"; mv "$TROCA" "$ANTES"; reiniciar; echo "APP VOLTOU"; exit 0
fi
# pasta de montagem criada agora por este roteiro; é a única apagada no fim, junto com a versão mais antiga do app
OBRA=$(mktemp -d "$CASA/app-vendedores-obra-XXXXXX"); NOVA="$OBRA/pronto"
trap 'rm -rf -- "${OBRA:?}"' EXIT
git clone -q --depth 1 --branch "$RAMO" "$REPO" "$OBRA/codigo"
VERSAO=$(git -C "$OBRA/codigo" rev-parse --short HEAD)
ERP=$(ls -d "$OBRA/codigo"/Lumeris-ERP*/ | head -1)
(cd "$ERP" && npm ci --silent --no-audit --no-fund)
(cd "$OBRA/codigo/app-vendedores" && node "$ERP/node_modules/vite/bin/vite.js" build --config vite.config.js --logLevel error)
mkdir -p "$NOVA/tmp" "$NOVA/public" "$CASA/app-vendedores-dados"
cp -r "$OBRA/codigo/app-vendedores/app.js" "$OBRA/codigo/app-vendedores/servidor" "$OBRA/codigo/app-vendedores/dist" "$NOVA/"
# a versão nova tem de abrir e recusar quem não entrou, antes de tomar o lugar da atual
PORTA=$((20000 + RANDOM % 20000))
(cd "$NOVA"; PORT=$PORTA node app.js >/dev/null 2>&1 & echo $! > "$OBRA/pid"); sleep 2
TELA=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA/" || true); API=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA/api/rotina" || true)
kill "$(cat "$OBRA/pid")" 2>/dev/null || true
[[ "$TELA" == 200 && "$API" == 401 ]] || { echo "FALHOU na conferência ($TELA/$API). O app atual continua como estava."; exit 1; }
if [[ -d "$ATUAL" ]]; then rm -rf -- "${ANTES:?}"; mv "$ATUAL" "$ANTES"; fi
mv "$NOVA" "$ATUAL"; reiniciar; echo "APP OK $VERSAO"
