# Schema — CRM e Protocolos (Lumeris Unificado)

Tabelas novas no mesmo banco da App 2 (SQLite / Postgres).  
Todas usam o padrão já existente: `id`, campos textuais/numéricos, `criado_em` / `atualizado_em`.

---

## 1. CRM

### crm_pipelines
Pipelines comerciais (ex.: Vendas SP, Vendas Interior).

```sql
CREATE TABLE IF NOT EXISTS crm_pipelines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  ativo INTEGER DEFAULT 1,
  ordem INTEGER DEFAULT 0,
  criado_em TEXT,
  atualizado_em TEXT
);
```

### crm_etapas
Etapas de cada pipeline (ex.: Lead, Qualificação, Proposta, Negociação, Ganha, Perdida).

```sql
CREATE TABLE IF NOT EXISTS crm_etapas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pipeline_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  ordem INTEGER DEFAULT 0,
  tipo TEXT DEFAULT 'aberta',   -- aberta | ganha | perdida
  cor TEXT,
  ativo INTEGER DEFAULT 1,
  FOREIGN KEY (pipeline_id) REFERENCES crm_pipelines(id)
);
```

### crm_oportunidades
Oportunidade / negócio.

```sql
CREATE TABLE IF NOT EXISTS crm_oportunidades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT,                    -- código manual ou automático
  pipeline_id INTEGER,
  etapa_id INTEGER,
  titulo TEXT NOT NULL,
  cliente_nome TEXT,              -- denormalizado para busca rápida
  cliente_id INTEGER,             -- vínculo com cadastro de clientes/pessoas (quando existir)
  telefone TEXT,
  email TEXT,
  cidade TEXT,
  valor REAL DEFAULT 0,
  probabilidade INTEGER DEFAULT 0,
  responsavel TEXT,               -- usuário / vendedor
  origem TEXT,                    -- indicação, site, porta a porta...
  projeto_id INTEGER,             -- preenchido quando vira projeto (App 2)
  projeto_tab TEXT,               -- instalacao | manutencao | continua | ...
  data_criacao TEXT,
  data_fechamento TEXT,           -- quando ganhou/perdeu
  data_previsao TEXT,
  status TEXT DEFAULT 'aberta',   -- aberta | ganha | perdida | cancelada
  motivo_perda TEXT,
  observacao TEXT,
  criado_em TEXT,
  atualizado_em TEXT,
  criado_por TEXT,
  atualizado_por TEXT
);
```

### crm_interacoes
Histórico de atividades da oportunidade.

```sql
CREATE TABLE IF NOT EXISTS crm_interacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  oportunidade_id INTEGER NOT NULL,
  tipo TEXT,                      -- ligacao | reuniao | email | visita | nota | mudanca_etapa
  data TEXT,
  descricao TEXT,
  usuario TEXT,
  criado_em TEXT,
  FOREIGN KEY (oportunidade_id) REFERENCES crm_oportunidades(id)
);
```

### crm_tarefas
Tarefas pendentes (follow-up).

```sql
CREATE TABLE IF NOT EXISTS crm_tarefas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  oportunidade_id INTEGER,
  titulo TEXT NOT NULL,
  vencimento TEXT,
  concluida INTEGER DEFAULT 0,
  responsavel TEXT,
  criado_em TEXT,
  concluida_em TEXT
);
```

---

## 2. Protocolos

### protocolo_tipos
Tipos de atividade / protocolo (ex.: Homologação, Vistoria, ART, Ligação).

```sql
CREATE TABLE IF NOT EXISTS protocolo_tipos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  descricao TEXT,
  ativo INTEGER DEFAULT 1,
  ordem INTEGER DEFAULT 0
);
```

### protocolo_empresas
Concessionárias / empresas de utilidade.

```sql
CREATE TABLE IF NOT EXISTS protocolo_empresas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  cnpj TEXT,
  contato TEXT,
  telefone TEXT,
  ativo INTEGER DEFAULT 1
);
```

### protocolos
Protocolo vinculado a um projeto.

```sql
CREATE TABLE IF NOT EXISTS protocolos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT,
  projeto_tab TEXT,               -- instalacao | manutencao | ...
  projeto_ref INTEGER,            -- id do projeto na tabela correspondente
  projeto_nome TEXT,              -- denormalizado
  cliente_nome TEXT,
  tipo_id INTEGER,
  empresa_id INTEGER,             -- concessionária
  status TEXT DEFAULT 'aberto',   -- aberto | em_andamento | aguardando | aprovado | rejeitado | cancelado
  data_abertura TEXT,
  data_previsao TEXT,
  data_conclusao TEXT,
  responsavel TEXT,
  protocolo_externo TEXT,         -- número na concessionária
  observacao TEXT,
  criado_em TEXT,
  atualizado_em TEXT,
  criado_por TEXT
);
```

### protocolo_historico
Movimentações do protocolo.

```sql
CREATE TABLE IF NOT EXISTS protocolo_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  protocolo_id INTEGER NOT NULL,
  data TEXT,
  status_anterior TEXT,
  status_novo TEXT,
  descricao TEXT,
  usuario TEXT,
  criado_em TEXT,
  FOREIGN KEY (protocolo_id) REFERENCES protocolos(id)
);
```

---

## 3. Vínculos com o que já existe (App 2)

| Campo novo              | Liga com                          |
|-------------------------|-----------------------------------|
| `crm_oportunidades.cliente_id` | Cadastro de clientes / pessoas   |
| `crm_oportunidades.projeto_id` + `projeto_tab` | Tabelas `instalacao`, `manutencao`, etc. |
| `protocolos.projeto_tab` + `projeto_ref` | Mesmo projeto                   |
| Financeiro              | Continua usando o projeto como origem das parcelas (já existe) |
| Estoque                 | Continua usando o projeto nas requisições (já existe)         |

---

## 4. Índices recomendados

```sql
CREATE INDEX IF NOT EXISTS idx_crm_oport_pipeline ON crm_oportunidades(pipeline_id, etapa_id);
CREATE INDEX IF NOT EXISTS idx_crm_oport_status ON crm_oportunidades(status);
CREATE INDEX IF NOT EXISTS idx_crm_oport_resp ON crm_oportunidades(responsavel);
CREATE INDEX IF NOT EXISTS idx_crm_oport_proj ON crm_oportunidades(projeto_tab, projeto_id);
CREATE INDEX IF NOT EXISTS idx_protocolos_proj ON protocolos(projeto_tab, projeto_ref);
CREATE INDEX IF NOT EXISTS idx_protocolos_status ON protocolos(status);
```
