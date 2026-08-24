# Lumeris ERP Realtime

Reconstrução moderna do sistema Lumeris para uso multiusuário. A fonte de verdade é PostgreSQL; nenhuma entidade de negócio depende de `localStorage`. Toda gravação passa pela API, é executada em transação quando envolve mais de uma tabela e, após `COMMIT`, o backend publica um evento Socket.IO. Os demais navegadores invalidam imediatamente o cache da entidade e consultam o estado confirmado no banco.

## Módulos incluídos
Dashboard, CRM, Ranking de Vendas, Vendas, Pessoas (clientes/fornecedores), Contas a Receber, Contas a Pagar, Bancos, Conciliação, APIs Bancárias, Notas Fiscais, Projetos, Protocolos, Instalações, Estoque, Relatórios, Usuários, Perfis/Permissões, Configurações, Notificações e Auditoria.

## Início rápido com Docker
1. Copie `.env.example` para `.env` e troque `JWT_SECRET` e a senha do administrador.
2. Execute `docker compose up`.
3. Abra `http://localhost:5173`.
4. Login inicial: valor de `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

## Realtime
- Cliente grava pela API HTTP.
- API confirma a transação no PostgreSQL.
- API emite `resource:changed` por WebSocket.
- Todos os clientes conectados recebem o evento e o TanStack Query invalida somente o recurso afetado.
- Para múltiplas instâncias da API em produção, adicione o Socket.IO Redis adapter (ponto de extensão já isolado no servidor). Para ~50 usuários, uma instância API com PostgreSQL atende confortavelmente, desde que dimensionada adequadamente.

## Integrações bancárias
A arquitetura de providers existe no backend e nunca expõe segredo no navegador. O provider `mock` é funcional para testes. Inter/Santander exigem credenciais/certificados oficiais da empresa para ativação; os endpoints recusam execução se não estiverem configurados, em vez de simular sucesso.

## Produção
Use HTTPS, banco gerenciado com backups/PITR, secrets fora do repositório, reverse proxy e observabilidade. Rode o frontend compilado (`npm run build`) em CDN/hosting estático e a API em um serviço Node persistente com suporte a WebSocket.

## Estrutura de telas
O frontend foi separado em arquivos reais dentro de `apps/web/src/pages/`. Há páginas independentes para Login, Dashboard, CRM, Ranking, Vendas, Pessoas, Contas a Receber, Contas a Pagar, Bancos, Movimentações, APIs Bancárias, Notas Fiscais, Projetos, Protocolos, Instalações, Estoque, Movimentações de Estoque, Relatórios, Usuários, Perfis, Auditoria e Configurações. O arquivo `main.tsx` apenas inicializa React/Router/QueryClient.

## Concorrência
Além do WebSocket, as edições usam verificação otimista baseada em `updated_at`: se dois usuários abrirem o mesmo registro e um deles salvar primeiro, o segundo recebe conflito HTTP 409 em vez de sobrescrever silenciosamente a versão mais recente. Workflows financeiros usam `BEGIN/COMMIT` e `SELECT ... FOR UPDATE` para serializar operações críticas.
