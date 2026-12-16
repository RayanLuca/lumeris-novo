# Revisão v2.11.0

Correções objetivas encontradas na revisão estática:

1. Inputs React com `value` fixo sem `onChange` podiam ficar somente leitura. Convertidos para `defaultValue` nos formulários afetados, incluindo valor da oportunidade, valores de projeto, venda, nota fiscal, transações e APIs bancárias.
2. Estrutura CRM antiga mantinha IDs duplicados (`opportunityValue`, `opportunityStage`, etc.). IDs da estrutura explicitamente não usada foram isolados.
3. Existiam duas declarações antigas de `openOpportunityDialog`/`saveOpportunity`. As antigas foram renomeadas para evitar colisão com a implementação empresarial atual.
4. Nova tela interna de detalhes de custos: ao clicar em um card de projeto em Financeiro > Custos do Projeto, abre uma tela dedicada com histórico completo, categorias e notas fiscais.
5. Histórico unificado evita duplicar NF já ligada a um lançamento financeiro.

Validações automatizadas do pacote são executadas antes da entrega.
