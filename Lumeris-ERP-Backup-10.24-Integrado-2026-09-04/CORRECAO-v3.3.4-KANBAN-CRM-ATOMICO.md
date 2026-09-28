# Lumeris ERP v3.3.4 — correção do Kanban CRM

## Problema corrigido
Ao arrastar uma oportunidade entre etapas, o fluxo antigo do Kanban chamava `persistAndConfirm("crm")`, que envia o escopo inteiro do CRM. Em cenários de timeout a gravação podia ser concluída no PostgreSQL, mas a confirmação HTTP se perder; o frontend então fazia rollback e o F5 mostrava a etapa nova.

## Correção
- O drag-and-drop agora usa `POST /api/crm/opportunities/:id/stage`, uma gravação atômica de um único registro.
- A mesma `mutationId` pode ser reenviada com segurança (retry idempotente).
- Em falha ambígua, o cliente consulta `GET /api/crm/opportunities/:id` antes de decidir.
- Timeout/rede não fazem rollback visual; a aplicação mantém o card e tenta novamente.
- Rollback só acontece em rejeição definitiva do servidor (400/401/403/404).
- Um lote CRM antigo não precisa terminar antes da mudança de etapa; upserts antigos de oportunidade são ignorados pelo backend quando possuem `updatedAt` anterior.
- Build alterado para `3.3.4-crm-kanban-atomic` para invalidar cache do navegador.
