# Lumeris ERP Enterprise Realtime v7.0

Esta versao consolida o ERP para uso empresarial com PostgreSQL como fonte unica de verdade e sincronizacao multiusuario em tempo real.

## Arquitetura de sincronizacao

1. O navegador envia apenas operacoes atomicas por registro com `mutationId`.
2. O PostgreSQL serializa a alteracao com `SELECT ... FOR UPDATE`, valida conflitos e confirma uma nova revisao.
3. Na mesma transacao, a aplicacao grava um evento duravel em `realtime_events` e executa `pg_notify`.
4. O PostgreSQL entrega o `NOTIFY` somente depois do commit. Todas as instancias Node conectadas via `LISTEN` recebem o evento e repassam aos seus clientes Socket.IO.
5. Cada navegador compara a revisao recebida com a revisao local e busca/aplica o estado novo.
6. Heartbeat, reconexao, foco da aba e fallback garantem convergencia se uma notificacao for perdida.

Isso elimina a dependencia de um unico processo Node para propagar alteracoes e permite multiplas instancias da aplicacao sem Redis no volume atual.

## Protecoes

- PostgreSQL obrigatorio em producao.
- Gravacoes transacionais e idempotentes.
- Controle de conflitos por registro.
- Historico de mutacoes e auditoria.
- Backups periodicos do estado.
- Eventos realtime duraveis por 7 dias.
- Reconexao automatica do listener PostgreSQL.
- Health check com banco, revisao e estado do realtime bus.
- Arquivos criticos de sincronizacao com `Cache-Control: no-store` para evitar frontend antigo apos deploy.
- Protocolo de sincronizacao 11, forçando clientes antigos a atualizar antes de gravar.

## Producao

Build: `npm ci --include=dev && npm run build`

Start: `npm start`

Variaveis obrigatorias: `DATABASE_URL`, `ADMIN_TOKEN`, `AUTH_SECRET`, `WEB_ORIGIN`.

O banco Neon existente deve ser preservado. Nao execute importacao de backup durante uma atualizacao normal de codigo.
