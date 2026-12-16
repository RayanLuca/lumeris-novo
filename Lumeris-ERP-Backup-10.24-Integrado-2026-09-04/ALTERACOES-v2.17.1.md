# Lumeris ERP v2.17.1 — Integração e Fluxo

- Nova oportunidade: valor comercial passa a vir de `proposal.investment`; o campo Valor separado foi removido da interface.
- Follow-up: status do próximo contato, total de contatos e resumo dos contatos recentes no card; histórico completo permanece no modal Registrar contato.
- Vendas: editor de contrato permite alterar cliente, descrição, data, valor total e parcelas/entrada vinculadas ao A Receber.
- Bancos: cadastro de conta recebe saldo inicial e data do saldo; a conta continua no estado central `bankAccounts`, utilizado pelos filtros, saldos e seletores.
- Classificação bancária: Nova nota fiscal permite cadastrar uma NF de despesa já vinculada ao projeto e selecioná-la na conciliação.
- Valor de oportunidade: persistência usa o investimento da proposta como fonte do valor do projeto/venda.
- Mantidas as correções anteriores de concorrência, confirmação no servidor, realtime, pós-venda integrado, permissões e Enter nos modais.

## Validação executada
`node --check public/app.js`, `node --check public/legacy/app.js` e `npm run check` passaram. O build Vite não foi executado porque o ZIP não contém `node_modules` e o ambiente não possui Vite instalado.

## Homologação obrigatória antes de produção
Testar com dois usuários simultâneos no Render/Neon: CRM, follow-up, pós-venda, edição de venda, criação de conta bancária, classificação + NF, estoque/instalação e custo consolidado do projeto; depois atualizar ambos os navegadores para confirmar persistência no PostgreSQL.
