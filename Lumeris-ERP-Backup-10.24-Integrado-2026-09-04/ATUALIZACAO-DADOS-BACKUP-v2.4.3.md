# Lumeris ERP v2.4.3 — Atualização de dados pelo backup de 08/09/2026

Esta versão mantém o código funcional da v2.4.2 e atualiza os dados usando o arquivo `production-sync-full.json` do backup enviado.

## Comportamento

- Banco vazio: `server/data/seed-state.json` já contém o snapshot do backup.
- Banco Neon já existente: na primeira inicialização desta versão é executada uma migração única (`__migration_v243_backup_2026_09_08`) que restaura os 30 campos de dados presentes no snapshot.
- Antes da restauração, o estado atual do banco é gravado em `app_backups`, permitindo recuperação administrativa caso necessário.
- A migração é executada somente uma vez; novos deploys não reaplicam o backup e, portanto, não desfazem alterações feitas depois da migração.
- O código de sincronização, usuários, estoque, financeiro, ranking TV e CRM privado permanece o da v2.4.2.

## Snapshot importado

Fonte: `Backup completo ERP Lumeris 10.24 - 2026-09-08`
Revisão da origem: 3648
Data da origem: 2026-09-08T21:34:37.355Z

O snapshot inclui clientes/pessoas, usuários, estoque, protocolos, projetos, financeiro, vendas, ranking, instalações e os demais campos presentes no backup.

## Observação sobre CRM privado

A nova arquitetura mantém registros de CRM específicos por usuário em campos físicos separados. A migração atualiza o snapshot global/fallback do CRM, mas não apaga os registros privados já existentes de cada usuário. Isso preserva a regra atual de CRM individual por usuário.
