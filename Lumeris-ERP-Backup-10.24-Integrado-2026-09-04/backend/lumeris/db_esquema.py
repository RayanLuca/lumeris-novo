"""Banco de dados – listas fixas e esquema: plano de contas, categorias, parâmetros padrão, o esquema de todas as tabelas
(SCHEMA), contas bancárias e configuração de extrato padrão, indicadores mensais e a direção de cada KPI.
Só dados (nada aqui acessa o banco). Separado do db.py em 16/11/2026 sem mudar nada; o db.py continua oferecendo
todos estes nomes."""
from __future__ import annotations


# ---------------------------------------------------------------- plano de contas
# (código, grupo, nome, natureza) - idêntico à aba DRE da planilha DRE_LUMERIS
PLANO = [
    (1, "Receita bruta", "Projetos Instalação", "Receita"),
    (2, "Receita bruta", "Projetos Manutenção", "Receita"),
    (3, "Receita bruta", "Manutenção Preventiva", "Receita"),
    (4, "Receita bruta", "Energia / assinatura (GD compartilhada)", "Receita"),
    (5, "Receita bruta", "Monitoramento", "Receita"),
    (6, "Receita bruta", "Seguros – valor cobrado do cliente", "Receita"),
    (7, "Deduções da receita", "ICMS sobre vendas", "Variável"),
    (8, "Deduções da receita", "PIS e COFINS", "Variável"),
    (9, "Deduções da receita", "ISS sobre serviços", "Variável"),
    (10, "Deduções da receita", "Simples Nacional (DAS)", "Variável"),
    (11, "Deduções da receita", "Devoluções e cancelamentos", "Variável"),
    (12, "Deduções da receita", "Descontos incondicionais concedidos", "Variável"),
    (13, "Deduções da receita", "Demais taxas", "Variável"),
    (14, "CMV – equipamentos e materiais", "Kits Módulos fotovoltaicos", "Variável"),
    (15, "CMV – equipamentos e materiais", "Estoque", "Variável"),
    (16, "CMV – equipamentos e materiais", "Material externo", "Variável"),
    (17, "CMV – equipamentos e materiais", "Cabos, string box e proteções elétricas", "Variável"),
    (18, "CMV – equipamentos e materiais", "Baterias e armazenamento (BESS)", "Variável"),
    (19, "CMV – equipamentos e materiais", "Fretes e logística de equipamentos", "Variável"),
    (20, "Custos de instalação e serviços", "Instaladores terceirizados", "Variável"),
    (21, "Custos de instalação e serviços", "Projeto de engenharia e ART", "Variável"),
    (22, "Custos de instalação e serviços", "Taxas e vistorias da concessionária", "Variável"),
    (23, "Custos de instalação e serviços", "Veículos, combustível e ferramentas de obra", "Variável"),
    (24, "Custos de instalação e serviços", "Garantia e pós-venda", "Variável"),
    (25, "Custos de instalação e serviços", "Salários – cooperados (PJ) instalação", "Fixo"),
    (26, "Custos de instalação e serviços", "Salários – instalação (CLT)", "Fixo"),
    (27, "Custos de instalação e serviços", "Seguros – custo pago à seguradora", "Variável"),
    (28, "Despesas comerciais", "Comissões de vendas", "Variável"),
    (29, "Despesas comerciais", "Marketing e mídia paga", "Fixo"),
    (30, "Despesas comerciais", "Salários – equipe comercial", "Fixo"),
    (31, "Despesas comerciais", "Comissões de financiadoras e subsídio", "Variável"),
    (32, "Despesas comerciais", "Viagens e representação comercial", "Fixo"),
    (33, "Despesas comerciais", "Inadimplência / PDD", "Variável"),
    (34, "Despesas administrativas", "Salários – administrativo", "Fixo"),
    (35, "Despesas administrativas", "Pró-labore", "Fixo"),
    (36, "Despesas administrativas", "Aluguel, condomínio e IPTU", "Fixo"),
    (37, "Despesas administrativas", "Energia, internet e telefonia", "Fixo"),
    (38, "Despesas administrativas", "Softwares e sistemas", "Fixo"),
    (39, "Despesas administrativas", "Contabilidade, jurídico e consultorias", "Fixo"),
    (40, "Despesas administrativas", "Seguros (equipamentos, frota, obra)", "Fixo"),
    (41, "Despesas administrativas", "Material de escritório e outras despesas", "Fixo"),
    (42, "Despesas administrativas", "Cooperados (PJ) – administrativo e taxa", "Fixo"),
    (43, "Despesas administrativas", "Benefícios (VT, Flash, adiantamentos)", "Fixo"),
    (44, "Despesas administrativas", "FGTS", "Fixo"),
    (45, "Despesas administrativas", "INSS", "Fixo"),
    (46, "Despesas administrativas", "Estágio", "Fixo"),
    (47, "Despesas administrativas", "Sindicato e outros de pessoal", "Fixo"),
    (48, "Despesas administrativas", "Água, limpeza e manutenção predial", "Fixo"),
    (49, "Outras receitas e despesas operacionais", "Outras receitas operacionais", "Outras"),
    (50, "Outras receitas e despesas operacionais", "Outras despesas operacionais", "Outras"),
    (51, "Outras receitas e despesas operacionais", "Despesa intragrupo Iluminar/Lumeris (eliminada no Total)", "Outras"),
    (52, "Outras receitas e despesas operacionais", "Receita intragrupo Iluminar/Lumeris (eliminada no Total)", "Outras"),
    (53, "Resultado financeiro", "Rendimentos de aplicações financeiras", "Financeiro"),
    (54, "Resultado financeiro", "Juros recebidos e descontos obtidos", "Financeiro"),
    (55, "Resultado financeiro", "Variação cambial ativa", "Financeiro"),
    (56, "Resultado financeiro", "Juros sobre empréstimos e financiamentos", "Financeiro"),
    (57, "Resultado financeiro", "Tarifas bancárias e IOF", "Financeiro"),
    (58, "Resultado financeiro", "Variação cambial passiva", "Financeiro"),
    (59, "Resultado financeiro", "Custo de antecipação de recebíveis", "Financeiro"),
    (60, "Impostos sobre o lucro", "IRPJ", "Imposto s/ lucro"),
    (61, "Impostos sobre o lucro", "CSLL", "Imposto s/ lucro"),
    # criadas depois: ficam nos grupos pelo dre.INST_COD / dre.ADM_COD
    (62, "Custos de instalação e serviços", "EPI e segurança do trabalho", "Variável"),
    (63, "Despesas administrativas", "Uniformes", "Fixo"),
    (64, "Receita bruta", "Venda de mercadorias (NF-e)", "Receita"),     # dre.RB_COD
    (65, "Despesas administrativas", "Rescisões trabalhistas", "Variável"),   # dre.ADM_COD
    (66, "Deduções da receita", "CBS (reforma tributária, a partir de 2027)", "Variável"),   # dre.DED_COD
    (67, "Deduções da receita", "IBS (reforma tributária, a partir de 2027)", "Variável"),   # dre.DED_COD
    # 1º/12/2026 (usuário): repasse do kit sai de "Outras receitas" (49) para linha própria; compra de participação
    # societária é movimento patrimonial: fica só no caixa e nas contas a pagar, fora da DRE (dre.FORA_DRE)
    (68, "CMV – equipamentos e materiais", "Promoção de vendas (repasse do kit)", "Outras"),   # no CMV desde 3/12/2026 (dre.COD_REPASSE),
    (69, "Fora do resultado (só caixa)", "Compra de participação societária (só caixa)", "Fora da DRE"),
    # 2/12/2026 (usuário): bônus dos vendedores (Comercial › Configurações), no mês em que o período fecha
    (70, "Despesas comerciais", "Bonificação da equipe comercial", "Variável"),
    # 3/12/2026 (usuário): dívidas e investimentos abaixo do lucro líquido, sem mudar o resultado (dre.FORA_DRE)
    (71, "Fora do resultado (só caixa)", "Dívidas – parcelas de empréstimos, financiamentos e parcelamentos", "Fora da DRE"),
    (72, "Fora do resultado (só caixa)", "Investimentos – equipamentos, veículos e obras", "Fora da DRE"),
    # 4/12/2026 (usuário): bonificação operacional da equipe própria (Pessoas › Bonificação operacional), dre.INST_COD
    (73, "Custos de instalação e serviços", "Bonificação da equipe de instalação", "Variável"),
]

