"""Banco de dados – criação e migrações: init_db (cria as tabelas, completa os dados iniciais e roda as migrações de
versões antigas), colunas novas, migrações de uma vez só (v2 e forma de pagamento) e os índices únicos contra registro
em dobro (só criados se não houver duplicados; nada é apagado).
Separado do db.py em 16/11/2026 sem mudar nada; o db.py continua oferecendo todos estes nomes (db.init_db etc.).
A trava, o erro e o backup vêm do db.py, importados no FIM deste arquivo: assim tanto `import db` quanto
`import db_migracoes` funcionam, em qualquer ordem."""
from __future__ import annotations

import datetime as dt
import sqlite3

from .db_esquema import (CATEGORIAS_CONTA_AZUL, CONTAS_FIN_PADRAO, DIRECAO_KPI, EXTRATO_CONFIG_PADRAO, INDICADORES_GERAIS,
                         PARAMS_PADRAO, PLANO, SCHEMA)


def init_db(con: sqlite3.Connection) -> None:
    with WRITE_LOCK:
        con.executescript(SCHEMA)
        from . import vendas_crm                  # ERP único (7/12/2026): CRM, vendas, obras, protocolos e avisos
        vendas_crm.garantir(con)
        from . import acesso_usuarios, agenda    # agenda de cada login (8/12/2026): dono e trava
        acesso_usuarios.tabela(con)
        agenda.garantir(con)
        con.commit()
        cur = con.cursor()
        cols = {r[1] for r in cur.execute("PRAGMA table_info(instalacao)")}
        if "total_recebido_planilha" not in cols:          # migração de bancos criados em versões anteriores
            cur.execute("ALTER TABLE instalacao ADD COLUMN total_recebido_planilha REAL")
        _migrar_colunas(cur)
        if cur.execute("SELECT COUNT(*) FROM plano_contas").fetchone()[0] == 0:
            cur.executemany("INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (?,?,?,?)", PLANO)
        for row in PLANO:
            if row[0] in (62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73):  # linhas novas (EPI, Uniformes, Venda de mercadorias, Rescisões, CBS, IBS, Promoção, Participação, Bonificação) em bancos antigos
                cur.execute("INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (?,?,?,?) ON CONFLICT DO NOTHING", row)
        for k, v in PARAMS_PADRAO.items():
            cur.execute("INSERT INTO params (chave, valor) VALUES (?,?) ON CONFLICT DO NOTHING", (k, v))
        cur.execute("INSERT INTO empresas (nome, regime, estimar_pis_cofins, aliq_pis_cofins) VALUES ('ILUMINAR','Lucro real',1,0.0925) ON CONFLICT DO NOTHING")
        cur.execute("INSERT INTO empresas (nome, regime, estimar_pis_cofins, aliq_pis_cofins) VALUES ('LUMERIS','Simples Nacional',0,0.0925) ON CONFLICT DO NOTHING")
        # Simples Nacional: sem PIS/COFINS e sem ISS à parte; o projeto leva a alíquota do DAS (8% até a pessoa mudar em Parâmetros)
        if "aliq_simples" not in {r[1] for r in cur.execute("PRAGMA table_info(empresas)")}:
            cur.execute("ALTER TABLE empresas ADD COLUMN aliq_simples REAL")
            cur.execute("UPDATE empresas SET aliq_simples=0.08 WHERE LOWER(TRIM(regime)) LIKE 'simples%'")
        if cur.execute("SELECT COUNT(*) FROM categorias").fetchone()[0] == 0:
            cur.executemany("INSERT INTO categorias (nome) VALUES (?)", [(c,) for c in CATEGORIAS_CONTA_AZUL])
        if cur.execute("SELECT COUNT(*) FROM depara_extrato").fetchone()[0] == 0:
            cur.executemany("INSERT INTO depara_extrato (palavra, categoria) VALUES (?,?)",
                            [("TARIFA", "Tarifas Bancárias"), ("PACOTE DE SERV", "Tarifas Bancárias")])
        for k, d in DIRECAO_KPI.items():
            cur.execute("INSERT INTO kpi_metas (chave, meta, direcao) VALUES (?,NULL,?) ON CONFLICT DO NOTHING", (k, d))
        for row in EXTRATO_CONFIG_PADRAO:
            cur.execute("INSERT INTO extrato_config (banco, primeira_linha, col_data, col_desc, col_desc2, col_valor, col_debito) "
                        "VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING", row)
        _migrar_v2(cur)
        from . import bonus_operacional           # 4/12/2026: participantes iniciais da bonificação operacional (uma vez)
        bonus_operacional.semear(cur)
        from . import banco_config               # 2/12/2026: categorias antigas com linha conhecida viram subcategorias dela
        banco_config.migrar(cur)
        # 26/11/2026: liga uma vez os projetos antigos ao cadastro de clientes quando o nome bate (os outros ficam na lista
        # "Projetos sem cliente" da tela Clientes)
        if not cur.execute("SELECT 1 FROM params WHERE chave='vinculo_clientes_v1'").fetchone():
            from . import fiscal_cadastros
            fiscal_cadastros.vincular_por_nome(cur)
            cur.execute("INSERT INTO params (chave, valor) VALUES ('vinculo_clientes_v1', '1') ON CONFLICT DO NOTHING")
        # 26/11/2026: saldo de prejuízo fiscal da Iluminar informado pelo contador (R$ 32.356,38, vale do 4º tri/2026 em
        # diante). Grava uma vez e só se o campo ainda estiver vazio (não apaga o que a pessoa já digitou).
        if not cur.execute("SELECT 1 FROM params WHERE chave='prejuizo_contador_2611'").fetchone():
            cur.execute("UPDATE params SET valor='32356.38' WHERE chave='lr_prejuizo_saldo' AND TRIM(COALESCE(valor,''))=''")
            cur.execute("UPDATE params SET valor='2026-11' WHERE chave='lr_prejuizo_desde' AND TRIM(COALESCE(valor,''))=''")
            cur.execute("INSERT INTO params (chave, valor) VALUES ('prejuizo_contador_2611', '1') ON CONFLICT DO NOTHING")
        # 27/11/2026: vendedores do RH (área Comercial) entram sozinhos; a lista de Parâmetros fica só com quem vende sem
        # estar no RH (sócio, chefe do comercial). Uma vez: tira DA LISTA DE PARÂMETROS os nomes que já vêm do RH (o RH não muda).
        if not cur.execute("SELECT 1 FROM params WHERE chave='vendedores_rh_v1'").fetchone():
            from . import comercial
            rh = {comercial._chave(r[0]) for r in cur.execute("SELECT nome, area, funcao FROM funcionarios").fetchall()
                  if comercial.eh_vendedor(r[1], r[2])}
            v = cur.execute("SELECT valor FROM params WHERE chave='vendedores'").fetchone()
            if v and rh:
                fica = [n.strip() for n in str(v[0] or "").replace(";", "\n").splitlines() if n.strip() and comercial._chave(n) not in rh]
                cur.execute("UPDATE params SET valor=? WHERE chave='vendedores'", ("\n".join(fica),))
            cur.execute("INSERT INTO params (chave, valor) VALUES ('vendedores_rh_v1', '1') ON CONFLICT DO NOTHING")
        # 23/11/2026 (v3.97.0): o Resumo saiu e o Painel executivo ficou. Uma versão intermediária do mesmo dia (já
        # desfeita) trocou as tarefas da agenda de "painel" para "resumo"; elas voltam a abrir o Painel executivo.
        cur.execute("UPDATE agenda_rotinas SET tela='painel' WHERE tela='resumo'")
        cur.execute("UPDATE agenda_itens SET tela='painel' WHERE tela='resumo'")
        from . import modelo_mes                # modelo fixo do mês (Custos fixos / variáveis)
        modelo_mes.migrar(cur)
        # 1º/12/2026 (usuário): parcelas da compra da participação societária (Marcelo Saldania) saem da DRE (linha 50)
        # e vão para a linha 69 (só caixa). Uma vez; lançamentos e modelo do mês.
        if not cur.execute("SELECT 1 FROM params WHERE chave='participacao_fora_dre_v1'").fetchone():
            for t in ("custos", "custos_modelo"):
                cur.execute(f"UPDATE {t} SET codigo=69 WHERE codigo=50 AND LOWER(descricao) LIKE '%saldania%'")
            cur.execute("INSERT INTO params (chave, valor) VALUES ('participacao_fora_dre_v1', '1') ON CONFLICT DO NOTHING")
        from . import comercial_regras          # 2/12/2026: regras comerciais de 2026 e 2027 passadas pelo usuário (uma vez)
        comercial_regras.migrar(cur)
        if cur.execute("SELECT COUNT(*) FROM contas_fin").fetchone()[0] == 0:
            for i, row in enumerate(CONTAS_FIN_PADRAO):
                cur.execute("INSERT INTO contas_fin (nome, tipo, banco, empresa, saldo_inicial, ordem) VALUES (?,?,?,?,0,?)", (*row, i))
        _indices_unicos(cur)                    # por último: depende de colunas criadas pelas migrações acima
        from . import trilha                     # trilha de alterações, só acrescenta (auditoria 19/11/2026, A1)
        trilha.criar(con)
        con.commit()
    from . import banco as banco_mod           # migração v3: extrato antigo -> extrato permanente (uma única vez)
    banco_mod.migrar_v3(con)
    banco_mod.migrar_investimentos(con)        # aplicação/resgate = transferência (espelho na conta de aplicação)
    r = banco_mod.ligar_transferencias_orfas(con)   # transferência ligada só "à conta": saldo da outra conta andar (25/11)
    for c in r["conferir"]:
        print(f"  Aviso: transferência de {c['valor']:.2f} em {c['data']} para {c['conta']}: o extrato dessa conta já cobre a "
              "data e não tem a linha. Confira na Conciliação.", flush=True)
    migrar_forma_pagamento(con)
    from . import preventiva                   # boletos da Preventiva viram contratos; vigência no Seguro/Monitoramento
    preventiva.migrar(con)
    from . import centros
    centros.sincronizar(con)
    from .fiscal_cadastros import cifrar_segredos_webhook      # segredo do webhook cifrado no banco (auditoria 19/11, B1)
    cifrar_segredos_webhook(con)


