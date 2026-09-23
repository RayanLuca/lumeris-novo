# Lumeris ERP v3.4.0 — Visão Geral e Financeiro Unificado

## O que mudou

### 1. Conta Azul
- A tela **Conta Azul** foi removida do menu e do layout da aplicação.
- A antiga rota de interface redireciona para o Controle Financeiro para evitar links/caches antigos quebrados.
- O backend da integração não foi usado pela nova interface e permanece isolado para não criar risco desnecessário no restante do ERP.

### 2. Controle Financeiro + Custos do Projeto
- As duas telas foram unificadas em **Controle Financeiro e Custos**.
- A parte superior mantém caixa, contas, orçamento, resultado e alertas.
- Na mesma página ficam os cards de custo por projeto, filtros, cadastro de gasto, lançamentos, notas fiscais e saídas bancárias.
- O cadastro de gasto continua usando a confirmação do servidor (`persistAndConfirm("financeiro")`).
- Links antigos de `custosprojetos` são normalizados para `financeirogeral`.

### 3. Visão Geral dos Projetos
A antiga visualização de custos virou uma tela compartilhada, somente leitura, com:
- dados principais do projeto;
- status do CRM, venda/contrato, projeto, financeiro, materiais, protocolos, vistoria/visita técnica, instalação e entrega técnica;
- agenda e prazos vindos do projeto, CRM, tarefas, protocolos e instalações;
- pasta do Drive, anexos da oportunidade, fotos de relatório técnico e comprovantes bancários quando presentes;
- resumo financeiro e composição dos custos;
- protocolos, concessionária, checklist e prazos;
- instalações/serviços, data agendada, prazo e conclusão;
- planejamento de materiais, necessidade de compra, estoque e movimentações;
- prazo de entrega dos materiais informado na proposta;
- observações de projeto, CRM, protocolos e execução.

A tela é **somente leitura** de propósito: ela agrega o mesmo estado sincronizado dos módulos existentes e não cria uma segunda cópia dos dados. Isso reduz a superfície para `record conflict`.

## Permissões
- **Visão Geral dos Projetos** fica disponível para todos os setores autenticados.
- Telas operacionais e financeiras continuam respeitando as permissões já existentes.

## Sincronização
- O protocolo convergente v23 da v3.3.5 foi preservado.
- Nenhuma nova rotina paralela de gravação foi criada para a Visão Geral.
- O servidor/state-store não foi alterado nesta atualização de interface e agregação.

## Validações
- `npm run check`: aprovado.
- Testes de regressão de confirmação + testes específicos da v3.4.0: 14/14 aprovados.
- O protocolo cliente/servidor permanece v23.