CATEGORIAS_CONTA_AZUL = [
    "Água e Saneamento", "Aluguel", "Combustíveis", "Combustiveis - TICKET LOG",
    "Comissões de Vendedores", "Compra", "COMPRA PONTO NOVO ESTOQUE", "Copa e Cozinha",
    "Correios", "CREA / ART / Taxas Técnicas", "Descontos incondicionais obtidos",
    "DESPESAS ADMINISTRATIVAS", "DESPESAS COM CARTAO",
    "DESPESAS COMERCIAIS- FERRAMENTAS DE TRABALHO", "DEVOLUÇÃO DE PAGAMENTO",
    "Energia Elétrica", "EPI", "Estoque", "Férias", "Fretes pagos",
    "Honorários - Instaladores Terceirizados", "Honorários (outros)", "ISS sobre Faturamento",
    "KIT Fotovoltaico", "Manutenção de Veículos", "Marketing e Publicidade",
    "Materiais Aplicados na Prestação de Serviços", "Materiais de Escritório",
    "MATERIAL DE CONSUMO (TIPO BATERIAS/FONTES ...)", "MATERIAL DE USO E CONSUMO",
    "MONITORAMENTO", "Pedágios", "Receitas de Serviços", "Receitas de Vendas",
    "RECEITAS DIVERSAS", "Reembolso", "Retenção - Darf 1708 - IRRF",
    "SALARIOS - COOPERADOS ADM", "SEGURO - VENDA (custo)", "SEGURO - VENDAS (receita)",
    "Seguros de Veículos", "Serviços Contratados", "Tarifas Bancárias",
    "Telefonia e Internet", "Telefonia Móvel", "Transitória", "Transitória Saída",
    "Transporte Urbano (táxi, Uber)", "Uniformes",
]

