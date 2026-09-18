# v2.6.2 — Estoque com abas limpas

## Itens
Mantém a visão geral e os cards de categorias.
A tabela antiga de itens e o formulário fixo de cadastro abaixo dos cards foram removidos da visualização.
O detalhe da categoria e seus filtros continuam disponíveis ao clicar em um card.

## Entrada de Material
Exibe somente o formulário de entrada.
A lista de últimas entradas foi retirada da visualização.

## Saída de Material
Exibe somente o formulário de saída.
A lista de últimas saídas foi retirada da visualização.
Projeto de destino é preenchido com os projetos cadastrados em `state.projects` que ainda estão em aberto.

## Necessidade de Compra
Exibe somente cards por categoria.
Dentro de cada card aparecem exclusivamente materiais classificados como `urgent` (vermelho).

## Preservado
Sincronização realtime, Neon/PostgreSQL, baixa automática por instalação e demais módulos.
