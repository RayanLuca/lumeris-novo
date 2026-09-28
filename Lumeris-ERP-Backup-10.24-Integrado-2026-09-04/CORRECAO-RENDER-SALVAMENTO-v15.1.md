# Correção Render — Salvamento remoto v15.1

## Problema encontrado
O projeto continha dois frontends ao mesmo tempo:

1. o frontend React atual em `src/`, que carrega `public/legacy/app.js` (protocolo de sincronização 19);
2. um `index.html` antigo na raiz que carregava diretamente `public/app.js` (protocolo 10).

O Vite usa o `index.html` da raiz como entrada do build. Por isso o Render estava publicando o frontend legado e ignorando o React atual, apesar de o backend novo já existir no projeto. Isso produzia a mensagem:

`Salvamento remoto bloqueado até a atualização segura do sistema.`

## Correção aplicada
- O `index.html` da raiz agora monta `src/main.jsx`.
- O build do frontend usa somente a versão React atual.
- O React carrega `public/legacy/app.js`, que usa o mesmo protocolo 19 do backend.
- O identificador de build foi atualizado para `15.1.0-render-sync-fix`, forçando atualização dos scripts legados.
- O backend continua usando PostgreSQL como fonte autoritativa e Socket.IO para realtime.

## Render
Use:

Build Command:
`npm ci && npm run build`

Start Command:
`npm start`

Variáveis mínimas:
- `NODE_ENV=production`
- `DATABASE_URL=<Neon PostgreSQL>`
- `AUTH_SECRET=<segredo forte>`
- `ADMIN_TOKEN=<segredo forte>`
- `WEB_ORIGIN=https://lumeris-erp.onrender.com`

Depois do deploy, abra `/api/health`. O JSON deve indicar:
- `ok: true`
- `storage: postgres`
- `authoritativeStore: postgresql`
- `protocolVersion: 19`

Faça Ctrl+F5 apenas no primeiro acesso após esta atualização.