PARAMS_PADRAO = {
    "empresa": "Grupo Iluminar / Lumeris",
    "ano": "2026",
    "mes_fechamento": "9",
    "regime": "Lucro real / Simples Nacional",
    "margem_minima": "0.2",
    "custo_interno_modulo": "0",
    "estoque_inicial": "0",
    "valor_modulo_terceirizado": "120",
    "wp_modulo": "620",
    "empresa_conta_azul": "ILUMINAR",
    "iss_aliquota": "0.05",
    "colaboradores": "11",
    "saldo_inicial_caixa": "0",
    "tolerancia_dias": "3",
    # regras vindas da planilha v2
    "empresa_padrao_abas": "ILUMINAR",   # empresa das linhas sem empresa em Manutenção Contínua e ISS-IMS
    "pis_cofins_modo": "planilha",       # planilha = 9,25% sobre a receita bruta | real = só estima onde não há lançamento
    "auto_kit": "1",                     # 1 = reconhece o custo do kit (cód. 14) a partir dos projetos
    "auto_comissao": "1",                # 1 = reconhece a comissão (cód. 28) a partir dos projetos
    "auto_iss": "1",                     # 1 = reconhece o ISS (cód. 9) a partir dos projetos
    "comissao_aliquota": "0.05",         # comissão padrão (% da venda) quando a coluna Comissão do projeto está vazia
    "inadimplencia_dias": "30",          # recebível em aberto vencido há mais dias que isso = inadimplência
    "pdd_dias": "90",                    # vencido há mais dias que isso = PDD
    # folha (RH e Pessoas): valores em % e dias de vencimento das contas a pagar geradas
    "folha_fgts_pct": "8",
    "folha_jornada_horas": "8",          # horas de um dia inteiro no Controle de presença
    "folha_meio_periodo_horas": "4",
    "folha_horas_mes": "220",            # todos os vínculos: salário ÷ 220 = valor da hora (4/12/2026)
    "folha_tolerancia_atraso_min": "10",  # atraso/saída antecipada até 10 min no dia não desconta (CLT art. 58 §1º)
    "folha_adicional_extra_pct": "50",   # hora extra em dia útil e sábado
    "folha_adicional_domingo_pct": "100",  # hora trabalhada em domingo e feriado
    "folha_adicional_extra_clt_pct": "60",  # só CLT, dia útil e sábado: 60% como a contabilidade (usuário, 4/12/2026)
    "folha_inss_iluminar_pct": "0",      # INSS patronal + RAT + terceiros (lucro real)
    "folha_inss_lumeris_pct": "0",       # Simples Nacional: normalmente 0 (anexo III)
    "folha_provisoes": "1",              # 1 = soma provisão de férias + 1/3 e 13º no custo da empresa
    "folha_dia_adiantamento": "15",      # adiantamento CLT (40%) no dia 15 do mês
    "folha_dia_saldo": "5",              # saldo CLT e bolsa de estágio: dia 5 FIXO do mês seguinte (não é dia útil)
    "folha_dia_util_salario": "5",       # (antigo; não é mais usado desde 4/12/2026)
    "folha_dia_fechamento_flash": "25",  # dia em que o Flash do mês seguinte é fechado para pedir o faturamento
    "folha_dia_cooperados": "5",
    "folha_dia_encargos": "20",          # FGTS e INSS no mês seguinte
    "saldo_inicial_iluminar": "0",       # saldo de caixa antes do 1º extrato importado, por empresa
    "saldo_inicial_lumeris": "0",
    "auto_seguradora": "0",              # 1 = reconhece o custo pago à seguradora (cód. 27) a partir do ISS-IMS
    # projetos concluídos a partir desta data: na DRE geral só entram impostos de NOTAS emitidas/registradas no sistema
    "impostos_reais_desde": "2026-12-01",
    # relatório Comercial (26/11/2026): vendedores que aparecem no campo Vendedor dos projetos (um por linha)
    "vendedores": "Victor Hugo\nPedro Rosso\nEduardo\nGilberto Alves",
    # fluxo de caixa de planejamento: reserva = quantos meses de saídas fixas o caixa deve guardar (1, 3 ou 6)
    "fluxo_reserva_meses": "1",
    "meta_vendas_mes": "500000",         # meta de vendas do mês: o Fluxo de Planejamento compara com a venda necessária
    # Comercial › Orçado × Realizado (1º/12/2026), regras da planilha "Objetivo x Realizado" do comercial:
    # decêndio batido = valor fixo; mês/trimestre/semestre/ano batido = % do realizado; a partir de 80% da meta, metade
    "bonus_decendio_valor": "400",
    "bonus_mensal_pct": "0.005",
    "bonus_trimestre_pct": "0.004",
    "bonus_semestre_pct": "0.003",
    "bonus_anual_pct": "0.002",
    "bonus_parcial_minimo": "0.8",
    "bonus_parcial_fator": "0.5",
    "vendedores_sem_bonus": "Eduardo",   # vendem e contam na meta da equipe, mas não recebem bônus nem comissão (um por linha)
    # DRE Contábil da Iluminar (Lucro Real), pelo modelo "DRE Estimada" do contador (26/11/2026):
    "lr_depreciacao_mensal": "4568.19",  # depreciação do mês: 376,37 (custo) + 4.191,82 (despesa), valores do contador
    "lr_prejuizo_saldo": "",             # saldo de prejuízo fiscal a compensar; vazio = abate 30% sempre, como no modelo
    "lr_prejuizo_desde": "",             # mês (AAAA-MM) em que o saldo acima foi informado: vale do trimestre dele em diante
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS params (chave TEXT PRIMARY KEY, valor TEXT);
CREATE TABLE IF NOT EXISTS empresas (
    nome TEXT PRIMARY KEY, regime TEXT, estimar_pis_cofins INTEGER DEFAULT 0, aliq_pis_cofins REAL DEFAULT 0.0925);
CREATE TABLE IF NOT EXISTS plano_contas (
    codigo INTEGER PRIMARY KEY, grupo TEXT, nome TEXT, natureza TEXT);
CREATE TABLE IF NOT EXISTS kpi_metas (chave TEXT PRIMARY KEY, meta REAL, direcao TEXT DEFAULT 'maior');
CREATE TABLE IF NOT EXISTS categorias (nome TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS depara_extrato (
    id INTEGER PRIMARY KEY AUTOINCREMENT, palavra TEXT, categoria TEXT);

CREATE TABLE IF NOT EXISTS instalacao (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    id_projeto TEXT, cliente TEXT, inicio TEXT, mod_pagto TEXT, venda_valor REAL,
    status_projeto TEXT, status_nf TEXT, valor_nf REAL, data_conclusao TEXT,
    entrada REAL, data_entrada TEXT, final REAL, data_final TEXT,
    nf_repasse TEXT, repasse_valor REAL, repasse_data TEXT,
    compra_kit REAL, instalacao REAL, material REAL, art REAL, comissao REAL,
    equipe TEXT, empresa TEXT, modulos REAL, observacao TEXT, total_recebido_planilha REAL);
CREATE TABLE IF NOT EXISTS manutencao (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    id_projeto TEXT, cliente TEXT, data TEXT, mod_pagto TEXT, venda_valor REAL,
    status_fin TEXT, status_nf TEXT, valor_nf REAL, data_conclusao TEXT,
    entrada REAL, data_entrada TEXT, final REAL, data_final TEXT,
    instalacao REAL, material REAL, art REAL, equipe TEXT, empresa TEXT, observacao TEXT);
CREATE TABLE IF NOT EXISTS continua (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    id_contrato TEXT, cliente TEXT, mod_pagto TEXT, venda_valor REAL, nf TEXT,
    vencimento TEXT, status TEXT, data_recebimento TEXT,
    instalacao REAL, material REAL, art REAL, equipe TEXT, empresa TEXT, observacao TEXT);
CREATE TABLE IF NOT EXISTS seguros (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    data TEXT, numero TEXT, cliente TEXT, mod_pagto TEXT, valor REAL, status_fin TEXT,
    recebido REAL, data_recebimento TEXT, seguradora REAL, empresa TEXT, observacao TEXT);
CREATE TABLE IF NOT EXISTS preventiva (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    id_contrato TEXT, cliente TEXT, mod_pagto TEXT, status_fin TEXT, equipe TEXT, empresa TEXT,
    venda_valor REAL, parcelas INTEGER, primeiro_vencimento TEXT, vig_inicio TEXT, vig_fim TEXT,
    instalacao REAL, material REAL, material_externo REAL, art REAL, observacao TEXT,
    renovado_de INTEGER, renovado_para INTEGER);
CREATE TABLE IF NOT EXISTS custos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ano INTEGER, mes INTEGER, codigo INTEGER, descricao TEXT, empresa TEXT,
    valor REAL, dia TEXT, status TEXT, observacao TEXT,
    vencimento TEXT, fornecedor TEXT, categoria TEXT, forma TEXT, parcela TEXT,
    so_pagamento INTEGER, data_pagamento TEXT, conciliar_manual INTEGER);
CREATE TABLE IF NOT EXISTS operacional (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ano INTEGER, mes INTEGER, leads REAL, propostas REAL,
    estoque_entradas REAL, estoque_saidas REAL, UNIQUE(ano, mes));

-- Comercial › Orçado × Realizado (1º/12/2026): meta de cada vendedor (vendedor '*' = equipe). periodo: M01..M12 (mês),
-- T1..T4, S1, S2 e A (valor próprio; sem ele, a soma dos meses). O decêndio é a meta do mês ÷ 3.
CREATE TABLE IF NOT EXISTS metas_vendas (
    ano INTEGER NOT NULL, periodo TEXT NOT NULL, vendedor TEXT NOT NULL, valor REAL,
    PRIMARY KEY (ano, periodo, vendedor));

-- Comercial › Configurações (2/12/2026): regras de comissão, metas e bônus com vigência. Cada regra vale da data de
-- início até a véspera da próxima; dados = JSON (comercial_regras.py). agenda_id = compromisso da Agenda no dia em que
-- a regra entra em vigor.
CREATE TABLE IF NOT EXISTS comercial_regras (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, inicio TEXT NOT NULL UNIQUE, dados TEXT NOT NULL,
    agenda_id INTEGER, criado_em TEXT, alterado_em TEXT);

CREATE TABLE IF NOT EXISTS dados_mensais (
    ano INTEGER, mes INTEGER, indicador TEXT, empresa TEXT, valor REAL,
    PRIMARY KEY (ano, mes, indicador, empresa));

CREATE TABLE IF NOT EXISTS relatorio_manual (
    inicio TEXT, fim TEXT, chave TEXT, valor REAL, texto TEXT,
    PRIMARY KEY (inicio, fim, chave));

-- Relatórios › Análise Controller (30/11/2026, controller_claude.py): cada análise pronta do agente controller-lumeris,
-- com o pacote de números do sistema que ela usou e a conferência dos valores do texto contra esse pacote
CREATE TABLE IF NOT EXISTS controller_analises (
    id INTEGER PRIMARY KEY AUTOINCREMENT, criado_em TEXT, autor TEXT, visao TEXT, ano INTEGER, mes INTEGER,
    situacao TEXT, resposta TEXT, verificacao TEXT, pacote TEXT, duracao_s INTEGER);

CREATE TABLE IF NOT EXISTS contas_plano (
    origem TEXT, ref TEXT, data_prevista TEXT, forma TEXT, parcelas INTEGER, banco TEXT, justificativa TEXT,
    PRIMARY KEY (origem, ref));

CREATE TABLE IF NOT EXISTS contas_ajustes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, origem TEXT, ref TEXT, n INTEGER, data TEXT,
    desconto REAL, juros REAL, multa REAL, tarifa REAL, venda_antes REAL, venda_depois REAL,
    observacao TEXT, criado_em TEXT);

