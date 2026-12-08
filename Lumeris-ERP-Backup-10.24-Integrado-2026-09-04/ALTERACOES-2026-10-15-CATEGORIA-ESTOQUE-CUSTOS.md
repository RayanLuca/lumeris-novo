# Alterações solicitadas — 15/10/2026

## 1. Categoria em contas a pagar/receber
- O campo Categoria agora segue o padrão de um seletor, visualmente alinhado ao campo Grupo DRE.
- Adicionada a ação Nova categoria, que permite inserir uma categoria para o lançamento.
- Categorias usadas em lançamentos anteriores são reapresentadas nas opções; a categoria nova fica persistida quando a conta é salva.

## 2. Saída de material
- Adicionados campos somente leitura para custo unitário e valor total.
- O custo unitário é obtido do custo médio cadastrado do item selecionado.
- O total é recalculado como quantidade × custo unitário enquanto o formulário é preenchido.

## 3. Legibilidade do nome/código do item
- Ajustado o campo pesquisável do item para reservar espaço para o ícone de pesquisa e evitar que o texto fique sobreposto.
- O campo mantém largura flexível e truncamento visual em telas menores.

## 4. Detalhes do custo do projeto
- No histórico completo de custos e na lista de contas a pagar do projeto, os consumos originados do estoque agora mostram quantidade e custo unitário, além do valor total já exibido.
- São utilizados os campos `stockQuantity` e `stockUnitCost` do lançamento original, sem recalcular custos históricos usando o custo atual do estoque.

## Validação
- `node --check public/legacy/app.js`: aprovado.
- `npm run check`: aprovado.
- Build Vite: não executado, pois a instalação das dependências não foi concluída neste ambiente.
- Testes visuais e de persistência conectados ao banco real: ainda precisam ser executados em homologação.
