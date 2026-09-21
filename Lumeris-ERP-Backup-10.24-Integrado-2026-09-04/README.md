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

- Os ZIPs, exports e backups com dados empresariais das aplicações anteriores não foram incluídos.
- A integração Conta Azul permanece visível, mas exige uma implementação OAuth e credenciais próprias antes de ser ativada.
- A geração de propostas mantém os templates LE, LMN e LSS e o mecanismo visual/PDF do frontend.