CREATE TABLE IF NOT EXISTS contratos_visto (chave TEXT PRIMARY KEY, visto TEXT);

CREATE TABLE IF NOT EXISTS contas_parcelas (
    origem TEXT, ref TEXT, n INTEGER, data_prevista TEXT, valor REAL, forma TEXT, banco TEXT,
    baixa_data TEXT, baixa_valor REAL, PRIMARY KEY (origem, ref, n));

CREATE TABLE IF NOT EXISTS lancamentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo TEXT, vencimento TEXT, valor REAL, fornecedor_cliente TEXT, categoria TEXT,
    centro_custos TEXT, observacao TEXT, conciliar_manual INTEGER, empresa TEXT);
CREATE TABLE IF NOT EXISTS extrato_config (
    banco TEXT PRIMARY KEY, primeira_linha INTEGER, col_data INTEGER, col_desc INTEGER,
    col_desc2 INTEGER, col_valor INTEGER, col_debito INTEGER);
CREATE TABLE IF NOT EXISTS extrato_bruto (
    banco TEXT, linha INTEGER, dados TEXT, PRIMARY KEY (banco, linha));

-- bloco Banco (modelo Conta Azul): contas financeiras, extrato permanente e conciliações gravadas
-- Fiscal: dados fiscais por empresa, certificado A1, integrações (APIs/webhooks), tomadores, notas emitidas e recebidas
CREATE TABLE IF NOT EXISTS fiscal_empresas (empresa TEXT PRIMARY KEY, dados TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS fiscal_modelos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, empresa TEXT, tipo TEXT, nome TEXT, dados TEXT, padrao INTEGER DEFAULT 0,
    ativo INTEGER DEFAULT 1, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS fiscal_produtos (item_id INTEGER PRIMARY KEY, dados TEXT, atualizado_em TEXT);
-- regras fiscais por NCM (modelo Conta Azul): valem para todos os produtos cujo NCM começa com `ncm`; o produto pode ter exceção
CREATE TABLE IF NOT EXISTS fiscal_regras (
    id INTEGER PRIMARY KEY AUTOINCREMENT, empresa TEXT NOT NULL, ncm TEXT NOT NULL, nome TEXT, dados TEXT, atualizado_em TEXT,
    UNIQUE (empresa, ncm));
-- extrato e saldo por API do banco (18/11/2026): credenciais por conta (segredo e senha do certificado cifrados)
CREATE TABLE IF NOT EXISTS banco_api (
    conta_id INTEGER PRIMARY KEY, banco TEXT, ambiente TEXT, client_id TEXT, segredo_cifrado TEXT, pfx_path TEXT,
    pfx_senha_cifrada TEXT, conta_corrente TEXT, titular TEXT, valido_ate TEXT, ativo INTEGER DEFAULT 0,
    ultimo_sync TEXT, ultimo_erro TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS banco_saldo (
    conta_id INTEGER, data TEXT, saldo REAL, bloqueado REAL, limite REAL, consultado_em TEXT, PRIMARY KEY (conta_id, data));
-- Itaú (7/12/2026): o banco entrega uma credencial por API (extrato, cobrança, pix), cada uma com o seu certificado
CREATE TABLE IF NOT EXISTS banco_cred (
    conta_id INTEGER NOT NULL, servico TEXT NOT NULL, client_id TEXT, segredo_cifrado TEXT, pfx_path TEXT, pfx_senha_cifrada TEXT,
    titular TEXT, valido_ate TEXT, atualizado_em TEXT, PRIMARY KEY (conta_id, servico));
-- dados da cobrança da conta (agência/conta, carteira, chave Pix, multa e juros) e boletos emitidos pelo ERP
CREATE TABLE IF NOT EXISTS banco_cobranca (
    conta_id INTEGER PRIMARY KEY, agencia TEXT, conta TEXT, carteira TEXT, chave_pix TEXT, multa_pct REAL, juros_mes_pct REAL,
    especie TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS banco_boletos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, conta_id INTEGER NOT NULL, origem TEXT NOT NULL, ref TEXT NOT NULL, n INTEGER DEFAULT 0,
    nosso_numero TEXT NOT NULL, id_boleto TEXT, valor REAL, vencimento TEXT, emissao TEXT, pagador TEXT, descricao TEXT,
    linha_digitavel TEXT, codigo_barras TEXT, pix_emv TEXT, txid TEXT, situacao TEXT, pago_em TEXT, valor_pago REAL,
    erro TEXT, resposta TEXT, criado_por TEXT, criado_em TEXT, atualizado_em TEXT, UNIQUE (conta_id, nosso_numero));
CREATE UNIQUE INDEX IF NOT EXISTS ux_boleto_ativo ON banco_boletos (origem, ref, n) WHERE situacao IN ('pendente', 'emitido');
-- entrega técnica do projeto (17/11/2026): seções do engenheiro com fotos, resumo do sistema, materiais, NFs anexadas
-- app de campo da entrega técnica (2/12/2026, campo_app.py): ligação, pessoas de campo, projetos liberados, o que chegou
CREATE TABLE IF NOT EXISTS campo_config (id INTEGER PRIMARY KEY CHECK (id=1), url TEXT, chave TEXT, ativo INTEGER DEFAULT 0,
    ultimo_sync TEXT, ultimo_erro TEXT, resumo TEXT);
CREATE TABLE IF NOT EXISTS campo_pessoas (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, login TEXT UNIQUE NOT NULL,
    func_id INTEGER, empresa TEXT, ativo INTEGER DEFAULT 1, senha_hash_pendente TEXT, criado_em TEXT, terc_id INTEGER);
CREATE TABLE IF NOT EXISTS terc_empresas (id INTEGER PRIMARY KEY AUTOINCREMENT, razao TEXT NOT NULL, cnpj TEXT, contato TEXT,
    telefone TEXT, email TEXT, obs TEXT, ativo INTEGER DEFAULT 1, criado_em TEXT);
CREATE TABLE IF NOT EXISTS terceiros (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, cpf TEXT, telefone TEXT, funcao TEXT,
    empresa_id INTEGER, obs TEXT, ativo INTEGER DEFAULT 1, aso_validade TEXT, nr35_validade TEXT, nr10_validade TEXT,
    criado_em TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS campo_acessos (pessoa_id INTEGER NOT NULL, tab TEXT NOT NULL, ref INTEGER NOT NULL,
    PRIMARY KEY (pessoa_id, tab, ref));
CREATE TABLE IF NOT EXISTS campo_recebidos (app_id TEXT PRIMARY KEY, tab TEXT, ref INTEGER, secao TEXT, tipo TEXT, arquivo TEXT,
    destino TEXT, pessoa TEXT, tirado_em TEXT, lat REAL, lon REAL, recebido_em TEXT);
CREATE TABLE IF NOT EXISTS campo_avisos (app_id TEXT PRIMARY KEY, tab TEXT, ref INTEGER, pessoa TEXT, obs TEXT, em TEXT,
    recebido_em TEXT);
CREATE TABLE IF NOT EXISTS entregas_tecnicas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, vinc_tab TEXT NOT NULL, vinc_ref INTEGER NOT NULL, dados TEXT, pdf_path TEXT,
    gerado_em TEXT, atualizado_em TEXT, UNIQUE (vinc_tab, vinc_ref));
CREATE TABLE IF NOT EXISTS fiscal_certificados (
    empresa TEXT PRIMARY KEY, arquivo TEXT, titular TEXT, cnpj TEXT, emissor TEXT, valido_de TEXT, valido_ate TEXT,
    senha_cifrada TEXT, enviado_em TEXT);
CREATE TABLE IF NOT EXISTS fiscal_integracoes (
    empresa TEXT, servico TEXT, provedor TEXT, ambiente TEXT DEFAULT 'homologacao', token_cifrado TEXT, url_base TEXT,
    webhook_segredo TEXT, ativo INTEGER DEFAULT 0, atualizado_em TEXT, PRIMARY KEY (empresa, servico));
CREATE TABLE IF NOT EXISTS fiscal_tomadores (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, cpf_cnpj TEXT, dados TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS fiscal_notas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, empresa TEXT, tipo TEXT, padrao TEXT, status TEXT DEFAULT 'rascunho',
    numero TEXT, serie TEXT, chave TEXT, protocolo TEXT, codigo_verificacao TEXT, link TEXT, data_emissao TEXT, competencia TEXT,
    tomador TEXT, servico TEXT, itens TEXT, valores TEXT, vinc_tab TEXT, vinc_ref INTEGER, info_adicional TEXT,
    xml_path TEXT, pdf_path TEXT, retorno TEXT, criado_em TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS fiscal_recebidas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, empresa TEXT, tipo TEXT, chave TEXT UNIQUE, numero TEXT, serie TEXT, emissao TEXT,
    emitente TEXT, emitente_cnpj TEXT, valor REAL, situacao TEXT DEFAULT 'completa', manifestacao TEXT DEFAULT 'pendente',
    origem TEXT, xml_path TEXT, dados TEXT, custo_ids TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS fiscal_eventos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nota_id INTEGER, recebida_id INTEGER, quando TEXT, tipo TEXT, descricao TEXT);
-- avisos (webhooks) dos provedores fiscais já recebidos: o mesmo aviso repetido não é processado de novo.
-- chave = serviço + provedor + SHA-256 do corpo bruto (nunca CPF/CNPJ/e-mail); o corpo em si não é guardado aqui.
CREATE TABLE IF NOT EXISTS fiscal_webhook_recebidos (chave TEXT PRIMARY KEY, servico TEXT, provedor TEXT, recebido_em TEXT);

-- Pessoas: cadastro de funcionários (+ dados de RH), feriados, presença diária com locais e ajustes da folha
CREATE TABLE IF NOT EXISTS funcionarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, funcao TEXT, tipo TEXT DEFAULT 'CLT', area TEXT DEFAULT 'OBRA',
    empresa TEXT, admissao TEXT, desligamento TEXT, ativo INTEGER DEFAULT 1, ordem INTEGER DEFAULT 0,
    remuneracao_base TEXT DEFAULT 'mensal', salario REAL, vt_dia REAL, flash_valor REAL, flash_base TEXT DEFAULT 'mensal',
    adiantamento_pct REAL DEFAULT 40, taxa_coop_pct REAL, outros_beneficios REAL, obs TEXT);
CREATE TABLE IF NOT EXISTS feriados (data TEXT PRIMARY KEY, nome TEXT);
-- RH (18/11/2026, rh.py): documentos com validade, férias, ficha de EPI, checklist de admissão, banco de horas,
-- avaliação de desempenho e pesquisa de clima (NR-1, respostas anônimas)
CREATE TABLE IF NOT EXISTS folha_contabil (
    empresa TEXT NOT NULL, competencia TEXT NOT NULL, calculo TEXT NOT NULL, cpf TEXT NOT NULL, func_id INTEGER, nome TEXT,
    dados TEXT, liquido REAL, arquivo TEXT, importado_em TEXT, PRIMARY KEY (empresa, competencia, calculo, cpf));
CREATE TABLE IF NOT EXISTS folha_contabil_resumo (
    empresa TEXT NOT NULL, competencia TEXT NOT NULL, calculo TEXT NOT NULL, dados TEXT, arquivo TEXT, importado_em TEXT,
    PRIMARY KEY (empresa, competencia, calculo));
CREATE TABLE IF NOT EXISTS rh_documentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, func_id INTEGER NOT NULL, tipo TEXT NOT NULL, descricao TEXT, emissao TEXT, validade TEXT,
    arquivo TEXT, obs TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS rh_ferias (
    id INTEGER PRIMARY KEY AUTOINCREMENT, func_id INTEGER NOT NULL, periodo_inicio TEXT NOT NULL, inicio TEXT NOT NULL, dias INTEGER NOT NULL,
    abono_dias INTEGER DEFAULT 0, obs TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS rh_epi (
    id INTEGER PRIMARY KEY AUTOINCREMENT, func_id INTEGER NOT NULL, data TEXT NOT NULL, item_id INTEGER, descricao TEXT, qtd REAL DEFAULT 1,
    ca TEXT, ca_validade TEXT, saida_id INTEGER UNIQUE, motivo TEXT, devolvido_em TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS rh_checklist (
    func_id INTEGER NOT NULL, chave TEXT NOT NULL, feito_em TEXT, nao_aplica INTEGER DEFAULT 0, obs TEXT, PRIMARY KEY (func_id, chave));
CREATE TABLE IF NOT EXISTS rh_banco_horas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, func_id INTEGER NOT NULL, data TEXT NOT NULL, horas REAL NOT NULL, motivo TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS rh_avaliacoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, func_id INTEGER NOT NULL, data TEXT NOT NULL, periodo TEXT, avaliador TEXT, notas TEXT, media REAL,
    pontos_fortes TEXT, melhorar TEXT, plano TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS rh_clima (
    id INTEGER PRIMARY KEY AUTOINCREMENT, titulo TEXT, inicio TEXT, status TEXT DEFAULT 'aberta', acoes TEXT);
CREATE TABLE IF NOT EXISTS rh_clima_respostas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, pesquisa_id INTEGER NOT NULL, setor TEXT, respostas TEXT NOT NULL, comentario TEXT);
CREATE TABLE IF NOT EXISTS presenca (
    func_id INTEGER NOT NULL, data TEXT NOT NULL, situacao TEXT NOT NULL, obs TEXT, PRIMARY KEY (func_id, data));
-- bonificação operacional (4/12/2026): participantes, valores com vigência, inclusão por obra e descontos do mês
CREATE TABLE IF NOT EXISTS bonus_participantes (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, papel TEXT NOT NULL,
    func_id INTEGER, ativo INTEGER DEFAULT 1, ordem INTEGER, criado_em TEXT);
CREATE TABLE IF NOT EXISTS bonus_valores (id INTEGER PRIMARY KEY AUTOINCREMENT, part_id INTEGER NOT NULL, inicio TEXT NOT NULL,
    valor_modulo REAL, valor_homologacao REAL, UNIQUE (part_id, inicio));
CREATE TABLE IF NOT EXISTS bonus_obra (ref INTEGER NOT NULL, part_id INTEGER NOT NULL, incluido INTEGER NOT NULL, PRIMARY KEY (ref, part_id));
CREATE TABLE IF NOT EXISTS bonus_descontos (ano INTEGER NOT NULL, mes INTEGER NOT NULL, part_id INTEGER NOT NULL, valor REAL, obs TEXT,
    PRIMARY KEY (ano, mes, part_id));
CREATE TABLE IF NOT EXISTS presenca_locais (
    func_id INTEGER NOT NULL, data TEXT NOT NULL, destino TEXT NOT NULL, PRIMARY KEY (func_id, data, destino));
-- escala: quem está previsto em qual projeto/local num período (a presença nasce "prevista" e só é confirmada)
CREATE TABLE IF NOT EXISTS escala (
    id INTEGER PRIMARY KEY AUTOINCREMENT, func_id INTEGER NOT NULL, destino TEXT NOT NULL, de TEXT NOT NULL, ate TEXT NOT NULL, criado_em TEXT);
-- rotina do financeiro: agenda (compromissos em datas), cronograma semanal (atividades com horário) e o que foi feito
CREATE TABLE IF NOT EXISTS agenda_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT, titulo TEXT NOT NULL, descricao TEXT, categoria TEXT, rec TEXT NOT NULL DEFAULT 'unica', data TEXT,
    dia INTEGER, modo TEXT DEFAULT 'dia', ajuste TEXT DEFAULT 'antecipar', inicio TEXT, fim TEXT, responsavel TEXT, tela TEXT, ativo INTEGER DEFAULT 1, criado_em TEXT);
CREATE TABLE IF NOT EXISTS agenda_rotinas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, titulo TEXT NOT NULL, descricao TEXT, categoria TEXT, dia_semana INTEGER NOT NULL, hora_ini TEXT NOT NULL,
    hora_fim TEXT NOT NULL, de TEXT, ate TEXT, responsavel TEXT, tela TEXT, ativo INTEGER DEFAULT 1, criado_em TEXT);
