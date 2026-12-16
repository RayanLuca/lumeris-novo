# Alterações — Status Financeiro e Kanban (23/10/2026)

- Restauradas as quatro colunas do Kanban financeiro: **Status do pagamento**, **Pagamento pendente**, **Pagamento recebido** e **Concluído**.
- O movimento entre colunas grava a etapa do fluxo de pagamento e não sobrescreve o status operacional do projeto.
- Clicar em um projeto abre o modal de classificação, onde é possível selecionar **Em aberto**, **Novo** ou **Encerrado** e classificar o projeto como **LMN**, **LSS** ou **LE**. A opção IE é mantida apenas para preservar cadastros legados.
- A classificação e o status operacional ficam no registro do projeto e são salvos/sincronizados nos escopos de Projetos e Financeiro.
- O indicador **Total aberto** conta os projetos com data de cadastro no período selecionado, sem filtrar por status operacional ou estado das contas.
- O Kanban exibe quatro colunas em desktop e usa rolagem horizontal em telas menores/zoom ampliado.
- O backend passou a aceitar a etapa financeira `concluido`.

## Validação

- `npm run check`: aprovado.
- JSX de `LegacyOverlays.jsx` e `StatusFinanceiro.jsx`: analisado com TypeScript transpileModule, sem erros de sintaxe.
- Testes direcionados: 18/18 aprovados.
- Suíte ampla: 92/95 passaram; duas suítes não iniciam porque a dependência `pg` não está instalada neste ambiente e uma asserção antiga de estoque espera timeout de 90 s, enquanto o código atual usa 55 s. Esses três casos não são falhas da alteração do Kanban.
- O build do Vite não foi executado, pois Vite não está instalado na cópia de trabalho.
