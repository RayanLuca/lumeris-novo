# Lumeris ERP Enterprise 4.0

Esta versão parte da base React por páginas e incorpora o gerador de propostas IE/IEP/IEV/MN.

## Realtime comercial
- PostgreSQL é a fonte central em produção.
- Cada gravação usa revisão atômica e transação.
- Socket.IO publica `state:changed` para todas as sessões conectadas.
- A aplicação mantém reconciliação/merge por registro para reduzir perda em edições simultâneas.
- CRM possui lock colaborativo: se uma oportunidade já estiver aberta para edição em outro navegador, o segundo usuário é avisado e a edição concorrente é impedida temporariamente.

## Auditoria
Toda mutação confirmada gera um evento de auditoria com usuário, tela, escopos, revisão e operações.

`GET /api/admin/audit?limit=100`

## Backup e restauração
Backups automáticos do estado continuam sendo gerados pelo motor de sync. Também existem operações administrativas:

- `GET /api/admin/backups`
- `POST /api/admin/backups` com `{ "action": "backup.create" }`
- `POST /api/admin/backups` com `{ "action": "backup.restore", "id": 123 }`

Em produção essas rotas exigem `X-Admin-Token` igual ao `ADMIN_TOKEN` do servidor.

## Presença e colaboração
O Socket.IO publica presença dos clientes conectados e eventos de atividade. A camada React expõe `window.LumerisCollaboration` para integração com telas legadas durante a migração.

## Propostas
Mantidos os quatro templates originais: IE, IEP, IEV e MN. A geração altera o OOXML do template em vez de reconstruir o workbook, preservando imagens, gráficos e formatação.

## Importante para produção
Não utilize `STORAGE_MODE=local` em ambiente comercial. O JSON local é apenas contingência/desenvolvimento. Produção deve usar PostgreSQL e uma única instância Node persistente ou, se houver múltiplas instâncias, uma camada compartilhada de Socket.IO/Redis deverá ser adicionada.