CREATE TABLE IF NOT EXISTS agenda_feitos (
    tipo TEXT NOT NULL, ref INTEGER NOT NULL, data TEXT NOT NULL, por TEXT, obs TEXT, feito_em TEXT, PRIMARY KEY (tipo, ref, data));
-- precificação (24/11/2026): orçamentos de instalação; entrada = o que foi digitado, resultado = cálculo do servidor
CREATE TABLE IF NOT EXISTS precificacoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, cliente TEXT NOT NULL, empresa TEXT, entrada TEXT, resultado TEXT, opcao TEXT,
    preco REAL, margem REAL, status TEXT DEFAULT 'ABERTO', projeto_id INTEGER, obs TEXT, criado_em TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS folha_ajustes (
    ano INTEGER, mes INTEGER, func_id INTEGER, campo TEXT, valor REAL, PRIMARY KEY (ano, mes, func_id, campo));
-- rescisão / acerto de saída: dados da saída e os valores ajustados à mão (JSON {verba: valor}); confirmada gera as contas
CREATE TABLE IF NOT EXISTS rescisoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, func_id INTEGER NOT NULL, data_saida TEXT NOT NULL, motivo TEXT NOT NULL,
    aviso TEXT, salario_na_folha INTEGER DEFAULT 0, ferias_vencidas REAL DEFAULT 0, ajustes TEXT, obs TEXT,
    status TEXT DEFAULT 'rascunho', criado_em TEXT, confirmado_em TEXT, UNIQUE (func_id, data_saida));

