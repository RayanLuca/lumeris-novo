# Lumeris ERP v2.17.2 — Autosave do Backlog CRM

- Arrastar uma oportunidade entre etapas do Backlog atualiza a interface imediatamente.
- A mudança dispara persistência imediata e aguarda confirmação do PostgreSQL.
- A movimentação entra no histórico da oportunidade com data/hora, usuário, etapa anterior e nova etapa.
- O realtime continua propagando a revisão confirmada aos demais usuários.
- Se o servidor não confirmar a gravação, o card retorna à etapa anterior e o histórico provisório é removido.
- Uma atualização de background busca novamente a versão autoritativa do PostgreSQL após falha.
- Nenhum botão Salvar é necessário para movimentações do Backlog.
