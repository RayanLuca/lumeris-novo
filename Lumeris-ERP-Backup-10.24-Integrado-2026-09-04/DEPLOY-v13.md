# Deploy v13 no Render

1. Suba o conteudo desta versao para a mesma branch `main` do GitHub.
2. Nao altere `DATABASE_URL` e nao crie outro banco Neon.
3. No Render, mantenha:
   - Build Command: `npm ci --include=dev && npm run build`
   - Start Command: `npm start`
4. Aguarde o status `Live`.
5. Abra `/api/health` e confirme que o servico esta OK.
6. Feche todas as abas antigas do ERP e abra novamente. Use `Ctrl+F5` uma vez em cada navegador.
7. Confirme na lateral `Enterprise Clean Realtime v13.0`.
8. Teste criar/editar/excluir em dois navegadores e pressione F5 depois para confirmar persistencia.

Nunca execute `npm run import-data` durante esta atualizacao.
