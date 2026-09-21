# Lumeris ERP v4.0.0 — Multiusuário Limpo

Esta versão foi enxugada para manter **um único backend autoritativo** e reduzir conflitos entre implementações antigas.

## Arquitetura ativa
- Frontend: React + Vite, com telas separadas em `src/pages`.
- Backend: Express em `server/index.js`.
- Banco: PostgreSQL/Neon (`server/core/database.js`).
- Sincronização: protocolo v22 em `server/core/state-store.js` + cliente em `public/legacy/app.js`.
- Vercel: `api/index.js` reutiliza exatamente o mesmo backend Express.

## O que foi removido
- Backend/repository antigo paralelo (`server/repository.js`).
- Barramento realtime/enterprise antigo e APIs de sync duplicadas.
- Testes de arquiteturas antigas que já não representavam o runtime atual.
- `public/app.js`, cópia duplicada do motor legado que não era carregada pelo React.
- `dist/` antigo; ele deve sempre ser recriado por `npm run build`.
- Documentação histórica acumulada de dezenas de versões anteriores.

## Melhorias de estabilidade
- PostgreSQL continua sendo a fonte de verdade; cache do navegador não substitui o servidor.
- Escritas usam mutation ID idempotente e confirmação de revisão.
- Atualizações são parciais por campos/revisão quando possível.
- CRM privado continua isolado por usuário e visível ao administrador conforme as regras existentes.
- Respostas `/api`, `/health` e `/ready` agora usam `Cache-Control: no-store`.
- ETag do Express foi desativado para evitar respostas 304/cache indevido em endpoints dinâmicos.
- Vercel e servidor local usam o mesmo código de API, evitando dois comportamentos diferentes.

## Instalação
1. `npm install`
2. Copie `.env.example` para `.env` no desenvolvimento local.
3. Configure `DATABASE_URL`, `AUTH_SECRET` e as demais variáveis necessárias.
4. Desenvolvimento: `npm run dev`
5. Produção: `npm run build`
6. Validação: `npm run check`

## Vercel + Neon
Mantenha `DATABASE_URL` nas Environment Variables da Vercel. Não use outro backend de sync em paralelo. O arquivo `vercel.json` já direciona `/api/*` para `api/index.js`.

## Regra importante
Não reintroduza `server/repository.js`, `server/api/sync.js` ou outro mecanismo de sincronização paralelo. Toda gravação compartilhada deve passar pelo `server/core/state-store.js`.
