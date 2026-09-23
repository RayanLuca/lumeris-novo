# Lumeris ERP v3.4.1 — Financeiro por projeto

## Alterações desta versão

- Os cards de **Saúde financeira dos projetos** no Controle Financeiro e Custos agora abrem diretamente a tela financeira completa do projeto.
- Os cards de **Custos dos projetos** continuam abrindo a mesma tela detalhada.
- O card/formulário **Cadastrar gasto** foi mantido no Controle Financeiro e Custos.
- A tela financeira do projeto mantém separadas as listas de **Contas a Receber** e **Contas a Pagar**, com ações de baixa, reabertura, edição e exclusão.
- A visão detalhada passou a exibir também:
  - valores recebidos;
  - valores a receber;
  - valores a pagar;
  - notas fiscais de receita e despesa vinculadas;
  - entradas e saídas bancárias vinculadas;
  - movimentações de estoque vinculadas;
  - histórico de custos e composição por categoria.
- Vínculos indiretos são apresentados sem oferecer uma ação de desvinculação incorreta. Ex.: um movimento bancário ligado ao projeto por uma conta financeira permanece controlado pela conta financeira de origem.
- O protocolo de sincronização multiusuário permanece na versão **v23**. Nenhuma nova fonte de verdade ou armazenamento paralelo foi criada.

## Sincronização

O cadastro de gasto continua usando `persistAndConfirm("financeiro")`, preservando o fluxo de confirmação no servidor e a proteção contra conflitos concorrentes introduzida na v3.3.5.

## Validação

- `npm run check`: aprovado.
- Testes específicos v3.4.0 + v3.4.1: 8/8 aprovados.
- A suíte completa que depende de PostgreSQL não pôde terminar neste ambiente porque o módulo `pg` não está instalado no sandbox.
