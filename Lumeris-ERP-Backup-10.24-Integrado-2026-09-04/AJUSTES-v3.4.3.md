# Lumeris ERP v3.4.3 — status em tempo real na Visualização Geral

- Mudanças de etapa nos kanbans setoriais continuam sendo confirmadas no backend antes de serem consideradas salvas.
- Após a confirmação, a aplicação dispara uma atualização imediata das telas de Visualização Geral/Detalhe quando elas estiverem abertas.
- Outras abas do mesmo navegador recebem a revisão imediatamente via `BroadcastChannel`.
- Outros computadores consultam a revisão autoritativa do Neon automaticamente a cada 3 segundos, sem F5.
- O campo de busca e o seletor da Visualização Geral não bloqueiam mais a chegada de atualizações remotas.
- No detalhe do projeto, cards que estavam expandidos permanecem abertos quando um novo status chega, evitando que a tela “pule” durante a atualização.
- Mudanças de status de Protocolos também notificam a Visualização Geral após confirmação do servidor.
