# Correção Render/Neon v2.1

Esta versão corrige falhas HTTP 500 ao salvar quando o banco Neon já foi usado por versões antigas do Lumeris.

## Mudança principal

As tabelas internas da nova arquitetura agora ficam isoladas no schema PostgreSQL `lumeris_realtime_v2`. Isso evita colisão com tabelas `app_meta`, `app_mutations` e outras estruturas legadas existentes no schema `public`.

Na primeira inicialização da v2.1, se já existirem dados da v2.0 em `public.app_state_fields`, eles são copiados automaticamente para o novo schema. Se não existirem, o seed preservado no projeto inicializa o banco.

Não é necessário apagar o banco Neon.

## Render

Build Command: `npm ci --include=dev && npm run build`

Start Command: `npm start`

Mantenha `DATABASE_URL`, `AUTH_SECRET`, `WEB_ORIGIN` e `PG_SSL=true`.
