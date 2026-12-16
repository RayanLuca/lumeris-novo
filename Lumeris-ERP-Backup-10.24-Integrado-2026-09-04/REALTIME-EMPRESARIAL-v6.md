# Lumeris ERP Enterprise Realtime v6.0

Esta versao reforca a sincronizacao multiusuario para todos os dados compartilhados do ERP.

## Garantias implementadas no codigo
- PostgreSQL e a fonte compartilhada de verdade em producao.
- Gravacoes usam protocolo de patch atomico com revisao e deteccao de conflito por registro.
- Cada commit confirmado em `/api/sync` emite `state:changed` por Socket.IO para todos os clientes autenticados.
- O navegador reaplica o estado remoto sem misturar a fila de atualizacoes remotas com a fila de gravacoes locais.
- Reconexao Socket.IO consulta imediatamente a revisao perdida.
- Heartbeat global de revisao a cada 5 segundos garante convergencia mesmo se um evento isolado for perdido.
- Ao voltar para uma aba, recuperar internet ou focar a janela, o cliente valida a revisao no servidor.
- Durante edicoes simultaneas do mesmo registro, o protocolo conserva alteracoes locais e sinaliza conflito em vez de sobrescrever silenciosamente.

## Escopos compartilhados
- CRM/vendas: unidades, pipelines, etapas, oportunidades, historico, vendas, ranking, vendedores, interacoes e tarefas.
- Financeiro: transacoes, contas, movimentos bancarios, APIs bancarias e notas fiscais.
- Protocolos: protocolos, historico, concessionarias e tipos de atividade.
- Estoque: itens, movimentos, locais e baseline.
- Projetos/instalacoes: projetos, centros de custo, instalacoes e equipes.
- Configuracao: usuarios, manutencao e precificacao de propostas.
- Pessoas/clientes/fornecedores sao campo compartilhado entre os escopos.

## Render
Build Command:
`npm ci --include=dev && npm run build`

Start Command:
`npm start`

Obrigatorio em producao:
- `NODE_ENV=production`
- `DATABASE_URL=<Neon/PostgreSQL>`
- `AUTH_SECRET=<segredo forte>`
- `ADMIN_TOKEN=<segredo forte>`
- `WEB_ORIGIN=https://seu-servico.onrender.com`

Opcional:
- `REALTIME_HEARTBEAT_MS=5000`
- `PG_POOL_MAX=10`

## Observacao de infraestrutura
Para uma unica instancia Node no Render, Socket.IO distribui eventos diretamente a todos os usuarios conectados. Caso a aplicacao seja escalada no futuro para varias instancias Node simultaneas, adote um adapter distribuido do Socket.IO (Redis/Valkey) antes do scale-out para que eventos atravessem instancias diferentes.
