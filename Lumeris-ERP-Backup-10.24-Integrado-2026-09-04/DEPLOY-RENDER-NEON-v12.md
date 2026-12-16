# Deploy v12 no Render + Neon

1. Suba o conteúdo desta pasta para a branch `main` do mesmo repositório GitHub.
2. Mantenha o mesmo Web Service no Render.
3. Mantenha a mesma variável `DATABASE_URL` que aponta para o Neon atual.
4. Build: `npm ci --include=dev && npm run build`.
5. Start: `npm start`.
6. Não execute `npm run import-data`.
7. No primeiro start, o backend cria as tabelas v12 e migra automaticamente os dados atuais de `sync_state`.
8. Abra `/api/health`. O campo `database.architecture` deve ser `normalized-record-store` e `protocolVersion` deve ser `17`.
9. Feche as abas antigas, abra a aplicação novamente e faça Ctrl+F5 uma vez.
10. Confirme na lateral `Enterprise v12.0`.

## Validação rápida

Abra dois navegadores com usuários diferentes. Crie um cliente no A, confirme que aparece no B sem F5 e depois atualize os dois navegadores. Repita criação, edição e exclusão no sentido inverso. Faça também um teste em CRM, Estoque, Financeiro e Projetos.
