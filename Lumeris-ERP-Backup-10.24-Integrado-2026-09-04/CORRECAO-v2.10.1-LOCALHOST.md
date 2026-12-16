# Correção localhost v2.10.1

## Causa encontrada
O Vite estava configurado com proxy usando o prefixo `/api`.

Isso fazia a requisição do arquivo estático:

`/api-service.js`

ser enviada indevidamente para a API Node em `localhost:8787`, em vez de ser
servida pelo Vite a partir de `public/api-service.js`.

Resultado:
`Falha ao carregar /api-service.js?...`

## Correção
O proxy passou de:

`/api`

para:

`/api/`

Assim:
- `/api/auth/login` -> backend 8787
- `/api/data` -> backend 8787
- `/api/sync` -> backend 8787
- `/api-service.js` -> arquivo estático do Vite

## Execução
npm install
npm run dev

ou:

npm run local

Depois abra:
http://localhost:5173
