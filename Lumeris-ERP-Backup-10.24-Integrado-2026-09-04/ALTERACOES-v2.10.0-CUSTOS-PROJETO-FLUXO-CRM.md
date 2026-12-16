# v2.10.0

- Somente oportunidades em Ganho aparecem em Vendas.
- Confirmar a venda cria automaticamente o projeto e mantém os vínculos de CRM/Venda/Financeiro.
- Nova tela Financeiro > Custos do Projeto.
- Nova tela Projetos > Visualizar custos do projeto.
- Custos combinam gastos financeiros e NF de despesa sem dupla contagem.
- Cadastro de gasto gera A Pagar vinculado ao projeto.
- Execução local simplificada com `npm run local`.

## Localhost
1. Crie/ajuste `.env` na raiz com sua DATABASE_URL do Neon e variáveis de autenticação.
2. `npm install`
3. `npm run local`
4. Abra `http://localhost:5173`

`npm start` inicia o servidor em 8787 e serve a pasta `dist` quando ela já foi compilada. Para desenvolvimento/visualização, prefira `npm run local`.