# Índices únicos contra registro em dobro (condições de corrida). Cada um só é criado se o banco não tiver duplicados;
# se tiver, NADA é apagado: o índice fica de fora e o aviso sai na janela preta para a limpeza ser combinada antes.
INDICES_UNICOS = [
    ("ux_conc_link_titulo",
     "CREATE UNIQUE INDEX IF NOT EXISTS ux_conc_link_titulo ON conc_link(origem, ref, n) WHERE origem NOT IN ('transferencia', 'ajuste')",
     "SELECT COUNT(*) FROM (SELECT 1 FROM conc_link WHERE origem NOT IN ('transferencia', 'ajuste') GROUP BY origem, ref, n HAVING COUNT(*) > 1)",
     "um mesmo lançamento está conciliado com mais de uma linha do extrato"),
    ("ux_estoque_nf_chave",
     "CREATE UNIQUE INDEX IF NOT EXISTS ux_estoque_nf_chave ON estoque_nf(chave) WHERE chave IS NOT NULL AND chave <> ''",
     "SELECT COUNT(*) FROM (SELECT 1 FROM estoque_nf WHERE chave IS NOT NULL AND chave <> '' GROUP BY chave HAVING COUNT(*) > 1)",
     "a mesma nota de compra (chave de acesso) foi lançada mais de uma vez no estoque"),
    ("ux_estoque_nf_numero",
     "CREATE UNIQUE INDEX IF NOT EXISTS ux_estoque_nf_numero ON estoque_nf(cnpj, ltrim(numero, '0')) "
     "WHERE cnpj IS NOT NULL AND cnpj <> '' AND numero IS NOT NULL AND numero <> ''",
     "SELECT COUNT(*) FROM (SELECT 1 FROM estoque_nf WHERE cnpj IS NOT NULL AND cnpj <> '' AND numero IS NOT NULL AND numero <> '' "
     "GROUP BY cnpj, ltrim(numero, '0') HAVING COUNT(*) > 1)",
     "a mesma nota de compra (CNPJ + número) foi lançada mais de uma vez no estoque"),
    ("ux_custos_modelo_mes",
     "CREATE UNIQUE INDEX IF NOT EXISTS ux_custos_modelo_mes ON custos(ano, mes, modelo_id) WHERE modelo_id IS NOT NULL",
     "SELECT COUNT(*) FROM (SELECT 1 FROM custos WHERE modelo_id IS NOT NULL GROUP BY ano, mes, modelo_id HAVING COUNT(*) > 1)",
     "uma linha do modelo de custos fixos aparece mais de uma vez no mesmo mês"),
    ("ux_estoque_itens_nome",
     "CREATE UNIQUE INDEX IF NOT EXISTS ux_estoque_itens_nome ON estoque_itens(UPPER(TRIM(nome)))",
     "SELECT COUNT(*) FROM (SELECT 1 FROM estoque_itens GROUP BY UPPER(TRIM(nome)) HAVING COUNT(*) > 1)",
     "há itens do estoque com o mesmo nome"),
    ("ux_tomadores_doc",
     "CREATE UNIQUE INDEX IF NOT EXISTS ux_tomadores_doc ON fiscal_tomadores(cpf_cnpj) WHERE cpf_cnpj IS NOT NULL AND cpf_cnpj <> ''",
     "SELECT COUNT(*) FROM (SELECT 1 FROM fiscal_tomadores WHERE cpf_cnpj IS NOT NULL AND cpf_cnpj <> '' GROUP BY cpf_cnpj HAVING COUNT(*) > 1)",
     "há clientes da nota fiscal com o mesmo CPF/CNPJ"),
]

