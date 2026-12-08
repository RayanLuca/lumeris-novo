# Ajustes de notificações e conversas — 30/10/2026

- Removidos os itens Notificações e Conversas da sidebar; os acessos ficam nos ícones de sino e envelope no topo, com contadores de itens não lidos.
- Notificações deixam de ser distribuídas ao usuário que realizou a alteração. A API, os contadores e as ações de leitura também ignoram registros antigos em que autor e destinatário sejam o mesmo usuário.
- A lista de participantes do chat consulta o cadastro global de usuários e retorna apenas os campos públicos necessários, sem hashes ou segredos.
- A página Conversas carrega participantes, projetos e sessão quando é aberta já autenticada. Isso corrige a tentativa anterior de carregar participantes antes do login, que deixava a seleção permanentemente vazia.
- A seleção esclarece que usuários habilitados aparecem mesmo quando estão offline e exibe erros reais de carregamento, em vez de ocultá-los.
- Testes: `communication-notifications.test.js` e `collaboration-people.test.js`.
