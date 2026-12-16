# Correção v13 — identidade da proposta e dados do cliente

## Problema
Os templates oficiais continham dados de exemplo e fórmulas/caches que podiam reapresentar o cliente do arquivo original durante a conversão para PDF. Além disso, o CRM podia enviar um cliente diferente do nome atualmente visível no campo pesquisável da oportunidade.

## Correções
- LE: grava o cliente diretamente nas células visíveis da aba Proposta e também na aba Dados.
- LMN: grava o cliente nos dois blocos de identificação do template, eliminando os dados de exemplo dos dois lados.
- LSS: mantém os preços do template e adiciona o cliente atual em área textual livre do cabeçalho.
- Workbook: força recálculo automático ao abrir/converter e remove calcChain antigo.
- CRM: resolve o cliente pela opção atualmente selecionada na tela, pelo ID salvo e, como fallback, pelo nome visível.
- Geração PDF e XLSX passam a usar a mesma identidade de cliente.
