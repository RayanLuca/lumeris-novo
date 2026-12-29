#!/usr/bin/env bash
# Publica o app de vendedores no servidor da empresa. Só mexe em ~/app-vendedores*; não lê nem altera a pasta do ERP.
#   bash publicar.sh            publica a versão da main
#   bash publicar.sh --voltar   volta à versão anterior do app
set -euo pipefail
REPO="${REPO:-git@github.com:RayanLuca/lumeris-novo.git}"; RAMO="${RAMO:-main}"; CASA="${CASA:-$HOME}"
ATUAL="$CASA/app-vendedores"; NOVA="$CASA/app-vendedores-nova"; ANTES="$CASA/app-vendedores-anterior"; OBRA="$CASA/app-vendedores-obra"
reiniciar() { mkdir -p "$ATUAL/tmp"; touch "$ATUAL/tmp/restart.txt"; }
if [[ "${1:-}" == "--voltar" ]]; then
  [[ -d "$ANTES" ]] || { echo "Não há versão anterior do app."; exit 1; }
  rm -rf "$NOVA"; mv "$ATUAL" "$NOVA"; mv "$ANTES" "$ATUAL"; mv "$NOVA" "$ANTES"; reiniciar; echo "APP VOLTOU"; exit 0
fi
trap 'rm -rf "$OBRA"' EXIT
rm -rf "$OBRA" "$NOVA"
git clone -q --depth 1 --branch "$RAMO" "$REPO" "$OBRA"
VERSAO=$(git -C "$OBRA" rev-parse --short HEAD)
ERP=$(ls -d "$OBRA"/Lumeris-ERP*/ | head -1)
(cd "$ERP" && npm ci --silent --no-audit --no-fund)
(cd "$OBRA/app-vendedores" && node "$ERP/node_modules/vite/bin/vite.js" build --config vite.config.js --logLevel error)
mkdir -p "$NOVA/tmp" "$NOVA/public" "$CASA/app-vendedores-dados"
cp -r "$OBRA/app-vendedores/app.js" "$OBRA/app-vendedores/servidor" "$OBRA/app-vendedores/dist" "$NOVA/"
# a versão nova tem de abrir e recusar quem não entrou, antes de tomar o lugar da atual
PORTA=$((20000 + RANDOM % 20000))
(cd "$NOVA"; PORT=$PORTA node app.js >/dev/null 2>&1 & echo $! > "$OBRA/pid"); sleep 2
TELA=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA/" || true); API=$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORTA/api/rotina" || true)
kill "$(cat "$OBRA/pid")" 2>/dev/null || true
[[ "$TELA" == 200 && "$API" == 401 ]] || { rm -rf "$NOVA"; echo "FALHOU na conferência ($TELA/$API). O app atual continua como estava."; exit 1; }
if [[ -d "$ATUAL" ]]; then rm -rf "$ANTES"; mv "$ATUAL" "$ANTES"; fi
mv "$NOVA" "$ATUAL"; reiniciar; echo "APP OK $VERSAO"
