-- Fase Relatórios (hub do Lumeris Financeiro + Projeto 360°): migração
-- aditiva e idempotente, só no schema lumeris_v2 (search_path do runner
-- em server/v2/core/database.js, que aplica migrations/*.sql em ordem —
-- este arquivo entra automaticamente na lista, sem registro manual).
-- Nada destrutivo e nada nas tabelas da Aplicação 1.
--
-- Reuso (sem duplicar verdade):
--   * operacional.leads/propostas continua sendo lido pelos KPIs e pelo
--     relatorioComercial; comercial_leads_mensais é a tabela do hub e a
--     escrita (PUT relatorios/leads) grava nas duas, na mesma transação.
--   * dados_mensais, params, plano_contas, empresas, metas_vendas,
--     ranking_metas, kpi_metas e comercial_regras já existem e servem;
--     não são recriados aqui.
-- Tabelas novas: comercial_leads_mensais, orcamento_mensal,
-- relatorios_metas, relatorios_listas, planejamento_premissas.

CREATE TABLE IF NOT EXISTS comercial_leads_mensais (
    ano bigint NOT NULL,
    mes bigint NOT NULL,
    leads double precision,
    propostas double precision,
    atualizado_em text,
    atualizado_por text,
    PRIMARY KEY (ano, mes)
);

-- Orçado × realizado: linha é o código do plano de contas (1–73) como
-- texto, ou um agregado nomeado (receita_bruta, receita_liquida, cmv,
-- ebitda, lucro_liquido...) que o relatório resolve pela série da DRE.
CREATE TABLE IF NOT EXISTS orcamento_mensal (
    ano bigint NOT NULL,
    mes bigint NOT NULL,
    linha text NOT NULL,
    valor double precision NOT NULL DEFAULT 0,
    atualizado_em text,
    atualizado_por text,
    PRIMARY KEY (ano, mes, linha)
);

-- Metas comerciais do hub (chave -> valor JSON: número, texto ou objeto).
CREATE TABLE IF NOT EXISTS relatorios_metas (
    chave text PRIMARY KEY,
    valor text,
    atualizado_em text,
    atualizado_por text
);

-- Listas de referência do hub (canais, campanhas, vendedores, cidades,
-- faixas de kWp/ticket, tipos de cliente, formas de pagamento, motivos
-- de perda, origens de lead).
CREATE TABLE IF NOT EXISTS relatorios_listas (
    lista text NOT NULL,
    item text NOT NULL,
    ordem bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (lista, item)
);

-- Premissas do Fluxo de Planejamento (chave -> valor texto/numérico).
CREATE TABLE IF NOT EXISTS planejamento_premissas (
    chave text PRIMARY KEY,
    valor text,
    atualizado_em text,
    atualizado_por text
);

-- Leads/propostas que já estavam em operacional entram no hub sem
-- sobrescrever o que o hub já tiver (idempotente).
INSERT INTO comercial_leads_mensais (ano, mes, leads, propostas)
SELECT ano, mes, leads, propostas FROM operacional
WHERE ano IS NOT NULL AND mes IS NOT NULL
ON CONFLICT (ano, mes) DO NOTHING;

-- Correção de regime (estudo do Lumeris Financeiro, 16/12/2026):
-- Iluminar é Lucro Presumido, não Lucro Real. Só corrige se ainda
-- estiver exatamente como a semente da 002 (regime 'Lucro real' e
-- alíquota PIS/COFINS 9,25% do não-cumulativo): se alguém já ajustou
-- regime/alíquota na tela, nada é tocado. No Presumido o PIS/COFINS
-- cumulativo é 0,65% + 3,00% = 3,65%, que é o que paramsGet passa a
-- usar como alíquota sobre a venda da Iluminar.
UPDATE empresas
SET regime = 'Lucro Presumido', aliq_pis_cofins = 0.0365
WHERE nome = 'ILUMINAR' AND regime = 'Lucro real' AND aliq_pis_cofins = 0.0925;

-- Se a linha da Iluminar não existir (banco sem a 002), cria no regime
-- certo; se existir com outro regime ajustado à mão, não mexe.
INSERT INTO empresas (nome, regime, estimar_pis_cofins, aliq_pis_cofins, aliq_simples)
VALUES ('ILUMINAR', 'Lucro Presumido', 1, 0.0365, NULL)
ON CONFLICT (nome) DO NOTHING;
INSERT INTO empresas (nome, regime, estimar_pis_cofins, aliq_pis_cofins, aliq_simples)
VALUES ('LUMERIS', 'Simples Nacional', 0, 0.0925, 0.08)
ON CONFLICT (nome) DO NOTHING;

-- Texto do parâmetro de regime, só se ainda for o da semente.
UPDATE params SET valor = 'Lucro Presumido / Simples Nacional'
WHERE chave = 'regime' AND valor = 'Lucro real / Simples Nacional';

-- Metas padrão do hub (só onde ainda não houver valor gravado).
INSERT INTO relatorios_metas (chave, valor) VALUES
    ('meta_vendas_mes', '500000'),
    ('meta_leads_mes', NULL),
    ('meta_propostas_mes', NULL),
    ('meta_conversao', NULL),
    ('meta_ticket_medio', NULL),
    ('margem_minima', '0.2')
ON CONFLICT (chave) DO NOTHING;

-- Listas de referência padrão (genéricas; vendedores e cidades nascem
-- vazias de propósito — vendedores vêm do RH/parâmetros e cidades são
-- preenchidas pela diretoria, sem inventar cadastro).
INSERT INTO relatorios_listas (lista, item, ordem) VALUES
    ('canais', 'Indicação', 1), ('canais', 'Google', 2),
    ('canais', 'Instagram', 3), ('canais', 'Facebook', 4),
    ('canais', 'WhatsApp', 5), ('canais', 'Site', 6),
    ('canais', 'Feira/evento', 7), ('canais', 'Outro', 8),
    ('campanhas', 'Orgânico', 1), ('campanhas', 'Mídia paga', 2),
    ('campanhas', 'Indicação premiada', 3), ('campanhas', 'Outro', 4),
    ('faixas_kwp', 'Até 3 kWp', 1), ('faixas_kwp', '3–5 kWp', 2),
    ('faixas_kwp', '5–10 kWp', 3), ('faixas_kwp', '10–30 kWp', 4),
    ('faixas_kwp', '30–75 kWp', 5), ('faixas_kwp', 'Acima de 75 kWp', 6),
    ('tipos_cliente', 'Residencial', 1), ('tipos_cliente', 'Comercial', 2),
    ('tipos_cliente', 'Industrial', 3), ('tipos_cliente', 'Rural', 4),
    ('tipos_cliente', 'Condomínio', 5),
    ('formas_pagamento', 'PIX', 1), ('formas_pagamento', 'Boleto', 2),
    ('formas_pagamento', 'Cartão de crédito', 3),
    ('formas_pagamento', 'Financiamento', 4),
    ('formas_pagamento', 'Transferência / TED', 5),
    ('formas_pagamento', 'Dinheiro', 6),
    ('faixas_ticket', 'Até R$ 15 mil', 1), ('faixas_ticket', 'R$ 15–30 mil', 2),
    ('faixas_ticket', 'R$ 30–60 mil', 3), ('faixas_ticket', 'R$ 60–120 mil', 4),
    ('faixas_ticket', 'Acima de R$ 120 mil', 5),
    ('motivos_perda', 'Preço', 1), ('motivos_perda', 'Prazo', 2),
    ('motivos_perda', 'Concorrência', 3), ('motivos_perda', 'Sem retorno', 4),
    ('motivos_perda', 'Desistiu do projeto', 5),
    ('motivos_perda', 'Financiamento negado', 6), ('motivos_perda', 'Outro', 7),
    ('origens_lead', 'Indicação', 1), ('origens_lead', 'Google', 2),
    ('origens_lead', 'Instagram', 3), ('origens_lead', 'Facebook', 4),
    ('origens_lead', 'WhatsApp', 5), ('origens_lead', 'Site', 6),
    ('origens_lead', 'Outro', 7)
ON CONFLICT (lista, item) DO NOTHING;

-- Premissas padrão do planejamento (neutras: sem crescimento nem
-- receita nova presumida até a diretoria informar).
INSERT INTO planejamento_premissas (chave, valor) VALUES
    ('meses_projecao', '12'),
    ('crescimento_receita_pct', '0'),
    ('receita_nova_mensal', '0'),
    ('despesa_extra_mensal', '0'),
    ('inadimplencia_pct', '0'),
    ('reserva_meses', '1')
ON CONFLICT (chave) DO NOTHING;

-- Alíquotas/premissas da DRE contábil (params, editáveis em
-- relatorios/parametros). Presumido: presunção de serviços 32%/32%
-- (IRPJ/CSLL), mercadorias 8%/12%, IRPJ 15% + adicional de 10% sobre
-- a base acima de R$ 20 mil/mês (R$ 60 mil/trimestre, provisionado
-- mês a mês), CSLL 9%, PIS 0,65% e COFINS 3% (cumulativo).
INSERT INTO params (chave, valor) VALUES
    ('dre_contabil_presuncao_irpj_servico', '0.32'),
    ('dre_contabil_presuncao_csll_servico', '0.32'),
    ('dre_contabil_presuncao_irpj_mercadoria', '0.08'),
    ('dre_contabil_presuncao_csll_mercadoria', '0.12'),
    ('dre_contabil_irpj', '0.15'),
    ('dre_contabil_irpj_adicional', '0.10'),
    ('dre_contabil_irpj_adicional_limite_mes', '20000'),
    ('dre_contabil_csll', '0.09'),
    ('dre_contabil_pis', '0.0065'),
    ('dre_contabil_cofins', '0.03')
ON CONFLICT (chave) DO NOTHING;
