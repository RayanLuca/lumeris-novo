# v2.18.3 — Proteção de formulários durante sincronização

- Atualizações remotas em background são adiadas enquanto houver um `dialog` aberto.
- Campos `input`, `select`, `textarea`, combobox e contenteditable em edição também ficam protegidos contra rerender remoto.
- Ao fechar o modal ou sair do campo, a atualização remota pendente é retomada.
- O loop de realtime não tenta rerenderizar a interface a cada poucos milissegundos enquanto existe um rascunho ativo.
- Heartbeat de consistência reduzido para uma verificação a cada 30 segundos; o POST de gravação e a sincronização normal permanecem ativos.
- A regra foi aplicada tanto em `public/app.js` quanto em `public/legacy/app.js`.
