# v2.7.4 — Fluxo atômico da venda

Problema encontrado: a v2.7.3 montava Ranking, Financeiro e Projeto na memória do navegador e depois tentava sincronizar quatro escopos pelo mecanismo genérico. O ranking podia ser confirmado enquanto os demais registros ficavam sem confirmação.

Correção:
- endpoint autenticado POST /api/sales/commit-flow;
- uma única transação PostgreSQL grava sales, salesRankingEntries, transactions, projects e costCenters;
- oportunidade CRM vinculada é atualizada na mesma transação;
- somente após COMMIT a venda é informada como concluída;
- frontend recarrega imediatamente o estado autoritativo do PostgreSQL;
- projeto recebe saleId/processId/contractValue;
- A Receber recebe projectId/processId/allocations;
- custos previstos da proposta viram A Pagar e alimentam expectedCosts;
- Controle Financeiro deriva os números desses mesmos projetos/transações.

Fluxo: CRM -> Vendas -> Ranking + A Receber + A Pagar previsto + Projeto + Controle Financeiro.
