# Fluxo real — Lumeris Unificado

Como CRM, Protocolos, Projetos, Estoque e Financeiro trabalham juntos no dia a dia.

---

## Visão geral

```
LEAD / OPORTUNIDADE (CRM)
        │
        │  etapa "Ganha"  →  botão "Criar projeto"
        ▼
PROJETO (instalação / manutenção)
        │
        ├──► PROTOCOLOS automáticos (Homologação, Vistoria, ART)
        │         │
        │         └──► status "Aprovado" libera avanço da obra
        │
        ├──► ESTOQUE — requisição de material vinculada ao projeto
        │
        ├──► FINANCEIRO — parcelas a receber + status_fin
        │
        └──► FISCAL — emissão de NF quando status_nf permitir
                │
                └──► ENTREGA TÉCNICA + APP DE CAMPO (fotos/vídeos)
```

---

## Passo a passo operacional

### 1. Comercial cria a oportunidade (CRM)

- Entra em **CRM → Nova oportunidade**
- Preenche: cliente, telefone, cidade, valor previsto, responsável, pipeline
- A oportunidade começa na etapa **Lead** (ou Qualificação)
- Interações e tarefas de follow-up ficam no histórico

### 2. Avanço no funil

- O vendedor move o card no kanban (Lead → Qualificação → Proposta → Negociação)
- Cada mudança de etapa gera registro em `crm_interacoes`
- Filtros por período, valor, responsável e “sem movimento” ajudam o gestor

### 3. Oportunidade ganha → vira Projeto

- Ao colocar na etapa **Ganha** (ou botão “Converter em projeto”):
  - Sistema cria registro em `instalacao` (ou `manutencao`)
  - Preenche cliente, valor, empresa, observação “Origem CRM #id”
  - Grava `projeto_id` + `projeto_tab` na oportunidade
  - Status da oportunidade = `ganha` + `data_fechamento`

### 4. Protocolos do projeto

- Ao criar o projeto de instalação, o sistema pode abrir automaticamente:
  - Homologação
  - Vistoria
  - ART / CREA
- Cada protocolo tem status: aberto → em_andamento → aguardando → aprovado / rejeitado
- Histórico de cada mudança fica em `protocolo_historico`
- Kanban de Protocolos mostra todos os projetos e seus protocolos

### 5. Estoque

- Requisição de material usa o `id` do projeto (já existente na App 2)
- Regra de negócio opcional: só liberar material se protocolo crítico estiver **aprovado**
- Recebimentos em lote são gravados atomicamente no servidor: saldo, custo médio e movimentações são atualizados juntos
- A entrada mantém os vínculos informados com fornecedor, NF, conta a pagar e projeto; o mesmo envio pode ser repetido sem duplicar o recebimento
- Consumo em projeto gera custo direto vinculado ao projeto; uso interno exige centro de custo e lança a despesa na DRE; perdas e avarias também são reconhecidas como despesa
- Transferências e empréstimos movimentam o estoque sem criar despesa; compra recebida não cria conta a pagar automaticamente
- O teto mensal de compras é opcional (zero desativa); pedidos dentro do saldo são aprovados automaticamente, excedentes aguardam o administrador e entradas vinculadas validam quantidade e valor autorizados, inclusive recebimentos parciais

### 6. Financeiro

- Parcelas a receber nascem do projeto (módulo Contas da App 2)
- `status_fin` do projeto acompanha o recebimento
- DRE e fluxo de caixa consideram o projeto normalmente

### 7. Fiscal e entrega

- Quando o projeto estiver apto, emite NFe/NFSe
- Entrega técnica + App de Campo registram fotos/vídeos por seção
- Projeto é concluído

---

## Regras de consistência

| Situação | Comportamento |
|----------|----------------|
| Oportunidade já tem `projeto_id` | “Converter” só devolve o vínculo existente (não duplica) |
| Projeto sem oportunidade | Continua válido (projetos legados / manuais) |
| Protocolo sem projeto | Permitido (protocolos avulsos), mas o fluxo ideal sempre vincula |
| Cliente | Preferir o mesmo nome/cadastro em CRM, Projeto e Financeiro |
| Permissões | Telas `crm` e `protocolos` liberadas por usuário (como as demais) |

---

## Telas novas no menu

```
Comercial / CRM
  ├── CRM (kanban + lista + filtros)
  └── Protocolos (kanban + tabela + histórico)

Projetos          ← já existia
Estoque           ← já existia
Financeiro        ← já existia
Fiscal            ← já existia
```

---

## APIs principais (backend)

### CRM
- `GET  /api/crm/pipelines`
- `GET  /api/crm/etapas?pipeline_id=`
- `GET  /api/crm/oportunidades?...filtros`
- `POST /api/crm/oportunidades`
- `PATCH /api/crm/oportunidades/:id`
- `POST /api/crm/oportunidades/:id/mover`      { etapa_id }
- `POST /api/crm/oportunidades/:id/converter`  { tab, extras }
- `GET  /api/crm/oportunidades/:id/interacoes`
- `POST /api/crm/oportunidades/:id/interacoes`
- `GET  /api/crm/resumo?pipeline_id=`

### Protocolos
- `GET  /api/protocolos?...filtros`
- `POST /api/protocolos`
- `PATCH /api/protocolos/:id`
- `GET  /api/protocolos/:id/historico`
- `GET  /api/protocolos/resumo`
- `POST /api/protocolos/padrao-projeto`  { projeto_tab, projeto_ref, ... }
- `GET  /api/protocolos/tipos`
- `GET  /api/protocolos/empresas`
