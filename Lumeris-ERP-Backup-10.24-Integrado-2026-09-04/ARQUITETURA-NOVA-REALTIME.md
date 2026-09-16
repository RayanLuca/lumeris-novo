# Lumeris ERP - Nova base realtime

Esta versao mantem o frontend existente, mas substitui o motor de persistencia por uma base servidor-autoritativa.

## O que mudou

- PostgreSQL e obrigatorio para execucao do backend.
- Cada campo de estado (CRM, estoque, projetos, financeiro etc.) e persistido separadamente em `app_state_fields`.
- Cada gravacao roda em transacao e recebe uma revisao global unica.
- `mutation_id` torna reenvios idempotentes: repetir a mesma requisicao nao duplica a alteracao.
- Merge de arrays e feito por registro, preservando alteracoes concorrentes em registros diferentes.
- Socket.IO continua sendo usado no navegador, mas os eventos sao originados por PostgreSQL `LISTEN/NOTIFY`, permitindo que varias instancias do backend compartilhem os mesmos eventos.
- Ao recarregar a pagina, o estado empresarial vem do PostgreSQL. `localStorage` nao e fonte oficial.
- O primeiro banco vazio e inicializado automaticamente com `server/data/seed-state.json`, extraido do backup recebido.

## Rodar localmente

1. `npm ci`
2. Copie `.env.example` para `.env` e configure um PostgreSQL, ou use `docker compose up --build`.
3. `npm run dev` para frontend Vite + API separada; ou `npm run build && npm start` para servir tudo pela porta da API.

## Render + Neon

No Render configure pelo menos `DATABASE_URL`, `AUTH_SECRET`, `WEB_ORIGIN` e `NODE_ENV=production`.
Use Build Command `npm ci && npm run build` e Start Command `npm start`.
O `WEB_ORIGIN` deve ser a URL final do Render, por exemplo `https://seu-servico.onrender.com`.

## Teste multiusuario

Abra a mesma URL em dois navegadores/perfis diferentes. Entre com usuarios validos. Crie ou altere um registro no navegador A. O status deve confirmar `Gravado no servidor · revisao N`; o navegador B recebe `state:changed` e recarrega os campos alterados. Depois atualize ambos com F5: o dado deve continuar presente por vir do PostgreSQL.
