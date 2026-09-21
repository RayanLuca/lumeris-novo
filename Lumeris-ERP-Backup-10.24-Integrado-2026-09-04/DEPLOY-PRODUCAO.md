# Passo a passo de produção

## 1. Banco
Crie/tenha um PostgreSQL persistente. Se a aplicação atual já contém os dados que devem ser preservados, use a mesma `DATABASE_URL`.

## 2. Variáveis
Copie `.env.example` para `.env` e configure no mínimo:

```env
NODE_ENV=production
PORT=8787
DATABASE_URL=postgresql://...
ADMIN_TOKEN=uma-chave-longa-aleatoria
WEB_ORIGIN=https://erp.seudominio.com.br
PG_POOL_MAX=15
```

Nunca envie `.env` para Git.

## 3. Teste antes do deploy

```bash
npm install
npm test
npm run verify
npm run build
```

## 4. Execução sem Docker

```bash
npm start
```

Teste:
- `/health`
- `/api/sync`
- `/api/proposals`

## 5. Execução Docker

```bash
docker compose up -d --build
```

Para produção, prefira apontar `DATABASE_URL` para um Postgres gerenciado e não expor a porta 5432 publicamente.

## 6. Proxy/HTTPS
Use Nginx, Caddy ou o proxy da plataforma com suporte a WebSocket. Encaminhe HTTP e o caminho `/realtime` para a mesma instância Node.

## 7. Teste simultâneo
Abra a URL em Chrome e Edge. Faça login em ambos. Altere um registro em A e confirme que B muda sem F5. Depois abra a mesma oportunidade para edição nos dois: o segundo navegador deve receber o aviso de edição em andamento.

## 8. Backup
Confirme que backups aparecem em `/api/admin/backups` usando o header `X-Admin-Token`. Faça um backup manual antes da entrada em produção e antes de atualizações importantes.

## 9. Rollout recomendado
Primeiro 2 usuários por um dia, depois 5-10 e então todo o time. Observe logs do servidor, uso do banco e erros no navegador.
