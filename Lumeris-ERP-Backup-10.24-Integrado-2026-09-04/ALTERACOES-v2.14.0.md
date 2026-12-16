# Lumeris ERP v2.14.0

## Contas a Receber + Contas a Pagar
As duas telas foram reunidas em uma única tela chamada `Contas a Receber / Pagar`.

Inclui:
- resumo de valores em aberto;
- valores vencidos;
- listas separadas e fáceis de visualizar;
- filtros independentes;
- novos lançamentos;
- editar, baixar/reabrir e excluir;
- exportar CSV.

## Bancos + Projetos
A tela Bancos passa a atualizar os projetos sempre que for aberta ou um movimento for classificado.

Fluxo:
Venda -> Projeto automático -> Bancos -> Classificar movimento -> Projeto / centro de custo.

Também continua disponível o rateio de um movimento entre vários projetos.

## Instalações + Mão de obra
Ao salvar uma instalação vinculada a um projeto, os custos informados da equipe e da terceirização passam a gerar/atualizar um custo direto do projeto.

O lançamento:
- fica ligado pelo `projectId`;
- aparece em Custos do Projeto;
- aparece em Visualizar custos do projeto;
- usa a categoria `Mão de obra`;
- é atualizado ao editar a instalação;
- é removido quando a instalação é excluída.

Esse custo é gerencial e não cria uma segunda saída de caixa automaticamente.

## Fluxo integrado
CRM -> Ganho -> Vendas -> Cadastro da venda -> Ranking -> Projeto

Projeto ->
- Custos do Projeto
- Visualizar custos do projeto
- Estoque
- Bancos
- Instalações
- Contas a Receber / Pagar
