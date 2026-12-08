# Alterações — 16/10/2026

## Importação de estoque
- Leitura tolerante a variações internas do nome da aba e cabeçalho localizado nas primeiras 20 linhas.
- Reconhecimento das colunas do modelo `Base_Estoque`: CÓDIGO, ITEM, CATEGORIA, MÍN, MÁX, SALDO ATUAL e CUSTO MÉDIO.
- Códigos repetidos são permitidos quando o nome da peça é diferente; duplicidade exata (código + item) impede a importação.
- O catálogo só é substituído após validação, confirmação do usuário e confirmação de gravação pelo servidor.
- Histórico de movimentações é preservado e itens correspondentes preservam o ID; itens ausentes na planilha deixam de fazer parte do catálogo atual.
- A planilha importada manualmente não é sobrescrita automaticamente pela base embutida.

## Busca e saldo
- Novo campo de busca global por nome, código, descrição e categoria na tela de Estoque.
- O saldo de um item existente fica somente leitura na edição; saldo inicial pode ser informado no cadastro e as alterações posteriores usam entradas/saídas.

## CRM / empresa do projeto
- Ao marcar uma oportunidade como ganha, abre o fluxo de pós-venda para escolher Lumeris (padrão) ou Iluminar.
- A escolha fica gravada na oportunidade e é propagada para projeto, venda, contas a receber/pagar geradas no fluxo, instalação e protocolo.
- A empresa passa a aparecer também na lista de projetos.

## Validação
- A aplicação foi revisada para manter a confirmação remota antes de reportar a importação como concluída. Testes automatizados/build devem ser executados no ambiente que tenha as dependências instaladas.


Complemento de validação: o campo de busca foi inserido no JSX visível (não apenas CSS/lógica); os campos `stockManualImportAt` e `stockManualImportSource` foram incluídos nos escopos de sincronização do cliente e do servidor; e a atualização da planilha integrada mantém uma função separada de mesclagem, sem conflitar com a importação manual que substitui o catálogo.
