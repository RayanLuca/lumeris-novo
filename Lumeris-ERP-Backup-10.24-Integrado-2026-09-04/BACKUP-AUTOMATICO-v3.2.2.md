# v3.2.2 — Backup oficial 21/09/2026

Esta versão corrige a inicialização de produção para aplicar automaticamente, uma única vez, o backup `migration/backup-producao-10.24-2026-09-21.json` no PostgreSQL apontado por `DATABASE_URL`.

## Comportamento
- No primeiro cold start após o deploy, cria backup de segurança do estado ativo anterior.
- Remove o estado ativo, mutations e change-log anteriores.
- Restaura o snapshot de 21/09/2026 (revisão 3872), incluindo a separação privada do CRM por usuário.
- Grava um marcador no próprio banco para impedir nova substituição em cada cold start.
- A migração antiga do snapshot de 08/09 e a seed financeira antiga não são mais executadas na inicialização, evitando que dados antigos sobrescrevam o backup novo.

A aplicação continua usando a `DATABASE_URL` configurada no ambiente de produção. O ZIP não contém nem deve conter credenciais do Neon.
