# Lumeris ERP v3.1 — sincronização multiusuário estabilizada

Esta versão preserva as telas, módulos e fluxo empresarial da v3.0.0. O foco foi remover mecanismos que aumentavam contenção e requisições desnecessárias sem transformar o navegador em fonte de verdade.

## Princípios
- PostgreSQL/Neon continua sendo a fonte autoritativa.
- Alterações continuam idempotentes por `mutationId`, evitando duplicação em reenvios.
- Sincronização continua por operações por registro, em vez de substituir coleções inteiras.
- CRM privado continua isolado por usuário, com visibilidade administrativa prevista pelo backend.
- Fluxo de venda continua atômico para Vendas, Ranking, Financeiro, Projetos, Instalações, Protocolos e CRM.

## Mudanças de estabilidade
1. O lock global por `pg_advisory_xact_lock` foi removido do caminho de escrita. O commit agora serializa pela linha de revisão em `app_meta` (`FOR UPDATE`), usando o próprio PostgreSQL para ordenar commits.
2. O tempo de espera de lock foi ampliado para absorver pequenas rajadas simultâneas em vez de devolver `sync_busy` cedo demais.
3. Quando ainda houver contenção, o cliente repete `sync_busy` rapidamente (250 ms) mantendo o mesmo lote/mutationId.
4. Heartbeat de consistência foi reduzido de uma consulta a cada 12 s para 20 s por navegador. Atualizações confirmadas continuam sendo buscadas sob demanda; o heartbeat é apenas rede de segurança.
5. O estado completo continua fora do `localStorage`; o navegador mantém apenas sessão/metadados/fila pequena de recuperação.

## Deploy
- Node.js: 22.x
- Frontend: Vercel/Vite
- Banco: PostgreSQL Neon
- Variável obrigatória: `DATABASE_URL`
- Build: `npm ci --include=dev && npm run build`
- Start (servidor Node tradicional): `npm start`

Antes de publicar, mantenha backup do banco atual. Esta versão usa o mesmo schema `lumeris_realtime_v2` e foi feita para preservar os dados existentes.
