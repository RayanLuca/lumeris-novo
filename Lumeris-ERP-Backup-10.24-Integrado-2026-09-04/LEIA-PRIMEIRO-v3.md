# Lumeris ERP v3.0.0 — Enterprise Stable

Esta versão preserva as imagens, templates de propostas e dados existentes, e estabiliza a base para uso multiusuário.

## Principais correções

- autorização por setor aplicada também no backend;
- bootstrap do banco restrito a administrador;
- CRM consolidado como área corporativa compartilhada;
- presença e bloqueio colaborativo conectados ao servidor ativo;
- limite de tentativas de login;
- cabeçalhos HTTP de segurança;
- limite de payload reduzido para 8 MB;
- versão única visível `3.0.0`;
- suíte de liberação atual em `npm run release:check`.

## Atualização segura

1. Faça um backup do banco PostgreSQL atual.
2. Configure as variáveis descritas em `.env.example` no ambiente de hospedagem.
3. Execute `npm ci`.
4. Execute `npm run release:check`.
5. Publique a nova versão.

Ao iniciar, a migração `__migration_v3_shared_crm` consolida dados de CRM que versões antigas separavam por usuário. Os registros privados antigos não são apagados e permanecem disponíveis para recuperação.

Mantenha `ADMIN_RECOVERY_ENABLED=false` em produção e use uma chave aleatória com pelo menos 32 caracteres em `AUTH_SECRET`.
