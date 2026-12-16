# Subir a versão unificada ao GitHub (branch nova, nunca direto na main)

Repositório: `RayanLuca/lumeris-novo`. Quem executa é o agente principal
com o Rayan, depois da validação da fase 5. Este documento é o roteiro.

## Mapeamento de pastas

A estrutura atual do repositório guarda a aplicação dentro da subpasta
`Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/` (é assim nos zips da
Aplicação 1, commit `eb4ad416`, e da Aplicação 2, commit `5878b921`).
O conteúdo de `~/workspace/lumeris-unificada/app/` corresponde
**exatamente ao conteúdo dessa subpasta**:

```
lumeris-unificada/app/*  ->  <repo>/Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/*
```

Ou seja: `app/package.json` vira
`Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/package.json`,
`app/server/v2/` vira `.../server/v2/`, `app/src/v2/` vira `.../src/v2/`,
`app/app.js` e `app/README-UNIFICADA.md` entram na raiz dessa subpasta,
e assim por diante. Nada vai para a raiz do repositório.

Na `main` atual (Aplicação 2 Java) essa subpasta também tem `backend/`
(Java) e `frontend/` (cópia do front). Na branch unificada o backend é
Node (`server/`, incluindo `server/v2/`) e o front é o da raiz
(`src/` + `src/v2/`): as pastas `backend/` e `frontend/` do Java devem
ser **removidas na branch** para não manter duas verdades (o histórico
delas fica na `main`). As pastinhas `backend/lumeris` e `frontend/src`
que já existiam na Aplicação 1 estão dentro de `app/` e seguem como
estão — conferir no diff se a remoção atingiu só o Java.

## O que fica fora do commit

- `node_modules/` (instala com `npm install`)
- `.env` e qualquer segredo (só `.env.example` entra)
- `dados/` (anexos/chaves locais dos módulos v2), `backups/`, `*.log`
- `dist/` — o `.gitignore` atual ignora; o deploy compila
  (`npm run build`). Se o destino do deploy não compilar (ex.: GK2
  recebendo direto do Git), force a inclusão só nesse caso:
  `git add -f Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/dist`
- Nenhum dado de produção: o zip de origem tinha
  `production-sync-full.json`, que **não** está em `app/` e não deve
  voltar ao repositório.

Atenção: o `.gitignore` herdado ignora `*.sql` (dumps). As migrações
`server/v2/migrations/001-004_*.sql` são código e precisam entrar —
já há exceção `!server/v2/migrations/*.sql` no `.gitignore` de `app/`;
confira com `git status` se os 4 arquivos aparecem como novos.

## Roteiro

```bash
git clone https://github.com/RayanLuca/lumeris-novo.git
cd lumeris-novo
git checkout -b unificada-v1

# substituir o conteúdo da subpasta pelo da versão unificada
APP=Lumeris-ERP-Backup-10.24-Integrado-2026-09-04
rsync -a --delete \
  --exclude node_modules --exclude .env --exclude dados \
  --exclude backups --exclude dist \
  ~/workspace/lumeris-unificada/app/ "$APP"/

git status          # conferir: server/v2, src/v2, app.js,
                    # README-UNIFICADA.md, migrações .sql presentes;
                    # backend/ e frontend/ do Java removidos;
                    # nenhum .env/node_modules/dados
git add -A
git commit -m "Versão unificada v1: Aplicação 1 (login/dashboard/CRM/vendas) + telas da Aplicação 2 em Node"
git push -u origin unificada-v1
```

Depois: abrir Pull Request `unificada-v1` -> `main` para revisão do
Rayan; merge só com aprovação dele. Deploy de teste (Vercel/Render/GK2)
apontando para a branch, em paralelo, sem tocar produção.
