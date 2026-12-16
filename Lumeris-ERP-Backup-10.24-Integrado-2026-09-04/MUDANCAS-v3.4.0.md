# Lumeris ERP v3.4.0 — Fluxos setoriais e materiais

## Implementado

1. CRM: nova etapa **Negociações Futuras** no Kanban, inclusive em bases que já possuíam configuração de etapas.
2. Instalações: materiais passaram a ser uma **solicitação ao estoque**. A data de instalação só pode ser confirmada após a solicitação ser enviada, salvo quando o serviço é marcado como sem necessidade de materiais. A tela de Instalações não efetua mais baixa de estoque.
3. Estoque: nova aba **Verificar solicitações de materiais**, com saldo de cada item e ação para registrar a saída para o projeto. Somente Estoque/Diretoria pode atender a solicitação pelo backend.
4. Status por setor:
   - Vendas: Pendente envio de documentos → Documentos enviados → Aguardando status da homologação.
   - Financeiro: Status do pagamento → Pagamento pendente → Pagamento recebido.
   - Protocolos: Kanban movido da Central de Protocolos para a nova tela Status Protocolos.
   - Instalação: compra do kit → entrega do kit → instalação → entrega técnica.
   - Toda mudança exige descrição e aceita datas prevista e realizada/atualização.
5. Nova tela **Visualização Geral do Projeto**, acessível a todos os setores, com dados do projeto, status/histórico dos setores, protocolos, instalação e solicitações de materiais.
6. Novos fluxos setoriais e de materiais passam pelo **Mediator** no backend, com validação de setor/etapa e escrita atômica das solicitações/baixas.
7. Permissões: adicionados os setores **Estoque** e **Protocolos** ao cadastro de usuários.

## Validação local

- `npm run check`: aprovado.
- 24 testes focados de remediação, sincronização, Mediator e novos fluxos: 24 aprovados.
- O build Vite não foi executado neste ambiente porque `node_modules` não está instalado; o projeto mantém `npm ci && npm run build` para o ambiente de deploy.