-- módulo Estoque: itens, compras (entradas) e requisições (saídas) com o centro de custo de destino
CREATE TABLE IF NOT EXISTS estoque_itens (
    id INTEGER PRIMARY KEY AUTOINCREMENT, codigo TEXT, nome TEXT NOT NULL, categoria TEXT, minimo REAL, maximo REAL,
    saldo_inicial REAL DEFAULT 0, custo_inicial REAL DEFAULT 0, ativo INTEGER DEFAULT 1, origem TEXT DEFAULT 'sistema');
CREATE TABLE IF NOT EXISTS estoque_entradas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, fornecedor TEXT, nf TEXT, item_id INTEGER NOT NULL,
    qtd REAL NOT NULL, preco_unit REAL NOT NULL, origem TEXT DEFAULT 'sistema', criado_em TEXT);
CREATE TABLE IF NOT EXISTS estoque_saidas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, quem TEXT, destino_texto TEXT, item_id INTEGER NOT NULL,
    qtd REAL NOT NULL, custo_unit REAL, valor REAL, vinc_tab TEXT, vinc_ref INTEGER, centro_id INTEGER,
    obs TEXT, origem TEXT DEFAULT 'sistema', criado_em TEXT);
CREATE TABLE IF NOT EXISTS estoque_devolucoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, saida_id INTEGER NOT NULL, data TEXT NOT NULL, qtd REAL NOT NULL,
    quem TEXT, obs TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS estoque_centros (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL UNIQUE, codigo_dre INTEGER, empresa TEXT, ativo INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS estoque_destinos (
    chave TEXT PRIMARY KEY, texto TEXT, vinc_tab TEXT, vinc_ref INTEGER, centro_id INTEGER);
-- controle financeiro do estoque: nota de compra (liga entradas e contas a pagar), o que já foi escolhido para cada
-- código do fornecedor, pedidos de liberação acima do teto e custos marcados como "não é de estoque"
CREATE TABLE IF NOT EXISTS estoque_nf (
    id INTEGER PRIMARY KEY AUTOINCREMENT, chave TEXT, numero TEXT, serie TEXT, cnpj TEXT, fornecedor TEXT, emissao TEXT, data TEXT,
    total_produtos REAL, total_nota REAL, total_estoque REAL, empresa TEXT, origem TEXT, arquivo TEXT, custo_ids TEXT,
    sem_conta INTEGER DEFAULT 0, obs TEXT, fora TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS estoque_nf_mapa (
    cnpj TEXT NOT NULL, cod_forn TEXT NOT NULL, descricao TEXT, item_id INTEGER, fator REAL DEFAULT 1, atualizado_em TEXT,
    PRIMARY KEY (cnpj, cod_forn));
CREATE TABLE IF NOT EXISTS estoque_liberacoes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, mes TEXT NOT NULL, valor REAL NOT NULL, origem TEXT, fornecedor TEXT, nf_id INTEGER,
    motivo TEXT, pedido_por TEXT, pedido_em TEXT, status TEXT DEFAULT 'pendente', decidido_por TEXT, decidido_em TEXT, obs TEXT);
CREATE TABLE IF NOT EXISTS estoque_dispensas (tipo TEXT NOT NULL, ref TEXT NOT NULL, criado_em TEXT, PRIMARY KEY (tipo, ref));
-- Fornecedores (4/12/2026): cadastro pelo CNPJ (criado a partir das notas recebidas ou à mão); nomes digitados nas
-- compras do estoque ficam ligados a um cadastro em estoque_forn_nomes (nome já normalizado: MAIÚSCULAS, sem acento)
CREATE TABLE IF NOT EXISTS estoque_fornecedores (
    id INTEGER PRIMARY KEY AUTOINCREMENT, cnpj TEXT UNIQUE, nome TEXT NOT NULL, fantasia TEXT, telefone TEXT, email TEXT,
    contato TEXT, cidade TEXT, obs TEXT, ativo INTEGER DEFAULT 1, origem TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS estoque_forn_nomes (nome TEXT PRIMARY KEY, fornecedor_id INTEGER);
-- Pedido de compra (4/12/2026): AGUARDANDO (aprovação) -> APROVADO -> ENVIADO -> RECEBIDO; ou CANCELADO
CREATE TABLE IF NOT EXISTS estoque_pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL, fornecedor_id INTEGER, empresa TEXT DEFAULT 'ILUMINAR',
    status TEXT NOT NULL DEFAULT 'AGUARDANDO', obs TEXT, criado_por TEXT, criado_em TEXT, aprovado_por TEXT, aprovado_em TEXT,
    enviado_em TEXT, recebido_em TEXT, cancelado_em TEXT, nf_id INTEGER);
CREATE TABLE IF NOT EXISTS estoque_pedido_itens (
    pedido_id INTEGER NOT NULL, item_id INTEGER NOT NULL, qtd REAL NOT NULL, preco_unit REAL, PRIMARY KEY (pedido_id, item_id));

CREATE TABLE IF NOT EXISTS contas_fin (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT, tipo TEXT, banco TEXT, empresa TEXT,
    saldo_inicial REAL DEFAULT 0, ativa INTEGER DEFAULT 1, config TEXT, ordem INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS extrato_import (
    id INTEGER PRIMARY KEY AUTOINCREMENT, conta_id INTEGER, arquivo TEXT, criado_em TEXT,
    lidas INTEGER, novas INTEGER, repetidas INTEGER);
CREATE TABLE IF NOT EXISTS extrato_mov (
    id INTEGER PRIMARY KEY AUTOINCREMENT, conta_id INTEGER, data TEXT, descricao TEXT, valor REAL, doc TEXT,
    arquivado INTEGER DEFAULT 0, importacao_id INTEGER, manual INTEGER DEFAULT 0, criado_em TEXT);
CREATE INDEX IF NOT EXISTS ix_mov_conta ON extrato_mov (conta_id, data);
CREATE TABLE IF NOT EXISTS conc_link (
    id INTEGER PRIMARY KEY AUTOINCREMENT, mov_id INTEGER, origem TEXT, ref TEXT, n INTEGER DEFAULT 0,
    valor REAL, baixa_previa INTEGER DEFAULT 0, criado_em TEXT);
CREATE INDEX IF NOT EXISTS ix_link_mov ON conc_link (mov_id);
CREATE TABLE IF NOT EXISTS centros_custo (nome TEXT PRIMARY KEY);
-- envios recentes (POST): o mesmo envio repetido em menos de 10 s é ignorado (clique duplo, reenvio do navegador)
CREATE TABLE IF NOT EXISTS envios (chave TEXT PRIMARY KEY, rota TEXT, criado TEXT);
"""

CONTAS_FIN_PADRAO = [
    # nome, tipo, banco, empresa
    ("Caixa físico", "Caixa", "Caixa", "ILUMINAR"),
    ("Banco Inter Iluminar", "Conta corrente", "Inter", "ILUMINAR"),
    ("Banco Inter Lumeris", "Conta corrente", "Inter", "LUMERIS"),
    ("Santander Iluminar", "Conta corrente", "Santander", "ILUMINAR"),
    ("Santander Lumeris", "Conta corrente", "Santander", "LUMERIS"),
]

EXTRATO_CONFIG_PADRAO = [
    # banco, primeira linha, data, descrição, descrição 2, valor, débito (iguais aos valores provisórios da planilha)
    ("ILUMINAR", 7, 1, 2, 3, 4, None),
    ("LUMERIS", 2, 1, 2, None, 3, None),
]


# bloco "DADOS MENSAIS PARA OS KPIs E O RESUMO" da aba PARÂMETROS (uma linha por empresa)
INDICADORES_MENSAIS = [
    ("estoque_saldo", "Saldo de estoque (fim do mês)", "R$"),
    ("estoque_saidas", "Requisição do mês (material baixado para obras)", "R$"),
    ("estoque_entradas", "Entradas de estoque no mês (compras)", "R$"),
    ("caixa_saldo", "Saldo de caixa e aplicações (fim do mês)", "R$"),
    ("headcount", "Colaboradores (headcount)", "nº"),
]


# indicadores do estoque valem para o grupo todo (não separam por empresa): guardados com empresa = "GERAL"
INDICADORES_GERAIS = {"estoque_saldo", "estoque_saidas", "estoque_entradas"}

DIRECAO_KPI = {
    "receita_bruta": "maior", "receita_liquida": "maior", "crescimento_rl": "maior",
    "margem_bruta": "maior", "ebitda": "maior", "margem_ebitda": "maior",
    "lucro_liquido": "maior", "margem_liquida": "maior", "cmv_rl": "menor",
    "comercial_rl": "menor", "adm_rl": "menor", "margem_contribuicao": "maior",
    "custos_fixos": "menor", "ponto_equilibrio": "menor", "margem_seguranca": "maior",
    "ticket_medio": "maior", "receita_colaborador": "maior", "bookings": "maior",
    "backlog": "maior", "leads": "maior", "propostas": "maior", "cac": "menor",
    "financiadas_pct": "maior", "saldo_estoque": "menor", "giro_estoque": "maior",
    "cobertura_estoque": "menor", "contas_receber": "menor", "dso": "menor",
    "inadimplencia": "menor", "pdd_pct": "menor", "resultado_fin_rl": "maior",
    "ticket_venda": "maior", "conv_proposta": "maior", "conv_contrato": "maior",
    "compras_estoque": "menor", "contas_pagar": "menor",
}
