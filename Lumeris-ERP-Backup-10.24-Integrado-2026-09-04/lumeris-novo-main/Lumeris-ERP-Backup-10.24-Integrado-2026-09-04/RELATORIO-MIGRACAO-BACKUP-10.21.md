# Relatorio de migracao do backup 10.21

Migracao concluida em: 2026-09-04T15:48:12.327Z

- Origem: `production-sync-full.json`
- Destino: `server/data/realtime-store.json`
- Revisao importada: 3626
- Versao importada: `3626:2026-09-04T14:47:01.959Z`
- Entidades: 30
- Registros/valores contabilizados: 3134
- SHA-256 dos dados: `931adc7f3e951a7f38ab6f3c4549dc79a0b4a734370ae318c42642aab67c8532`
- Estado anterior preservado em: `migration/estado-anterior-v5.json`

| Entidade | Quantidade |
|---|---:|
| sales | 10 |
| tasks | 1 |
| users | 10 |
| people | 1009 |
| sellers | 0 |
| crmUnits | 2 |
| invoices | 4 |
| projects | 188 |
| protocols | 162 |
| stockItems | 613 |
| costCenters | 154 |
| maintenance | 4 |
| bankAccounts | 2 |
| crmPipelines | 4 |
| interactions | 26 |
| transactions | 171 |
| bankMovements | 242 |
| installations | 40 |
| opportunities | 47 |
| bankApiConfigs | 0 |
| stockLocations | 4 |
| stockMovements | 3 |
| protocolHistory | 246 |
| utilityCompanies | 7 |
| opportunityStages | 7 |
| opportunityHistory | 113 |
| installationWorkers | 7 |
| salesRankingEntries | 43 |
| stockBaselineVersion | 1 |
| protocolActivityTypes | 14 |

## Importacao no PostgreSQL

O pacote ja inicia com os dados migrados quando STORAGE_MODE=local. Para gravar o mesmo estado no PostgreSQL, configure DATABASE_URL e execute `npm run import-data`.