INDICES_PENDENTES: list = []


def _indices_unicos(cur) -> None:
    INDICES_PENDENTES.clear()
    for nome, sql, dup, explica in INDICES_UNICOS:
        if cur.execute("SELECT 1 FROM sqlite_master WHERE type='index' AND name=?", (nome,)).fetchone():
            continue
        try:
            n = cur.execute(dup).fetchone()[0]
        except OperationalError:                  # coluna ainda não existe neste banco: tenta na próxima abertura
            continue
        if n:
            INDICES_PENDENTES.append({"indice": nome, "duplicados": n, "motivo": explica})
            print(f"  ATENÇÃO: proteção {nome} não criada: {n} caso(s) em que {explica}. Nada foi apagado; precisa revisar.", flush=True)
            continue
        cur.execute(sql)


def _migrar_colunas(cur) -> None:
    """Acrescenta colunas novas em bancos criados por versões anteriores (os dados existentes ficam intactos)."""
    def add(tabela, coluna, tipo):
        cols = {r[1] for r in cur.execute(f"PRAGMA table_info({tabela})")}
        if coluna not in cols:
            cur.execute(f"ALTER TABLE {tabela} ADD COLUMN {coluna} {tipo}")
    for c, t in (("vencimento", "TEXT"), ("fornecedor", "TEXT"), ("categoria", "TEXT"), ("forma", "TEXT"),
                 ("parcela", "TEXT"), ("so_pagamento", "INTEGER"), ("data_pagamento", "TEXT"),
                 ("conciliar_manual", "INTEGER")):
        add("custos", c, t)
    add("instalacao", "homologado", "TEXT")          # bonificação operacional (4/12/2026): Sim/Não + data
    add("instalacao", "data_homologacao", "TEXT")
    add("rh_ferias", "ajustes", "TEXT")             # recibo de férias (4/12/2026): valores trocados à mão, em JSON
    add("categorias", "codigo", "INTEGER")          # subcategoria -> linha da DRE (Banco › Configurações, 2/12/2026)
    add("centros_custo", "origem", "TEXT")
    add("centros_custo", "criado_em", "TEXT")
    add("lancamentos", "empresa", "TEXT")
    add("lancamentos", "conta_id", "INTEGER")
    add("lancamentos", "baixa_data", "TEXT")
    add("custos", "centro_custos", "TEXT")
    add("custos", "conta_id", "INTEGER")
    add("contas_plano", "conta_id", "INTEGER")
    for c in ("desconto", "juros", "multa", "tarifa"):
        add("contas_parcelas", c, "REAL")
    add("contas_parcelas", "conta_id", "INTEGER")
    add("contas_parcelas", "obs", "TEXT")
    # aba Forma de pagamento: entrada x parcela, cartão antecipado e nº de vezes do cliente
    add("contas_parcelas", "tipo", "TEXT")
    add("contas_parcelas", "antecipado", "INTEGER")
    add("contas_parcelas", "vezes", "INTEGER")
    # recebimento antigo (Entrada/Final migrados): aparece em Contas a receber e no projeto, mas não vira
    # "recebido sem extrato" no Extrato/Fluxo/Relatório, porque esse dinheiro já está nas linhas do banco
    add("contas_parcelas", "historico", "INTEGER")
    # material dos projetos dividido: `material` = Estoque (DRE 15) e `material_externo` = comprado fora (DRE 16)
    for t in ("instalacao", "manutencao", "continua"):
        add(t, "material_externo", "REAL")
    for t in ("instalacao", "manutencao"):
        add(t, "estoque_auto", "INTEGER")          # 1 = campo Estoque vem das requisições do módulo Estoque
        add(t, "estoque_manual", "INTEGER")        # 1 = valor do Estoque digitado à mão: as requisições não o alteram
    add("custos", "folha_ref", "TEXT")             # conta a pagar gerada pela folha (ano-mes:funcionário:verba)
    add("presenca", "horas_extra", "REAL")         # horas extras do dia (além da jornada)
    add("presenca", "atraso_min", "INTEGER")       # atraso / saída antecipada do dia, em minutos (2/12/2026)
    add("funcionarios", "diaria_obra", "REAL")     # diária usada só para o custo das obras (hora = diária ÷ jornada)
    add("estoque_entradas", "nf_id", "INTEGER")    # nota de compra (estoque_nf) a que a entrada pertence
    add("estoque_saidas", "motivo", "TEXT")        # perda de estoque: avaria, extravio, descarte…
    # 27/11/2026 (auditoria L2): quem LANÇOU no sistema (usuário conectado, posto pelo servidor). "quem" continua sendo
    # quem retirou/devolveu o material, digitado pelo almoxarifado.
    add("estoque_saidas", "lancado_por", "TEXT")
    add("estoque_devolucoes", "lancado_por", "TEXT")
    # 30/11/2026: versão do visual em que o PDF da entrega técnica foi gerado (as antigas são refeitas uma vez)
    add("entregas_tecnicas", "design", "INTEGER")
    # 2/12/2026: app de campo — link que a equipe abre no celular e andamento de cada projeto (vem do próprio app)
    add("campo_config", "link_equipe", "TEXT")
    add("campo_config", "progresso", "TEXT")
    add("campo_pessoas", "terc_id", "INTEGER")     # pessoa do cadastro de terceiros (RH › Terceiros)
    # nota recebida enviada ao estoque (18/11/2026): fila de conferência do almoxarifado e divergência do que chegou
    add("fiscal_recebidas", "estoque_status", "TEXT")       # aguardando | lancada (vazio = não enviada)
    add("fiscal_recebidas", "estoque_enviada_em", "TEXT")
    add("fiscal_recebidas", "estoque_nf_id", "INTEGER")
    add("fiscal_recebidas", "estoque_divergencia", "TEXT")  # JSON: linhas que chegaram diferente da nota + motivo
    add("estoque_nf", "recebida_id", "INTEGER")
    add("estoque_nf", "divergencia", "TEXT")
    # EPI (NR-6): número do CA, validade do CA e vida útil (troca) do item do estoque
    add("estoque_itens", "ca", "TEXT")
    add("estoque_itens", "ca_validade", "TEXT")
    add("estoque_itens", "vida_util_dias", "INTEGER")
    # Produtos (4/12/2026): tipo (MATERIAL | FERRAMENTA | USO_INTERNO), unidade e fornecedor preferido. Ferramenta e uso
    # interno saem do giro e da curva ABC. Tipo vazio = pela categoria (estoque_base.tipo_de).
    add("estoque_itens", "tipo", "TEXT")
    add("estoque_itens", "unidade", "TEXT")
    add("estoque_itens", "fornecedor_id", "INTEGER")
    # 4/12/2026: estoque de obra, uso interno e patrimônio em contas separadas. Patrimônio deprecia pela vida útil
    # (meses) a partir da data de aquisição; a retirada de uso interno leva o centro de custo e a linha da DRE.
    add("estoque_itens", "vida_util_meses", "INTEGER")
    add("estoque_itens", "aquisicao", "TEXT")
    add("estoque_saidas", "codigo_dre", "INTEGER")
    add("estoque_saidas", "centro_custos", "TEXT")
    add("estoque_saidas", "empresa", "TEXT")
    # RH (18/11/2026): dados extras do funcionário para documentos, férias e EPI
    for c, t in (("va_mensal", "REAL"), ("cpf", "TEXT"), ("nascimento", "TEXT"), ("telefone", "TEXT"), ("cnh_categoria", "TEXT"),
                 ("contato_emergencia", "TEXT")):
        add("funcionarios", c, t)
    # ficha de onboarding (25/11/2026): dados que faltavam para a ficha de admissão sair preenchida
    for c in ("rg", "endereco", "pis", "banco_pix", "escolaridade", "dependentes", "tam_camiseta", "tam_calca", "tam_botina"):
        add("funcionarios", c, "TEXT")
    add("funcionarios", "cep", "TEXT")            # 26/11/2026: CEP preenche o endereço sozinho (consulta.py)
    for t in ("instalacao", "manutencao", "preventiva", "continua", "seguros"):
        add(t, "vendedor", "TEXT")
        add(t, "cliente_id", "INTEGER")         # 26/11/2026: cliente do cadastro (fiscal_tomadores); o nome do projeto fica como está                # 26/11/2026: relatório Comercial (vendas por vendedor; legado fica vazio)
    # impostos só com NF emitida: contínua e ISS/IMS ganham o status da nota; projetos ganham a simulação de impostos
    for t in ("instalacao", "manutencao"):
        add(t, "simular_impostos", "INTEGER")      # 1 = mostrar os impostos no projeto antes de a NF sair
    for t in ("continua", "seguros"):
        if "status_nf" not in {r[1] for r in cur.execute(f"PRAGMA table_info({t})")}:
            cur.execute(f"ALTER TABLE {t} ADD COLUMN status_nf TEXT")
            cur.execute(f"UPDATE {t} SET status_nf='EMITIDA'")     # o que já existia segue tributado como antes
    # contratos com vigência (23/11/2026): Seguro/Monitoramento e boletos da Preventiva ligados ao contrato
    for c, t in (("vig_inicio", "TEXT"), ("vig_fim", "TEXT"), ("renovado_de", "INTEGER"), ("renovado_para", "INTEGER")):
        add("seguros", c, t)
    add("continua", "contrato_id", "INTEGER")
    if cur.execute("SELECT COUNT(*) FROM feriados").fetchone()[0] == 0:
        from .pessoas import FERIADOS_PADRAO
        cur.executemany("INSERT INTO feriados (data, nome) VALUES (?,?) ON CONFLICT DO NOTHING", FERIADOS_PADRAO)
    if cur.execute("SELECT COUNT(*) FROM estoque_centros").fetchone()[0] == 0:
        for nome, cod in (("Uniforme", 63), ("EPI", 62), ("Ferramentas", 23)):
            cur.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", (nome, cod, "ILUMINAR"))
    # vendas de produtos pela NF-e (sem projeto): custo dos produtos na DRE em 15 · CMV – Estoque
    r = cur.execute("SELECT id, codigo_dre FROM estoque_centros WHERE nome=?", ("Venda de mercadorias (NF-e)",)).fetchone()
    if not r:
        cur.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", ("Venda de mercadorias (NF-e)", 15, "ILUMINAR"))
    elif r[1] is None:
        cur.execute("UPDATE estoque_centros SET codigo_dre=15 WHERE id=?", (r[0],))
    cur.execute("UPDATE plano_contas SET nome='Estoque' WHERE codigo=15 AND nome='Materiais'")
    cur.execute("UPDATE plano_contas SET nome='Manutenção Preventiva' WHERE codigo=3 AND nome='Manutenção Contínua'")   # 19/11/2026
    cur.execute("UPDATE plano_contas SET nome='Material externo' WHERE codigo=16 AND nome='Estruturas de fixação'")
    # 3/12/2026 (usuário): salários com o nome Salários; repasse do kit no bloco CMV; participação no bloco fora do resultado
    for cod, velho, novo in ((25, 'Cooperados (PJ) – instalação', 'Salários – cooperados (PJ) instalação'),
                             (26, 'Mão de obra CLT – instalação', 'Salários – instalação (CLT)'),
                             (30, 'Salários e encargos – equipe comercial', 'Salários – equipe comercial'),
                             (34, 'Salários administrativo', 'Salários – administrativo')):
        cur.execute("UPDATE plano_contas SET nome=? WHERE codigo=? AND nome=?", (novo, cod, velho))
    cur.execute("UPDATE plano_contas SET grupo='CMV – equipamentos e materiais' WHERE codigo=68 AND grupo='Outras receitas e despesas operacionais'")
    cur.execute("UPDATE plano_contas SET grupo='Fora do resultado (só caixa)' WHERE codigo=69 AND grupo='Fora da DRE'")
    cur.execute("UPDATE estoque_itens SET tipo='PATRIMONIO' WHERE tipo='FERRAMENTA'")   # 4/12/2026: ferramenta = patrimônio


