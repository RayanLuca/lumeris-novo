# Lumeris ERP v4.1 — correção Vercel + Render

## O que foi corrigido
- Vercel passa a hospedar somente o frontend estático.
- O frontend usa `VITE_API_BASE_URL` para enviar `/api/*` ao backend persistente.
- Socket.IO usa a mesma URL do backend e não tenta mais abrir `/realtime` na Vercel.
- Token Bearer continua sendo anexado automaticamente às chamadas autenticadas.
- `render.yaml` foi incluído para criar o backend Docker no Render.
- O backend mantém PostgreSQL/Neon como fonte autoritativa.
- Catálogo de propostas corrigido para LE, LSS e LMS.

## Render — variáveis obrigatórias
`DATABASE_URL`, `WEB_ORIGIN`, `INITIAL_ADMIN_PASSWORD`. O `AUTH_SECRET` pode ser gerado pelo blueprint.
`WEB_ORIGIN` deve conter a URL exata da Vercel, por exemplo `https://lumeris-novo.vercel.app`.

## Vercel — variável obrigatória
`VITE_API_BASE_URL=https://SEU-SERVICO.onrender.com`

Depois de alterar `VITE_API_BASE_URL`, faça novo deploy da Vercel, pois é variável de build do Vite.

## Recuperação administrativa
Ative `ADMIN_RECOVERY_ENABLED=true` temporariamente no Render apenas se precisar recuperar o acesso. Depois do acesso administrativo normal, volte para `false`.
