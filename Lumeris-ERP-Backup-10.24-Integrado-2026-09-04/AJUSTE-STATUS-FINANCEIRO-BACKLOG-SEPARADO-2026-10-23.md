# Ajuste do Status Financeiro — 23/10/2026

- Os cards das colunas do backlog financeiro voltaram ao formato original, sem embutir as informações das contas nos mesmos cards.
- Os projetos e seus lançamentos a pagar/receber agora aparecem em uma tabela separada abaixo do backlog.
- A tabela de lançamentos é filtrada pelo período selecionado e não usa a classificação do backlog para excluir projetos com contas em aberto.
- O indicador foi renomeado para **Total aberto** e conta projetos com pelo menos um lançamento a pagar/receber em status `aberto`, independentemente de o projeto estar marcado como Aberto, Novo ou Encerrado.
- Valores de lançamentos distribuídos entre vários projetos consideram o valor alocado a cada projeto.

## Verificação

- `npm run check`: passou.
- `server/tests-v3/user-requested-modules-tv-finance-stock.test.js`: 7/7 passaram.
- Suite total de estabilidade: 91/94 passaram; duas suítes não iniciaram porque `pg` não está instalado no ambiente e um teste existente de importação de estoque espera um timeout antigo de 90000 ms, enquanto o código atual está em 55000 ms. Esses pontos são independentes do ajuste do Status Financeiro.
- Build Vite não executado porque as dependências de frontend não estão instaladas no ambiente.
