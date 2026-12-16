# Correção — Custos de Bancos e Instalações por Projeto

## O que foi corrigido
- Saídas classificadas na tela **Bancos** e vinculadas/rateadas a um projeto passam a aparecer imediatamente em **Custos do Projeto**.
- Ao conciliar uma saída bancária com uma conta a pagar, o vínculo/rateio do projeto é propagado para a transação financeira.
- Custos de **mão de obra própria** e **terceirização** cadastrados em **Instalações** passam a atualizar imediatamente o custo do projeto selecionado.
- Materiais baixados do estoque pela instalação continuam entrando no custo do projeto pelo fluxo de estoque existente.
- O cache interno de rateios por projeto agora é invalidado antes da atualização das telas de custos, evitando exibir valores antigos após um novo lançamento.
- A classificação bancária agora aguarda confirmação do backend antes de informar sucesso.

## Fluxo esperado
1. Bancos > Classificar movimento de saída > selecionar Projeto (ou Rateio) > Salvar.
2. Custos do Projeto > abrir o mesmo projeto: o lançamento bancário deve constar no realizado.
3. Instalações > Novo serviço/instalação > selecionar Projeto > informar mão de obra/terceirização e/ou materiais > Salvar.
4. Custos do Projeto > abrir o projeto: os novos custos devem constar imediatamente.
