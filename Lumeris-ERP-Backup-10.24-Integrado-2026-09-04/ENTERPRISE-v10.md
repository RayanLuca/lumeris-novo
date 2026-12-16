# Lumeris ERP Enterprise Realtime v10.0

## Correção principal

A v10 elimina o bloqueio global causado por conflitos de um único registro. Em versões anteriores, um conflito como `stockItems (iluminar-item-26)` podia manter `syncConflictBlocked=true`, impedir atualizações recebidas por Socket.IO e travar a sincronização de módulos sem relação com estoque.

Na v10, conflitos são conciliados por registro: o registro em conflito usa a versão já confirmada no PostgreSQL, enquanto alterações locais de outros registros continuam na fila e são enviadas normalmente. O ERP inteiro não fica mais bloqueado por um item.

## Migração de protocolo

O protocolo de sincronização foi elevado para 15. Ao abrir a v10 pela primeira vez, lotes/outbox/metadados de sincronização de protocolos anteriores são descartados automaticamente. O estado comercial permanece no PostgreSQL/Neon, que é a fonte da verdade. Isso remove filas antigas com checksums inválidos que poderiam recriar o mesmo conflito após cada recarga.

## Consistência entre navegadores

Além do Socket.IO e LISTEN/NOTIFY do PostgreSQL, existe uma validação leve de revisão a cada 4 segundos. Dessa forma, se um evento WebSocket isolado for perdido por proxy, suspensão da aba ou oscilação de rede, o navegador converge novamente sem F5.

## Deploy

Atualize somente o código no GitHub/Render. Não execute `npm run import-data` sobre o Neon atual.

Build: `npm ci --include=dev && npm run build`

Start: `npm start`

Depois do deploy, feche as abas antigas e faça Ctrl+F5 em cada navegador uma única vez.
