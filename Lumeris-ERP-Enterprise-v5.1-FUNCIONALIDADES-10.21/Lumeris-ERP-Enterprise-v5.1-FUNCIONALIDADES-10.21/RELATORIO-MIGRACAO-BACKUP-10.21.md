# Relatorio de migracao do backup 10.21

Migracao concluida em: 2026-09-01T14:24:31.393Z

- Origem: `dados-completos-producao-10.21.json`
- Destino: `server/data/realtime-store.json`
- Revisao importada: 3546
- Versao importada: `3546:2026-08-31T14:00:13.207Z`
- Entidades: 30
- Registros/valores contabilizados: 3057
- SHA-256 dos dados: `0b79ca90beb045c12330d7da39c915f40e9c55922ae7463867a9742bc8419834`
- Estado anterior preservado em: `migration/estado-anterior-v5.json`

| Entidade | Quantidade |
|---|---:|
| sales | 9 |
| tasks | 1 |
| users | 9 |
| people | 998 |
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
| interactions | 17 |
| transactions | 171 |
| bankMovements | 242 |
| installations | 40 |
| opportunities | 38 |
| bankApiConfigs | 0 |
| stockLocations | 4 |
| stockMovements | 3 |
| protocolHistory | 240 |
| utilityCompanies | 7 |
| opportunityStages | 7 |
| opportunityHistory | 76 |
| installationWorkers | 7 |
| salesRankingEntries | 40 |
| stockBaselineVersion | 1 |
| protocolActivityTypes | 14 |

## Importacao no PostgreSQL

O pacote ja inicia com os dados migrados quando STORAGE_MODE=local. Para gravar o mesmo estado no PostgreSQL, configure DATABASE_URL e execute `npm run import-data`.
