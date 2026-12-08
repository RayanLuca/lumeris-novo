# v2.5.3 — Configuração de propostas sem record_conflict

A tela de configuração de propostas agora possui escrita dedicada no backend.

- `GET /api/proposal-settings`: leitura para todos os usuários autenticados.
- `POST /api/proposal-settings`: escrita exclusiva do administrador.
- A gravação é feita diretamente e de forma atômica no PostgreSQL.
- Não usa `baseChecksum` nem `record_conflict`.
- Após salvar, o backend incrementa a revisão e publica `state:changed` para o realtime.

Isso é apropriado porque a tela é administrativa e existe uma única fonte autoritativa para os parâmetros comerciais.
