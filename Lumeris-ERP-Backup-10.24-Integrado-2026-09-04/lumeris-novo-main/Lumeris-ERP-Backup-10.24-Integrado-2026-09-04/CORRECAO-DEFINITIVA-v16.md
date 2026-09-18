# Lumeris ERP v16 — Persistência autoritativa

A v16 remove a arquitetura híbrida que mantinha mais de uma representação dos dados do ERP no PostgreSQL. A tabela `sync_state` passa a ser a fonte canônica única.

Fluxo: navegador -> `/api/sync` -> transação PostgreSQL (`FOR UPDATE`) -> merge por ID -> `COMMIT` -> `NOTIFY` -> Socket.IO -> demais navegadores.

Principais mudanças:
- protocolo 20; clientes escritores antigos são recusados;
- removido `load-backend-data.js` do bootstrap React, evitando uma segunda carga/fallback de dados;
- PostgreSQL é obrigatório em produção;
- exclusões e inclusões são mescladas por ID, preservando alterações concorrentes em outros registros;
- realtime é publicado pelo PostgreSQL e só chega após commit;
- retry após falha é de 3 segundos em vez de loop agressivo;
- credenciais de usuários permanecem somente no servidor.

Render:
- Build: `npm ci && npm run build`
- Start: `npm start`
- Variáveis obrigatórias: `DATABASE_URL`, `AUTH_SECRET`, `ADMIN_TOKEN`.

Depois do deploy faça Ctrl+F5 uma única vez em cada navegador. `/api/health` deve indicar `storage: postgres` e `protocolVersion: 20`.
