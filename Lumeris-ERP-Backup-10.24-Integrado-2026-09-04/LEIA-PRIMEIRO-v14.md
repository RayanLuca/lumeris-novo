# Lumeris ERP Enterprise Reliable Sync v14.0

Esta versão substitui o envio baseado em lotes/diffs do navegador por **merge autoritativo no backend**.

## Regra principal
- PostgreSQL/Neon é a fonte da verdade.
- O navegador envia, para cada escopo, a última base confirmada + o estado atual daquele escopo.
- O backend calcula as mudanças por registro dentro de uma transação PostgreSQL e mescla com o estado atual do banco.
- Alterações em registros diferentes nunca dependem de uma fila persistida no localStorage.
- Depois do COMMIT o backend publica `state:changed` via PostgreSQL LISTEN/NOTIFY + Socket.IO.
- Se o Socket.IO falhar, o heartbeat de revisão força convergência.

## Deploy
Build Command:
`npm ci --include=dev && npm run build`

Start Command:
`npm start`

Não executar `npm run import-data` ao atualizar um ambiente que já usa o Neon atual.

## Verificação
Abra `/api/health` e confirme `ok: true`, `storage: postgres`, `database.ok: true` e `protocolVersion: 19`.

Depois teste em dois navegadores: criar, editar e excluir em ambos os sentidos e confirmar persistência após F5.
