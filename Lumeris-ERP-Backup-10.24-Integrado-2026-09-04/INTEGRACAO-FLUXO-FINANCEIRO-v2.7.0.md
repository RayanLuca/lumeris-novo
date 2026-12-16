# Lumeris ERP v2.7.0 — Fluxo integrado e Controle Geral Financeiro

## Integração de ponta a ponta
O fluxo de oportunidade ganha agora consolida os vínculos entre oportunidade, contrato, projeto, centro de custo, venda, contas a receber, protocolo e instalação. Os registros recebem os mesmos IDs de referência para permitir rastreabilidade entre módulos sem duplicação.

O projeto criado pelo CRM passa a receber automaticamente o orçamento inicial calculado a partir da proposta comercial (kit, materiais, mão de obra, deslocamento, extras, imposto e comissão) e a margem-alvo definida na proposta.

As parcelas criadas a partir da venda são vinculadas ao projeto, oportunidade e contrato. Protocolos e instalações carregam os mesmos vínculos. Movimentos de estoque originados da instalação recebem projeto/oportunidade/contrato. Notas fiscais vinculadas a essas transações herdam os vínculos do processo.

## Nova tela Controle Financeiro
Disponível no menu Financeiro. Mostra:
- saldo bancário consolidado;
- entradas e saídas efetivas de caixa;
- contas a receber e a pagar;
- caixa projetado;
- orçamento x custo realizado por projeto em aberto;
- percentual utilizado do orçamento;
- desvio em reais;
- recebido, a receber e a pagar por projeto;
- resultado bruto;
- alertas de estouro de orçamento, ausência de orçamento, inadimplência e pressão de caixa;
- filtros por período, projeto e situação do orçamento.

## Regras de orçamento
Verde: abaixo de 85% do orçamento.
Amarelo: de 85% até 100%.
Vermelho: acima de 100%.
Sem orçamento: projeto ainda não possui custo previsto.

## Compatibilidade
Mantidos CRM privado/multiusuário, realtime PostgreSQL/Neon, configurações de proposta, estoque e baixa automática por instalação.
