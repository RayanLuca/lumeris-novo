# Atualização no Render — v9

1. Substitua o código da versão anterior pelos arquivos da v9 dentro do mesmo diretório usado pelo Render.
2. Não copie `.env` nem `node_modules`.
3. Faça commit e push para a branch `main`.
4. Build Command: `npm ci --include=dev && npm run build`
5. Start Command: `npm start`
6. Aguarde `Live`.
7. Em todos os navegadores antigos, faça `Ctrl + F5` uma vez.
8. Teste criação, edição e exclusão com dois navegadores diferentes. Após F5 em ambos, os registros devem permanecer.
9. Não execute `npm run import-data` durante esta atualização.
