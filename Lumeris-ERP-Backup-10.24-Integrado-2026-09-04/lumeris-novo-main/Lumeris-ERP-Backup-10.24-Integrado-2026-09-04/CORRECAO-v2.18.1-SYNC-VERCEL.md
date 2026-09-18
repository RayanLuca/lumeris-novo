# v2.18.1 — Correção de persistência Vercel/Neon

- Autosave envia `sync.patch` (somente registros alterados), não fotografias completas por escopo.
- Confirmação do POST devolve somente campos alterados.
- Lock PostgreSQL possui timeout de 4 s; a API retorna `sync_busy` em vez de ficar 60 s até 504.
- Retry do cliente para falhas transitórias reduzido para 800 ms.
- Pool PostgreSQL limitado em serverless e timeouts de conexão/query definidos.
- `mutationId` continua idempotente para evitar duplicação em retry.

Objetivo: eliminar POST /api/sync 504 de 60 s e reduzir payload/tempo de lock.
