# v3.4.7 — correção definitiva de atualização da Visualização Geral

- Corrigido cache legado: versões 3.4.5/3.4.6 ainda carregavam `/legacy/app.js?v=3.4.4-status-alerta-tempo`.
- O cache-buster agora é calculado automaticamente a partir da versão + hash do conteúdo dos scripts legados.
- `/legacy/*` passou a ser servido com `Cache-Control: no-store` no Vercel.
- APIs recebem `Cache-Control: no-store`.
- `/api/project-overview/:projectId` sempre devolve o recorte autoritativo atual do projeto, sem depender da revisão global para responder `notModified`.
- O detalhe consulta o backend com `credentials: same-origin` e `cache: no-store`.
- Mantida atualização automática dos status e alerta amarelo após 15 dias sem atualização.
