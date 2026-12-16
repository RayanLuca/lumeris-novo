# Teste de atualização simultânea

1. Configure `.env` com um PostgreSQL acessível.
2. Rode `npm install` e depois `npm run dev`.
3. Abra `http://localhost:5173` no Chrome e também no Edge/Firefox (ou janela anônima).
4. Entre com usuários permitidos.
5. Deixe os dois navegadores na mesma tela, por exemplo CRM ou Financeiro.
6. No navegador A, crie/edite um registro e salve.
7. O backend confirma a transação no PostgreSQL e emite `state:changed` pelo Socket.IO.
8. O navegador B recebe o evento e chama a sincronização remota imediatamente, sem esperar troca de tela ou intervalo de polling.
9. O indicador superior deve mudar para `Atualizado em tempo real` após a nova revisão ser aplicada.

Se o WebSocket não conectar, o Socket.IO tenta fallback para long polling. Para produção, hospede o backend Node em ambiente persistente que aceite conexões longas.
