# v2.7.3

## Clientes e fornecedores
O cadastro deixou de depender do lote genérico de sincronização para `people`.
Agora usa POST `/api/people/upsert`, transação PostgreSQL e lock de escrita.
A tela só informa sucesso depois da confirmação real do servidor.
Em falha, a alteração local é revertida para não criar cadastro fantasma em um único navegador.

## Ranking
O ranking deixa de ser criado ao simplesmente mover o CRM para Ganho.
O gatilho passa a ser a confirmação da venda em Vendas.
Após a venda:
- venda é registrada;
- ranking é criado/atualizado;
- contas a receber são geradas;
- custos previstos são enviados ao financeiro;
- projeto é criado;
- controle financeiro recebe os vínculos.

Para vendas originadas no CRM, vendedor/cliente vêm da oportunidade.
Para venda manual sem oportunidade, o usuário logado é usado como vendedor.
