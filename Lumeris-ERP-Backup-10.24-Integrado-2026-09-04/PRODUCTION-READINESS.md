# Lumeris ERP 2.16.0 — preparação empresarial

Esta versão endurece a infraestrutura sem reescrever os módulos de negócio que já estão funcionando.

## Incluído
- PostgreSQL continua sendo a fonte autoritativa e Socket.IO continua propagando alterações.
- `/health` para disponibilidade e `/ready` para prontidão com PostgreSQL.
- Encerramento gracioso em SIGTERM/SIGINT, importante durante deploys do Render.
- Timeouts de query PostgreSQL para evitar requisições presas indefinidamente.
- Cabeçalhos HTTP de segurança e remoção de `X-Powered-By`.
- Limite de tentativas de login por IP (10/15 min).
- Verificador de variáveis de produção: `npm run production:check`.
- Healthcheck executável: `npm run healthcheck`.
- Script de backup lógico: `npm run backup:db` (requer `pg_dump` no ambiente que executar o backup).
- Exemplo separado `.env.production.example`.

## Render
Use Docker. Configure o Health Check Path como `/ready`. Não envie `.env` real ao GitHub. Configure as variáveis do `.env.production.example` no Environment do serviço.

## Banco
Use banco PostgreSQL pago para produção. Não compartilhe o mesmo banco entre homologação e produção. Antes do primeiro deploy empresarial, faça um backup completo e teste uma restauração em um banco separado.

## Backup
O script local cria um dump PostgreSQL em formato custom. Para produção, agende-o diariamente em um ambiente que possua `pg_dump` e envie o arquivo para armazenamento externo. Um backup só deve ser considerado válido depois de uma restauração de teste.

## Antes de liberar usuários
1. Executar `npm ci` e `npm run check`.
2. Executar `npm run build`.
3. No ambiente de produção, executar `npm run production:check`.
4. Confirmar `/ready` com HTTP 200.
5. Testar com dois usuários/navegadores: CRM, venda, projeto, banco, estoque, instalação, financeiro e usuários.
6. Confirmar que F5 não desfaz nenhum lançamento.
7. Fazer backup e restauração de teste.
8. Manter `ADMIN_RECOVERY_ENABLED=false`.

## Próxima etapa arquitetural
A migração do grande estado JSON para tabelas relacionais (`financial_transactions`, `project_cost_entries`, `stock_movements`, etc.) deve ser feita módulo a módulo, com migração e testes de regressão. Não foi feita de forma automática nesta entrega porque uma conversão total de dados sem homologação colocaria os dados atuais em risco.
