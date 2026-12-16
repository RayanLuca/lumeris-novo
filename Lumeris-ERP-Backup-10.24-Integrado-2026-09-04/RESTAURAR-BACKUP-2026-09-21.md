# Restaurar backup oficial de 21/09/2026

Esta versão inclui `migration/backup-producao-10.24-2026-09-21.json` (revisão 3872).

O ZIP da aplicação **não consegue alterar sozinho o Neon durante o deploy**. Para substituir os dados ativos do banco, execute uma única vez, com a `DATABASE_URL` do Neon de produção:

```bash
node scripts/restore-backup-10.24.cjs migration/backup-producao-10.24-2026-09-21.json --force
```

`--force` remove o estado ativo anterior e grava o backup de 21/09. Antes disso, o script preserva uma cópia do estado anterior em `sync_state_backups`.

Contagens principais do novo backup: people 1027; users 10; sales 11; salesRankingEntries 47; projects 199; transactions 171; protocols 181; installations 48; stockItems 613; stockMovements 3; opportunities 59; opportunityHistory 182; interactions 54; tasks 1.
