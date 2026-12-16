# Lumeris ERP - Nova Base Realtime v2.0

Frontend preservado a partir da aplicacao recebida. Backend refeito para uso multiusuario com PostgreSQL como fonte unica de verdade e Socket.IO + PostgreSQL LISTEN/NOTIFY para atualizacao em tempo real.

Leia `ARQUITETURA-NOVA-REALTIME.md` antes do deploy.

## Render
- Build Command: `npm ci --include=dev && npm run build`
- Start Command: `npm start`
- Variaveis obrigatorias: `DATABASE_URL`, `AUTH_SECRET`, `WEB_ORIGIN`, `NODE_ENV=production`
- Node: 22.x

## Neon
Crie um banco PostgreSQL e copie a connection string para `DATABASE_URL` no Render.
Nao use armazenamento local do navegador ou disco efemero do Render como banco empresarial.

## Dados preservados
O arquivo `server/data/seed-state.json` contem o estado do backup recebido. Ele so e importado automaticamente quando `app_state_fields` estiver vazio. Depois disso, o PostgreSQL passa a ser a unica fonte de verdade.
