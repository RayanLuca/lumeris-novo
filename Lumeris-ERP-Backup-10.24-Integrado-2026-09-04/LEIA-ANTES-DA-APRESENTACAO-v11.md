# Lumeris ERP Enterprise Stable v11.0

Versão de estabilização para apresentação e operação assistida.

## Correções centrais
- Todas as chamadas `/api/*` do motor legado recebem o Bearer token da sessão.
- Frontend, backend, health check e Socket.IO compartilham o protocolo 16.
- Se outra pessoa gravar enquanto esta aba também grava e houver salto de revisão, a aba recarrega a fotografia autoritativa do Neon antes de continuar.
- A identidade do cliente de sincronização possui fallback em memória; quota ou bloqueio de localStorage não impedem COMMIT.
- Mantidas as correções de conflito por registro, fila em memória, heartbeat, LISTEN/NOTIFY e confirmação remota.

## Publicação no Render
- Build: `npm ci --include=dev && npm run build`
- Start: `npm start`
- Não executar `npm run import-data` em produção existente.
- Manter a mesma `DATABASE_URL` do Neon.

## Antes da apresentação
1. Aguarde o Render mostrar `Live`.
2. Abra `/api/health` e confirme `ok: true`, `database.ok: true` e `protocolVersion: 16`.
3. Feche todas as abas antigas e abra novamente a aplicação; use `Ctrl+F5` uma vez.
4. Confirme na barra lateral `Enterprise Stable v11.0` nos dois navegadores.
5. Faça CRUD A→B e B→A em Clientes, CRM, Estoque, Financeiro, Projetos e Protocolos.
6. Após cada criação, use F5 e confirme que o registro permanece.

## Limitações conhecidas não bloqueantes do ERP principal
- Santander ainda não está configurado no backend.
- Consulta Receita/SEFAZ depende de certificado/configuração e a chamada real ainda não está implementada.
