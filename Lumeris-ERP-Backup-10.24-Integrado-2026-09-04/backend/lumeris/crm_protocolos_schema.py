"""Extensão de schema: CRM + Protocolos para o Lumeris Unificado.

Importado por db_migracoes / init_db. Não acessa o banco sozinho — só declara o SQL.
Compatível com SQLite e com a camada pg.py (mesmos tipos).
"""
from __future__ import annotations

CRM_PROTOCOLOS_DDL = """
-- ===================== CRM =====================
CREATE TABLE IF NOT EXISTS crm_pipelines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  ativo INTEGER DEFAULT 1,
  ordem INTEGER DEFAULT 0,
  criado_em TEXT,
  atualizado_em TEXT
);

CREATE TABLE IF NOT EXISTS crm_etapas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pipeline_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  ordem INTEGER DEFAULT 0,
  tipo TEXT DEFAULT 'aberta',
  cor TEXT,
  ativo INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS crm_oportunidades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT,
  pipeline_id INTEGER,
  etapa_id INTEGER,
  titulo TEXT NOT NULL,
  cliente_nome TEXT,
  cliente_id INTEGER,
  telefone TEXT,
  email TEXT,
  cidade TEXT,
  valor REAL DEFAULT 0,
  probabilidade INTEGER DEFAULT 0,
  responsavel TEXT,
  origem TEXT,
  projeto_id INTEGER,
  projeto_tab TEXT,
  data_criacao TEXT,
  data_fechamento TEXT,
  data_previsao TEXT,
  status TEXT DEFAULT 'aberta',
  motivo_perda TEXT,
  observacao TEXT,
  criado_em TEXT,
  atualizado_em TEXT,
  criado_por TEXT,
  atualizado_por TEXT
);

CREATE TABLE IF NOT EXISTS crm_interacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  oportunidade_id INTEGER NOT NULL,
  tipo TEXT,
  data TEXT,
  descricao TEXT,
  usuario TEXT,
  criado_em TEXT
);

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

-- ===================== PROTOCOLOS =====================
CREATE TABLE IF NOT EXISTS protocolo_tipos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  descricao TEXT,
  ativo INTEGER DEFAULT 1,
  ordem INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS protocolo_empresas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  cnpj TEXT,
  contato TEXT,
  telefone TEXT,
  ativo INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS protocolos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT,
  projeto_tab TEXT,
  projeto_ref INTEGER,
  projeto_nome TEXT,
  cliente_nome TEXT,
  tipo_id INTEGER,
  empresa_id INTEGER,
  status TEXT DEFAULT 'aberto',
  data_abertura TEXT,
  data_previsao TEXT,
  data_conclusao TEXT,
  responsavel TEXT,
  protocolo_externo TEXT,
  observacao TEXT,
  criado_em TEXT,
  atualizado_em TEXT,
  criado_por TEXT
);

CREATE TABLE IF NOT EXISTS protocolo_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  protocolo_id INTEGER NOT NULL,
  data TEXT,
  status_anterior TEXT,
  status_novo TEXT,
  descricao TEXT,
  usuario TEXT,
  criado_em TEXT
);

CREATE INDEX IF NOT EXISTS idx_crm_oport_pipeline ON crm_oportunidades(pipeline_id, etapa_id);
CREATE INDEX IF NOT EXISTS idx_crm_oport_status ON crm_oportunidades(status);
CREATE INDEX IF NOT EXISTS idx_crm_oport_resp ON crm_oportunidades(responsavel);
CREATE INDEX IF NOT EXISTS idx_crm_oport_proj ON crm_oportunidades(projeto_tab, projeto_id);
CREATE INDEX IF NOT EXISTS idx_crm_inter_oport ON crm_interacoes(oportunidade_id);
CREATE INDEX IF NOT EXISTS idx_protocolos_proj ON protocolos(projeto_tab, projeto_ref);
CREATE INDEX IF NOT EXISTS idx_protocolos_status ON protocolos(status);
CREATE INDEX IF NOT EXISTS idx_protocolo_hist ON protocolo_historico(protocolo_id);
"""

# Dados iniciais mínimos (pipeline padrão + etapas + tipos de protocolo comuns)
CRM_SEED = [
    # pipelines
    ("INSERT OR IGNORE INTO crm_pipelines (id, nome, ativo, ordem, criado_em) VALUES (1, 'Vendas', 1, 1, datetime('now','localtime'))", ()),
    # etapas
    ("INSERT OR IGNORE INTO crm_etapas (id, pipeline_id, nome, ordem, tipo, cor) VALUES (1, 1, 'Lead', 1, 'aberta', '#94a3b8')", ()),
    ("INSERT OR IGNORE INTO crm_etapas (id, pipeline_id, nome, ordem, tipo, cor) VALUES (2, 1, 'Qualificação', 2, 'aberta', '#38bdf8')", ()),
    ("INSERT OR IGNORE INTO crm_etapas (id, pipeline_id, nome, ordem, tipo, cor) VALUES (3, 1, 'Proposta', 3, 'aberta', '#a78bfa')", ()),
    ("INSERT OR IGNORE INTO crm_etapas (id, pipeline_id, nome, ordem, tipo, cor) VALUES (4, 1, 'Negociação', 4, 'aberta', '#fbbf24')", ()),
    ("INSERT OR IGNORE INTO crm_etapas (id, pipeline_id, nome, ordem, tipo, cor) VALUES (5, 1, 'Ganha', 5, 'ganha', '#22c55e')", ()),
    ("INSERT OR IGNORE INTO crm_etapas (id, pipeline_id, nome, ordem, tipo, cor) VALUES (6, 1, 'Perdida', 6, 'perdida', '#ef4444')", ()),
    # tipos de protocolo
    ("INSERT OR IGNORE INTO protocolo_tipos (id, nome, ordem) VALUES (1, 'Homologação', 1)", ()),
    ("INSERT OR IGNORE INTO protocolo_tipos (id, nome, ordem) VALUES (2, 'Vistoria', 2)", ()),
    ("INSERT OR IGNORE INTO protocolo_tipos (id, nome, ordem) VALUES (3, 'ART / CREA', 3)", ()),
    ("INSERT OR IGNORE INTO protocolo_tipos (id, nome, ordem) VALUES (4, 'Ligação / Parecer de acesso', 4)", ()),
    ("INSERT OR IGNORE INTO protocolo_tipos (id, nome, ordem) VALUES (5, 'Outros', 9)", ()),
]
