# Atualização no Render — v8.0

1. Atualize somente o código do repositório ligado ao Render.
2. Não execute `npm run import-data` no Neon que já está em uso.
3. Build Command: `npm ci --include=dev && npm run build`
4. Start Command: `npm start`
5. Depois que o deploy ficar `Live`, faça `Ctrl+F5` uma vez em cada navegador/computador aberto na versão antiga.
6. Abra dois navegadores com usuários diferentes e teste Cliente, CRM, Estoque, Financeiro, Projetos e Protocolos sem usar F5.

## O que mudou
A v8 remove o snapshot completo do ERP do localStorage. O PostgreSQL/Neon passa a ser a fonte de verdade; o navegador mantém somente sessão/configuração, metadados e o pequeno lote de operações pendentes. Isso elimina o bloqueio por cota de armazenamento que impedia um navegador de aplicar revisões enviadas pelo outro.
