# Lumeris ERP Enterprise Clean Realtime v13.0

## Objetivo
Estabilizar o ERP multiusuario usando PostgreSQL/Neon como fonte da verdade e impedir que atualizacoes remotas apaguem criacoes locais antes do COMMIT.

## Correcoes centrais
- Protocolo realtime/sync 18.
- PostgreSQL normalizado por entidade/registro (`app_records`) continua como persistencia principal.
- Fila de mutacao ativa vive em memoria e nao depende de localStorage.
- `localStorage` cheio/indisponivel nao bloqueia o POST nem o COMMIT.
- Eventos remotos de Socket.IO ficam temporariamente adiados enquanto existe alteracao local pendente, lote ativo, timer de envio ou POST em andamento.
- A mutacao e capturada imediatamente no momento do `persist()`, antes de qualquer refresh remoto.
- Lotes antigos de protocolos anteriores nao sao restaurados.
- Conflito antigo nao bloqueia o ERP inteiro; o repository mescla por campo/registro.
- Debounce de salvamento reduzido para 20 ms.
- Reconciliacao por salto de revisao continua ativa para concorrencia entre usuarios.

## Banco
Nao execute `npm run import-data` ao atualizar uma instalacao existente. A aplicacao usa e migra o mesmo Neon existente.

## Render
Build: `npm ci --include=dev && npm run build`
Start: `npm start`
Node: 22.x

## Testes executados
`npm test`: 54/54 aprovados.
`node --check`: app.js, repository.js e sync.js aprovados.
