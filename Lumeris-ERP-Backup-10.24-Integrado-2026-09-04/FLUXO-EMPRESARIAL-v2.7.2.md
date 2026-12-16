# Fluxo empresarial v2.7.2

## Regra central
CRM é a origem comercial, mas não cria diretamente o pós-venda.

CRM -> Vendas -> Projeto/Financeiro -> Planejamento de materiais -> Estoque/Compras -> Custos adicionais.

## Ao confirmar a venda
- cria contas a receber;
- cria automaticamente o projeto;
- vincula CRM, venda, projeto e processo;
- gera custos previstos da proposta no Contas a Pagar;
- alimenta Controle Financeiro.

## Projetos
Cada projeto em aberto possui planejamento de materiais:
- separar do estoque;
- comprar;
- automático conforme saldo.

Itens marcados para compra geram um custo previsto no Financeiro.

Custos adicionais cadastrados pelo responsável de projetos geram Conta a Pagar vinculada ao projeto e atualizam o orçamento do projeto.
