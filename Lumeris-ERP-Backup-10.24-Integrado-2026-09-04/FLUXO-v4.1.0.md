# Lumeris ERP v4.1.0 — Fluxo empresarial restaurado

Ao confirmar uma venda, o fluxo atômico agora grava/vincula o mesmo projeto em:
- Vendas e Ranking
- A Receber e custos previstos/A Pagar
- Projetos e Centro de Custo
- Instalações
- Protocolos
- Estoque (o projeto passa a estar disponível como destino/origem operacional)
- Controle Financeiro e Custos do Projeto

A sincronização continua usando uma única fonte de verdade no PostgreSQL/Neon e o endpoint transacional `/api/sales/commit-flow`.
