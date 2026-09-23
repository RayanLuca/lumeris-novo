# Lumeris ERP v3.4.2 — Financeiro por projeto em nova aba

## Correção principal
A v3.4.1 alterava a tela interna, mas não reproduzia o comportamento solicitado de abrir o detalhamento em uma nova aba do navegador.

## Mudanças
- O card inteiro do projeto em **Saúde financeira dos projetos** abre o financeiro completo em uma nova aba.
- O card inteiro em **Financeiro por projeto** também abre a mesma aba detalhada.
- A nova aba é restaurada por URL (`view=detalhecustoprojeto&project=...`) e carrega os dados autoritativos sincronizados do servidor.
- O detalhamento mostra A Receber, A Pagar, histórico de custos, categorias, notas fiscais, banco e estoque vinculados ao projeto.
- Foi criado um card destacado **Cadastrar gasto** no topo do Controle Financeiro e Custos; ele leva ao formulário completo já existente.
- O formulário de Cadastrar Gasto foi preservado e continua criando lançamento A Pagar vinculado ao projeto com confirmação no servidor.
- Nenhuma nova cópia de dados foi criada; a sincronização convergente existente continua sendo a fonte de verdade.
