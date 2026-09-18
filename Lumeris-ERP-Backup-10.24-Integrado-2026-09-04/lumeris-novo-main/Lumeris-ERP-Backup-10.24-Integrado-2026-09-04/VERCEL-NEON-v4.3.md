# Lumeris ERP v4.3 — Vercel + Neon

Arquitetura oficial desta versao:
- Vercel: frontend React/Vite e API Express via `api/index.js`.
- Neon: PostgreSQL autoritativo.
- Sem Render.
- Sem Socket.IO/WebSocket no navegador em producao.
- Multiusuario por sincronizacao incremental `/api/sync` a cada 5 segundos, com revisao e `fields-v1`.

## Variaveis obrigatorias na Vercel
- `DATABASE_URL`: connection string do Neon.
- `AUTH_SECRET`: segredo longo e aleatorio para tokens.
- `PG_SSL=true`.
- `INITIAL_ADMIN_USERNAME=adm`.
- `INITIAL_ADMIN_PASSWORD`: senha inicial/recuperacao.
- `ADMIN_RECOVERY_ENABLED=true` somente durante recuperacao administrativa; depois retornar a `false`.

Depois de alterar qualquer Environment Variable, faca um novo Production Redeploy.

## Diagnostico
- `/health` deve responder `ok:true`.
- `/ready` deve responder `ready:true`.
- O console do navegador nao deve mais tentar abrir `wss://.../realtime`.
- O login deve chamar `/api/auth/login` na propria Vercel.

## Importante
No ambiente Vercel, o cold start executa apenas a migracao idempotente de schema. Migracoes pesadas de backup deixaram de bloquear login e sincronizacao.
