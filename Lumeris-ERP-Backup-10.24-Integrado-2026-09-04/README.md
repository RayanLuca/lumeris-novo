# Lumeris ERP v3 — Híbrido Estável

Aplicação nova que combina o frontend React e os fluxos da segunda aplicação com o backend serverless e o armazenamento PostgreSQL central da primeira aplicação.

## Arquitetura

- Frontend: React 18 + Vite.
- API: Express executável localmente e compatível com função serverless da Vercel.
- Banco: PostgreSQL/Neon, usando a tabela `sync_state` compatível com a primeira aplicação.
- Sincronização: patches por registro, confirmação idempotente e consulta de revisão a cada cinco segundos.
- Segurança: token assinado, permissões verificadas no servidor e CRM filtrado por proprietário.

Não usa Socket.IO. Isso é intencional: conexões persistentes não são adequadas ao backend serverless da Vercel.

## Configuração

1. Instale o Node.js 22.
2. Copie `.env.example` para `.env`.
3. Configure `DATABASE_URL`, `AUTH_SECRET` e `INITIAL_ADMIN_PASSWORD`.
4. Execute `npm install`.
5. Execute `npm run dev`.

Frontend local: `http://localhost:5173`  
API local: `http://localhost:8787`

## Banco existente

Se `DATABASE_URL` apontar para o banco utilizado pela primeira aplicação, o estado atual da tabela `sync_state` será reutilizado. Faça um backup antes de trocar uma implantação de produção.

### Dados integrados em 21/09/2026

O pacote contém `server/data/initial-state-2026-09-21.json`. Em um banco completamente vazio, esse estado é carregado automaticamente na primeira inicialização. O backup possui 1.027 pessoas, 59 oportunidades, 11 vendas, 199 projetos, 535 transações, 181 protocolos, 48 instalações, 613 itens de estoque e 10 usuários.

Se o banco já possuir dados, a inicialização automática não o altera. Para restaurar deliberadamente o backup, execute:

```bash
npm run restore:backup -- --force
```

Antes da substituição, o comando grava o estado existente em `sync_state_backups`.

## Vercel

- Framework preset: Vite.
- Build command: `npm run build`.
- Output directory: `dist`.
- Node.js: 22.x.
- Variáveis obrigatórias: `DATABASE_URL`, `AUTH_SECRET`, `INITIAL_ADMIN_USERNAME`, `INITIAL_ADMIN_PASSWORD` e `WEB_ORIGIN`.

## Comandos de verificação

```bash
npm run check
npm test
npm run build
```

## Observações

- Somente o backup solicitado de 21/09/2026 foi incluído como estado inicial; exports e backups antigos não fazem parte do pacote.
- A integração Conta Azul permanece visível, mas exige uma implementação OAuth e credenciais próprias antes de ser ativada.
- A geração de propostas mantém os templates LE, LMN e LSS e o mecanismo visual/PDF do frontend.
