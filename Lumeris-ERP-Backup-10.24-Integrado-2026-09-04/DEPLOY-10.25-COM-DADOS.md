# Lumeris ERP 10.25 — aplicação com dados do backup de 28/09/2026

Esta versão foi montada a partir da aplicação `lumeris-novo-main.zip` e recebeu o
`production-sync-full.json` do backup:

- Backup: ERP Lumeris 10.25
- Data: 28/09/2026
- Revisão: 3989
- Atualização do snapshot: 2026-09-25T13:28:30.144Z
- SHA-256 do snapshot: 9e27b4e7699ed8286b09cbfd3d7cd914fceea453952c36785ee290af67e88350

## Importante

Os dados do ERP ficam no PostgreSQL/Neon. Este pacote contém o snapshot completo
e o script de restauração para carregar esses dados no NOVO banco.

Depois de configurar `DATABASE_URL` para o novo Neon e instalar as dependências:

```bash
npm ci
npm run restore:backup
```

O script usa `--force`, portanto substitui o estado existente do banco pelo
snapshot deste backup e guarda uma cópia do estado anterior na tabela de backups.
Execute somente no banco novo que deverá receber estes dados.

## Principais quantidades do backup
- people: 1033
- users: 11
- sales: 13
- salesRankingEntries: 50
- projects: 202
- transactions: 171
- protocols: 184
- installations: 48
- stockItems: 613
- opportunities: 65
- opportunityHistory: 232
- interactions: 64
- tasks: 1
- stockMovements: 3
- bankMovements: 242
- costCenters: 168

## Deploy

1. Suba o conteúdo desta pasta no GitHub/novo sistema de hospedagem.
2. Configure `DATABASE_URL` apontando para o novo Neon.
3. Rode `npm ci`.
4. Rode `npm run restore:backup` uma única vez para popular o banco.
5. Faça o deploy da aplicação.
6. Depois da restauração, não rode o comando novamente, a menos que queira substituir o banco pelo mesmo snapshot.
