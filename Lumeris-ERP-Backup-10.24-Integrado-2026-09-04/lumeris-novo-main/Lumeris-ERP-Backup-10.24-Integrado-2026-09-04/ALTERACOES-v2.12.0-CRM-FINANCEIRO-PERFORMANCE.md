# Lumeris ERP v2.12.0

## CRM -> Ganho -> Vendas
- Corrige oportunidade que voltava da etapa Ganho após o realtime.
- O backend passa a escolher a cópia mais recente quando existem registros CRM duplicados antigos.
- Administrador/gerente atualiza o registro físico existente em vez de criar outro bucket.
- `readyForSale`, etapa Ganho e ranking são persistidos juntos no escopo CRM.
- Vendas usa uma fila global de oportunidades ganhas no servidor, sem depender do CRM privado do usuário logado.

## Propostas por usuário
- CRM mostra contadores IE, IEP, IEV, MN e total.
- Usuário comum vê o próprio CRM/produção.
- Administrador e gerente comercial veem o agregado da equipe e uma tabela por vendedor.
- Cada geração PDF/XLSX registra histórico na oportunidade e sincroniza com PostgreSQL.

## Financeiro por projeto
- Removidos A Receber e A Pagar do menu lateral.
- Dentro do detalhe de Custos do Projeto existem agora duas áreas operacionais:
  - Contas a Receber: valor, cliente, vencimento, situação, marcar recebido/reabrir e editar.
  - Contas a Pagar: valor, fornecedor, vencimento, situação, marcar pago/reabrir e editar.
- Cada projeto mantém suas próprias contas através de `projectId`/allocations.

## Performance
- A troca de tela agora altera a navegação visual primeiro e agenda a renderização pesada para o próximo frame.
- Se a revisão dos dados não mudou desde a última visita à tela, o DOM existente é reutilizado e a tela não é renderizada novamente.
- Realtime e persistências continuam invalidando/atualizando a tela corrente normalmente.
