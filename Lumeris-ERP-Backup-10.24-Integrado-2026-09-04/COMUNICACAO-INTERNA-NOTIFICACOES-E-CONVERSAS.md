# Comunicação interna — notificações e conversas

## Funcionalidades

### Central de notificações
- Registra criação, alteração e remoção de registros nos principais fluxos do ERP.
- Exibe título, setor, descrição da mudança, autor e data/hora.
- Identifica mudanças de status por setor e mudanças de datas/observações de instalação.
- Registra criação de inspeção técnica, envio para revisão e novos anexos enviados pelo formulário de entrega.
- Permite filtrar todas/não lidas, marcar uma notificação como lida e marcar todas como lidas.
- Os contadores do menu mostram notificações e conversas não lidas.
- Os avisos são consultados periodicamente e ao retornar à aba do ERP.

### Conversas
- Conversas individuais, grupos e conversas vinculadas a um projeto.
- Histórico persistente das mensagens e identificação do remetente/data.
- Contador de mensagens não lidas por conversa.
- Compartilhamento de um retrato dos dados do projeto no momento do envio.
- O compartilhamento inclui status, instalações, protocolos e solicitações; informações financeiras, movimentações de estoque e inspeções técnicas são incluídas apenas quando todos os participantes têm o escopo correspondente.
- Evidências de inspeção técnica compartilhadas podem ser abertas pelo endpoint autenticado do ERP; URLs e tokens privados do Drive não são expostos na mensagem.

## Persistência e migração

As tabelas são criadas automaticamente pela migração do servidor, sem precisar executar SQL manualmente:

- `lumeris_realtime_v2.app_notifications`
- `lumeris_realtime_v2.chat_conversations`
- `lumeris_realtime_v2.chat_conversation_members`
- `lumeris_realtime_v2.chat_messages`

A instalação exige o PostgreSQL já configurado no ambiente do ERP (`DATABASE_URL` ou `POSTGRES_URL`). O banco utilizado é o mesmo banco compartilhado do Lumeris; não há armazenamento local no navegador para os registros.

## Endpoints

Todos os endpoints abaixo exigem sessão autenticada, exceto os formulários públicos da entrega técnica que continuam autorizados pelo token de inspeção existente.

- `GET /api/collaboration/summary`
- `GET /api/collaboration/notifications`
- `POST /api/collaboration/notifications/read-all`
- `POST /api/collaboration/notifications/:id/read`
- `GET /api/collaboration/people`
- `GET /api/collaboration/projects`
- `GET /api/collaboration/conversations`
- `POST /api/collaboration/conversations`
- `GET /api/collaboration/conversations/:id/messages`
- `POST /api/collaboration/conversations/:id/messages`

## Verificações realizadas

- `npm run check`
- `node --test server/tests-v3/communication-notifications.test.js`
- Transpilação/sintaxe JSX das páginas e do layout que receberam alterações.
