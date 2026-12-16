# Lumeris ERP v12 — nova arquitetura

Esta versão preserva o frontend e os dados existentes, mas substitui o armazenamento central em um JSONB único por um repositório PostgreSQL normalizado por entidade/registro.

## Fonte da verdade
- `app_records`: registros de CRM, estoque, projetos, financeiro, protocolos etc.
- `app_singletons`: configurações/objetos únicos.
- `app_meta`: revisão global.
- `app_mutations`: idempotência de gravações.
- `realtime_events` + PostgreSQL LISTEN/NOTIFY + Socket.IO: propagação realtime.

Na primeira inicialização em um banco Neon que ainda possui `sync_state`, a aplicação migra automaticamente os dados atuais para as novas tabelas sem apagar `sync_state`.

## Concorrência
Cada registro tem chave `(entity_type, record_id)`. Alterações em registros diferentes não regravam mais o ERP inteiro. O backend usa transação e `mutationId` para evitar duplicidade. Conflitos antigos do JSON central deixam de bloquear os demais módulos.

## Deploy
Use a mesma `DATABASE_URL` do Neon atual. Não rode `npm run import-data`.

Build: `npm ci --include=dev && npm run build`
Start: `npm start`
