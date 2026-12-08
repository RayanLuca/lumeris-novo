# Lumeris Unificado — Arquitetura

**Base:** Aplicação 2 (Lumeris Financeiro v3.164.0)  
**Acrescentado da App 1:** CRM + Protocolos  
**Data:** 2026-12-07  
**Versão alvo:** 4.0.0-unificado

---

## 1. Decisão de base

Usamos o **Lumeris Financeiro (Python + React + SQLite)** como núcleo porque:

- Financeiro, Projetos, Estoque e Fiscal já estão maduros
- Já existe controle de acesso por tela e por usuário
- Já existe App de Campo e Entrega Técnica
- O fluxo operacional real da empresa gira em torno de projetos e dinheiro

CRM e Protocolos da App 1 são portados para este backend e frontend.

---

## 2. Fluxo real de ponta a ponta

```
┌─────────────┐     ganhou      ┌──────────────┐     gera      ┌─────────────┐
│    CRM      │ ──────────────► │   PROJETO    │ ────────────► │   ESTOQUE   │
│ Oportunidade│                 │ Instalação / │               │ Requisição  │
│ Pipeline    │                 │ Manutenção   │               │ de material │
└─────────────┘                 └──────┬───────┘               └─────────────┘
       │                               │
       │                               │ abre
       │                               ▼
       │                        ┌──────────────┐
       │                        │  PROTOCOLOS  │
       │                        │ Concessionária│
       │                        │ Vistoria/ART │
       │                        └──────┬───────┘
       │                               │
       │                               │ libera
       ▼                               ▼
┌─────────────┐                 ┌──────────────┐     emite     ┌─────────────┐
│  FINANCEIRO │ ◄───────────────│   PROJETO    │ ────────────► │   FISCAL    │
│ Contas a    │   parcelas /    │ Execução +   │               │ NFe / NFSe  │
│ receber     │   status_fin    │ Entrega     │               └─────────────┘
└─────────────┘                 └──────────────┘
                                       │
                                       ▼
                                ┌──────────────┐
                                │ APP DE CAMPO │
                                │ Fotos/vídeos │
                                │ Entrega téc.│
                                └──────────────┘
```

### Regras de integração

1. **Oportunidade CRM → Projeto**  
   Ao marcar a oportunidade como **Ganha**, o sistema oferece criar o Projeto (instalação/manutenção) já preenchido com cliente, valor, responsável e origem = `crm:<id_oportunidade>`.

2. **Projeto → Protocolos**  
   Todo projeto de instalação pode ter um ou mais protocolos (concessionária, ART, vistoria). O status do protocolo alimenta o status do projeto.

3. **Projeto → Estoque**  
   Requisições de material ficam vinculadas ao `id_projeto`. Liberação de material depende do protocolo necessário (quando configurado).

4. **Projeto → Financeiro**  
   Parcelas de contas a receber nascem do projeto (já existe na App 2). O CRM só registra o valor previsto; o financeiro oficial fica no módulo de Contas.

5. **Protocolo concluído → libera execução / entrega**  
   Quando o protocolo crítico estiver “Aprovado”, o projeto pode avançar para instalação e depois para entrega técnica + App de Campo.

6. **Pessoas/Clientes**  
   Cadastro único. CRM, Projetos, Financeiro e Protocolos usam a mesma base de clientes/pessoas.

---

## 3. Módulos do sistema unificado

| Módulo              | Origem     | Status no unificado      |
|---------------------|------------|--------------------------|
| Financeiro (contas, banco, DRE, fluxo) | App 2 | Mantido                  |
| Fiscal (NFe/NFSe)   | App 2      | Mantido                  |
| Projetos            | App 2      | Mantido + vínculo CRM    |
| Estoque             | App 2      | Mantido                  |
| RH / Presença       | App 2      | Mantido                  |
| App de Campo        | App 2      | Mantido                  |
| **CRM**             | App 1      | **Novo (portado)**       |
| **Protocolos**      | App 1      | **Novo (portado)**       |

---

## 4. Stack

- **Backend:** Python 3.9+ (servidor HTTP próprio da App 2)
- **Frontend:** React (Vite) — mesmas páginas da App 2 + novas de CRM e Protocolos
- **Banco:** SQLite (padrão) com caminho local seguro; Postgres opcional
- **Acesso:** interno + VPN (como App 2)
- **Auth:** sessão + níveis (master / rede / operador) + permissão por tela (incluindo `crm` e `protocolos`)

---

## 5. Pastas do projeto unificado

```
lumeris-unificado/
├── docs/                          # Arquitetura, fluxo, migração
├── backend/
│   └── lumeris/
│       ├── db_esquema.py          # + tabelas CRM e Protocolos
│       ├── db_migracoes.py        # + migrações novas
│       ├── crm.py                 # NOVO
│       ├── protocolos.py          # NOVO
│       ├── projetos.py            # ajustado (vínculo CRM)
│       └── ... (restante da App 2)
├── frontend/
│   └── src/
│       ├── pages/
│       │   ├── Crm.jsx            # NOVO
│       │   ├── Protocolos.jsx     # NOVO
│       │   └── ... (App 2)
│       └── App.jsx                # NAV atualizado
└── scripts/
    └── migrar_crm_protocolos.py   # importação futura da App 1
```

---

## 6. Próximos passos de implementação

1. Estender `db_esquema.py` com tabelas de CRM e Protocolos  
2. Criar `crm.py` e `protocolos.py` (API)  
3. Ajustar `projetos.py` para aceitar origem CRM  
4. Adicionar telas React + itens de menu  
5. Ligar permissões de tela  
6. Documentar e testar o fluxo: Oportunidade → Projeto → Protocolo → Estoque → Financeiro  