def migrar_forma_pagamento(con) -> int:
    """Uma única vez por banco: Entrada/Final (instalação e manutenção) e Recebido (ISS/IMS) viram parcelas JÁ RECEBIDAS
    na Forma de pagamento, com a data informada. Os campos antigos ficam vazios, para não contar duas vezes.
    Faz backup antes. Devolve quantas parcelas foram criadas."""
    if con.execute("SELECT 1 FROM params WHERE chave='schema_v4_forma_pagto'").fetchone():
        return 0
    from .util import parse_date
    hoje = dt.date.today().isoformat()

    def data_de(r, *ks):
        for k in ks:
            d = parse_date(r[k]) if k in r.keys() else None
            if d:
                return d.isoformat()
        return hoje

    alvos = []
    for tab, ini in (("instalacao", "inicio"), ("manutencao", "data")):
        for r in con.execute(f"SELECT * FROM {tab}"):
            if (r["entrada"] or 0) > 0:
                # sem data na entrada: se não há valor final, a 'data final' da planilha é a data em que foi recebido
                ks = ("data_entrada",) + (("data_final",) if not (r["final"] or 0) > 0 else ()) + (ini, "data_conclusao")
                alvos.append((tab, r["id"], "entrada", round(r["entrada"], 2), data_de(r, *ks), "Migrado do campo Entrada"))
            if (r["final"] or 0) > 0:
                alvos.append((tab, r["id"], "parcela", round(r["final"], 2), data_de(r, "data_final", "data_conclusao", "data_entrada"),
                              "Migrado do campo Final"))
    for r in con.execute("SELECT * FROM seguros"):
        if (r["recebido"] or 0) > 0:
            alvos.append(("seguros", r["id"], "parcela", round(r["recebido"], 2), data_de(r, "data_recebimento", "data"),
                          "Migrado do campo Recebido"))
    if alvos:
        con.commit()                     # o backup não roda com transação aberta na mesma conexão
        make_backup(con, "antes_forma_pagamento")
    with WRITE_LOCK:
        for tab, rid, tipo, v, d, obs in alvos:
            mx = con.execute("SELECT MAX(n) FROM (SELECT n FROM contas_parcelas WHERE origem=? AND ref=? "
                             "UNION ALL SELECT n FROM conc_link WHERE origem=? AND ref=?)", (tab, str(rid), tab, str(rid))).fetchone()[0] or 0
            con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, baixa_data, baixa_valor, tipo, obs, historico) "
                        "VALUES (?,?,?,?,?,?,?,?,?,1)", (tab, str(rid), mx + 1, d, v, d, v, tipo, obs))
        for tab in ("instalacao", "manutencao"):
            con.execute(f"UPDATE {tab} SET entrada=NULL, data_entrada=NULL, final=NULL, data_final=NULL "
                        "WHERE COALESCE(entrada,0)>0 OR COALESCE(final,0)>0")
        con.execute("UPDATE seguros SET recebido=NULL WHERE COALESCE(recebido,0)>0")
        con.execute("INSERT INTO params (chave, valor) VALUES ('schema_v4_forma_pagto','1')")
        con.commit()
    return len(alvos)


