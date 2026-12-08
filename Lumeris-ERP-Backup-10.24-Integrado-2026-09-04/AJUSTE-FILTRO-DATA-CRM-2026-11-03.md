# Ajuste do filtro de datas do CRM — 03/11/2026

- Adicionado seletor `Filtrar período por` com as opções `Data de fechamento` e `Data de criação`.
- O intervalo inicial/final passa a usar a data escolhida no seletor.
- Em `Data de criação`, o CRM filtra oportunidades de todas as etapas usando `createdAt` (com compatibilidade para `createdDate`, `created_at` e `date`).
- Em `Data de fechamento`, mantém-se o comportamento anterior: considera oportunidades ganhas e a data efetiva de fechamento.
- O botão `Limpar filtros` retorna o seletor para `Data de fechamento`, preservando o padrão anterior.
