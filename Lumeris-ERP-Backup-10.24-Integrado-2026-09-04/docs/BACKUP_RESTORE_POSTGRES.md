# Backup e restauração do PostgreSQL

Este procedimento é obrigatório antes da migração estrutural da Fase 2. Não execute dump, restore ou testes de escrita no banco de produção.

## Pré-requisitos

- `pg_dump`, `pg_restore` e `psql` compatíveis com o servidor PostgreSQL;
- `DATABASE_URL` fornecida apenas por variável de ambiente segura;
- `BACKUP_DIR` externo ao repositório e a diretórios públicos, por exemplo `/var/backups/lumeris`;
- URL de um banco vazio e isolado para restauração, diferente da produção.

O ERP usa PostgreSQL via `DATABASE_URL`/`POSTGRES_URL` e o schema principal é `lumeris_realtime_v2`. O `docker-compose.yml` define PostgreSQL 16 somente para desenvolvimento; a versão da produção deve ser registrada pela consulta abaixo.

## Inventário não destrutivo

Execute somente consultas de metadados e registre nomes/contagens, nunca dados pessoais ou financeiros:

```sh
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c 'select version();'
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c 'select nspname from pg_namespace order by 1;'
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "select schemaname, relname, n_live_tup from pg_stat_user_tables order by 1,2;"
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "select schemaname, tablename, indexname from pg_indexes order by 1,2,3;"
```

Também registrar constraints, sequences, extensões, funções e permissões relevantes em relatório sem credenciais.

## Gerar e verificar backup

```sh
export BACKUP_DIR=/var/backups/lumeris
export BACKUP_ENVIRONMENT=production
npm run backup:db
npm run backup:verify -- /var/backups/lumeris/lumeris_production_<timestamp>.backup
```

O script usa formato custom, cria timestamp, SHA-256 e manifesto ao lado do arquivo. Ele falha se o diretório estiver dentro do repositório, se o dump falhar, se o arquivo estiver vazio ou se `pg_restore --list` não reconhecer objetos. Nenhum backup deve entrar no Git.

Não configurar exclusão automática neste momento. Retenção recomendada: diário por 35 dias, semanal por 12 semanas e mensal por 12 meses, com uma cópia independente do servidor de produção.

## Restauração isolada

Crie um banco vazio claramente identificado, por exemplo `lumeris_restore_test`. Nunca restaure sobre produção.

```sh
createdb "$RESTORE_DATABASE_URL"
pg_restore --no-owner --no-privileges --exit-on-error --dbname="$RESTORE_DATABASE_URL" /var/backups/lumeris/lumeris_production_<timestamp>.backup
```

Compare origem e destino pelas consultas de inventário: schemas, tabelas, índices, constraints, sequences e contagens devem coincidir. Depois inicie uma cópia isolada do ERP apontada somente para `RESTORE_DATABASE_URL`, com integrações externas desativadas, e teste login, CRM, financeiro, projetos, estoque, vendas, usuários e configurações.

## Itens que exigem backup separado

- anexos no Google Drive;
- variáveis de ambiente, `AUTH_SECRET`, credenciais de integrações bancárias e certificados;
- configurações Hostinger/DNS e script de deploy;
- configuração do conversor de PDF e demais integrações externas.

## Recuperação de desastre

| Falha | Recuperação |
|---|---|
| Banco corrompido | Criar banco novo e restaurar o último backup validado. |
| Servidor perdido | Clonar a revisão Git aprovada, restaurar banco validado e recuperar secrets/anexos externos. |
| GitHub perdido | Recuperar cópia do servidor e uma cópia externa/versionada do código. |
| Servidor, banco e GitHub perdidos | Exige backup externo imutável do banco, cópia externa do código, cofre de secrets e backup dos anexos. |

Não iniciar a migração estrutural até haver evidência de dump, checksum, verificação `pg_restore --list`, restauração isolada, comparação de contagens e inicialização do ERP com a cópia restaurada.
