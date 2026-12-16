# Migração e preservação de dados

## Cenário recomendado: reutilizar o banco atual

A aplicação antiga e esta versão usam as tabelas `sync_state`, `sync_mutations` e `sync_state_backups`. Para preservar integralmente os dados atuais, configure a nova aplicação com a mesma `DATABASE_URL`/`POSTGRES_URL` da aplicação atual.

Nenhuma conversão do JSON salvo é necessária: os nomes de campos e o protocolo de patch foram mantidos por compatibilidade.

## Antes da troca em produção

Faça um backup do PostgreSQL/Neon e mantenha a aplicação antiga sem novas gravações durante a troca definitiva de domínio, para evitar que usuários utilizem dois backends diferentes ao mesmo tempo.

## Banco local do Docker Compose

O PostgreSQL criado pelo `docker-compose.yml` começa vazio. Ele existe somente para desenvolvimento. Não use esse banco se sua intenção é carregar automaticamente os dados que hoje estão no Neon/PostgreSQL de produção.
