# Lumeris ERP Enterprise Integrado v5.0.0

Versão unificada das aplicações Lumeris 10.21 e Enterprise 4.0.

## Recursos principais

- frontend React/Vite separado por páginas;
- backend Node/Express com PostgreSQL;
- atualização imediata por Socket.IO;
- autenticação assinada no backend e autorização por escopo;
- CRM com presença e bloqueio de edição simultânea;
- dashboard gerencial com vendas, protocolos, estoque, instalações e financeiro;
- propostas PDF oficial LEV e Excel IE, IEP, IEV e MN;
- auditoria de mutações e backups com restauração;
- financeiro, bancos, notas fiscais, projetos, protocolos, instalações, estoque, pessoas, usuários e relatórios.

## Início local

1. Copie `.env.example` para `.env`.
2. Defina `AUTH_SECRET`, `ADMIN_TOKEN`, `INITIAL_ADMIN_USERNAME` e `INITIAL_ADMIN_PASSWORD`.
3. Para desenvolvimento sem banco, ative `STORAGE_MODE=local`.
4. Execute:

```bash
npm install
npm run dev
```

Abra `http://localhost:5173`.

## Produção

Produção exige `DATABASE_URL`, `AUTH_SECRET` e `ADMIN_TOKEN`. O servidor encerra a inicialização se essas variáveis estiverem ausentes. Consulte `DEPLOY-PRODUCAO-v5.md`.

## Verificação

```bash
npm test
npm run check
npm run build
npm run verify
```

Antes do uso real, execute homologação com cópia anonimizada dos dados, teste de restauração e teste simultâneo com os usuários-chave.
