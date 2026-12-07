# Lumeris Unificado v4.0

Sistema único que combina:

| Origem | O que entrou |
|--------|----------------|
| **App 2 – Lumeris Financeiro** (base) | Financeiro completo, Projetos, Estoque, Fiscal, RH, App de Campo |
| **App 1 – Lumeris ERP** | **CRM** + **Protocolos** |

---

## Fluxo real

```
CRM (oportunidade) → Projeto → Protocolos → Estoque → Financeiro / Fiscal → Entrega técnica
```

Detalhes em `docs/FLUXO-REAL.md` e `docs/ARQUITETURA-UNIFICADA.md`.

---

## O que já foi preparado neste pacote

```
lumeris-unificado/
├── README.md
├── docs/
│   ├── ARQUITETURA-UNIFICADA.md
│   ├── SCHEMA-CRM-PROTOCOLOS.md
│   ├── FLUXO-REAL.md
│   └── COMO-INTEGRAR.md          ← passo a passo para plugar na App 2
├── backend/lumeris/
│   ├── crm_protocolos_schema.py  ← DDL + seed
│   ├── crm.py                    ← API CRM (oportunidades, kanban, converter→projeto)
│   └── protocolos.py             ← API Protocolos (status, histórico, padrão por projeto)
└── frontend/src/pages/
    ├── Crm.jsx                   ← tela kanban CRM
    └── Protocolos.jsx            ← tela lista + histórico
```

A **base completa** continua sendo o ZIP da App 2 (`erp financeiro inteiro`).  
Os arquivos acima são a **camada de unificação** para copiar e ligar.

---

## Como colocar no ar (resumo)

1. Use a pasta `lumeris-financeiro` da App 2 como projeto principal.
2. Copie `backend/lumeris/crm*.py` e `protocolos.py` para o backend.
3. No `init_db` / migrações, rode o DDL de `crm_protocolos_schema.py`.
4. Registre as rotas `/api/crm/*` e `/api/protocolos/*` (ver `docs/COMO-INTEGRAR.md`).
5. Copie as páginas React e inclua no menu (`crm`, `protocolos`).
6. Teste o fluxo: oportunidade → ganha → criar projeto → protocolos.

---

## Próximos refinamentos possíveis

- CSS idêntico ao da App 1 (kanban visual)
- Importação de dados reais de CRM/Protocolos da App 1
- Regra “só libera estoque se protocolo X estiver aprovado”
- Notificações quando protocolo atrasa
- Dashboard unificado (oportunidades + projetos + financeiro do mês)

---

**Versão alvo:** 4.0.0-unificado  
**Base:** Lumeris Financeiro 3.164.0 + CRM/Protocolos da ERP 3.5.0
