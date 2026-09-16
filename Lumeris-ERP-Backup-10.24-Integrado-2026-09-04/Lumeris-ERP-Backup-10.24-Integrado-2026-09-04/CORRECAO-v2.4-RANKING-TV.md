# Lumeris ERP v2.4 — Ranking TV

Alteração isolada nas telas **TV Mês** e **TV Ano** do Rank de Vendas.

## Problema
A tela principal do Rank de Vendas recebia o estado atual do PostgreSQL, enquanto o modo TV carregava somente o cache local. Desde a arquitetura servidor-autoritativo, o cache local guarda apenas informações mínimas e não contém `salesRankingEntries`, fazendo o ranking da TV aparecer vazio.

## Correção
- TV Mês e TV Ano consultam `/api/sync` antes de renderizar.
- Utilizam o mesmo estado PostgreSQL do ranking principal.
- O botão **Atualizar vendas** também consulta diretamente o estado atual do servidor.
- A sessão da janela que abriu a TV pode ser reutilizada na mesma origem sem colocar token na URL.
- Nenhum módulo de Estoque, Financeiro, CRM, Clientes, Vendas ou demais telas foi alterado funcionalmente.
