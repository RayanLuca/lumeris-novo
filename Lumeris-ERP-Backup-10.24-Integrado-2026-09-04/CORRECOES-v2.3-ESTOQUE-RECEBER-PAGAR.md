# Lumeris ERP v2.3 — Estoque, A Receber e A Pagar

Esta versão parte da v2.2 e limita as correções aos módulos solicitados.

## Estoque
- Cadastro, edição, ativação/inativação, exclusão, entrada e saída aguardam confirmação do PostgreSQL antes de informar sucesso.
- Em falha de gravação, o estado visual é revertido para evitar que o usuário pense que algo foi salvo quando não foi.
- A sincronização continua usando o mecanismo global já existente (PostgreSQL + Socket.IO).

## A Receber
- Criação, edição, baixa/reabertura e exclusão agora aguardam confirmação do servidor.
- As importações históricas deixaram de ser reaplicadas em toda normalização do frontend; por isso uma dívida excluída não é recriada após F5.

## A Pagar
- Corrigido o erro do modal de novo lançamento quando não existe um item em edição (`item` nulo).
- Ao abrir Novo lançamento dentro de A Pagar, o tipo padrão passa a ser `pagar`.
- A tela abre mostrando todos os períodos, evitando parecer vazia quando os dados históricos estão fora do mês atual.
- Foi adicionada uma migração de backend de execução única que leva os dados históricos de contas a pagar para o PostgreSQL já existente sem apagar o banco. Após a migração, exclusões futuras permanecem definitivas.

## Migração
A migração usa o marcador `__migration_v23_finance_payables` no armazenamento interno do backend. Ela roda apenas uma vez. Isso permite restaurar as contas a pagar históricas na base já publicada sem reimportá-las novamente depois de uma exclusão.