def _migrar_v2(cur) -> None:
    """Uma única vez por banco: liga o reconhecimento automático de kit/comissão/ISS, move o estoque para o
    escopo geral (soma das empresas) e passa os extratos de Inter/Santander para Iluminar/Lumeris."""
    if cur.execute("SELECT 1 FROM params WHERE chave='schema_v2'").fetchone():
        return
    for k in ("auto_kit", "auto_comissao", "auto_iss"):
        cur.execute("UPDATE params SET valor='1' WHERE chave=?", (k,))
    cur.execute("INSERT INTO params (chave, valor) VALUES ('comissao_aliquota','0.05') ON CONFLICT DO NOTHING")
    for ind in INDICADORES_GERAIS:
        rows = cur.execute("SELECT ano, mes, SUM(valor) AS v FROM dados_mensais WHERE indicador=? AND empresa<>'GERAL' "
                           "AND valor IS NOT NULL GROUP BY ano, mes", (ind,)).fetchall()
        for r in rows:
            cur.execute("INSERT INTO dados_mensais (ano, mes, indicador, empresa, valor) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING", (r[0], r[1], ind, "GERAL", r[2]))
        cur.execute("DELETE FROM dados_mensais WHERE indicador=? AND empresa<>'GERAL'", (ind,))
    cur.execute("INSERT INTO params (chave, valor) VALUES ('schema_v2','1')")


# no fim do arquivo de propósito (veja o cabeçalho): a trava de gravação, o erro e o backup são os do db.py
from .db import WRITE_LOCK, OperationalError, make_backup  # noqa: E402
