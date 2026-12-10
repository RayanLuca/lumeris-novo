"""Caracterização do bloco Contas a pagar e a receber: uma sequência fixa de operações (pelas rotas /api/contas/*,
/api/forma-pagamento/* e /api/banco/ajustar, e direto nas funções), registrando o comportamento de HOJE, inclusive
erros. Serve para provar que a divisão do contas.py em arquivos não mudou nada. Cada caso recebe (contas, server, con)
e chama pelo nome do módulo, então roda igual no código antigo e no novo. Usado por test_contas_caracterizacao.py e
pela comparação em dois processos (antigo x novo). Datas fixas (out–dez/2026) e "hoje" fixo onde a função aceita."""
import datetime as dt
import json

from fiscal_casos import ambiente_isolado, normalizar, restaurar  # noqa: F401  (mesmo isolamento e normalização)
from estoque_casos import _seguro

HOJE = dt.date(2026, 10, 28)


def R(metodo, caminho, corpo=None, q=None):
    return lambda c, s, con: s.route(metodo, caminho, dict(q or {}), json.loads(json.dumps(corpo or {})), con)


def _custo(con, desc):
    r = con.execute("SELECT id FROM custos WHERE descricao=? ORDER BY id", (desc,)).fetchone()
    return r[0] if r else 0


def _lanc(con, nome):
    r = con.execute("SELECT id FROM lancamentos WHERE fornecedor_cliente=? ORDER BY id", (nome,)).fetchone()
    return r[0] if r else 0


def _preparar(c, s, con):
    from lumeris import tables
    a = tables.insert(con, "instalacao", {"id_projeto": "IE 5-09-26", "cliente": "Laercio", "inicio": "2026-09-01", "venda_valor": 20000,
                                          "empresa": "ILUMINAR"})
    b = tables.insert(con, "manutencao", {"id_projeto": "MN 7-09-26", "cliente": "Carla", "inicio": "2026-09-10", "venda_valor": 3000,
                                          "entrada": 1000, "empresa": "LUMERIS"})
    return {"instalacao": a, "manutencao": b}


def _itens(c, s, con):
    return c.itens(con, HOJE)


def _tit(c, con, origem, ref, n):
    return next((t for t in c.itens(con, HOJE)["itens"] if t["origem"] == origem and str(t["ref"]) == str(ref) and int(t["n"] or 0) == n), None)


def _editar_parcela(valor_atual_certo=True, **extra):
    def f(c, s, con):
        t = _tit(c, con, "instalacao", 1, 2)
        corpo = {"origem": "instalacao", "ref": 1, "n": 2, "valor_atual": (t["valor"] if t else 0) if valor_atual_certo else 1.0,
                 "data_prevista": "2026-12-10", "forma": "PIX", **extra}
        return s.route("POST", "contas/editar-parcela", {}, corpo, con)
    return f


def _ajustar(desc, **extra):
    def f(c, s, con):
        ref = _custo(con, desc)
        t = _tit(c, con, "custo", ref, 0)
        return s.route("POST", "banco/ajustar", {}, {"origem": "custo", "ref": ref, "n": 0, "valor_atual": t["valor"] if t else None, **extra}, con)
    return f


def _tabelas(c, s, con):
    out = {}
    for t in ("custos", "lancamentos", "contas_plano", "contas_parcelas", "contas_ajustes", "continua"):
        out[t] = [dict(r) for r in con.execute(f"SELECT * FROM {t} ORDER BY 1")]
    out["projetos"] = [dict(r) for r in con.execute("SELECT id, venda_valor, observacao FROM instalacao ORDER BY id")]
    return out


CASOS = [
    ("preparar", _preparar),
    ("GET contas (início)", R("GET", "contas")),
    ("nova a pagar 3x total", R("POST", "contas/nova", {"tipo": "Pagar", "fornecedor_cliente": "Forn Kit", "valor": 9000, "valor_e_total": True,
                                                         "vencimento": "2026-11-10", "parcelas": 3, "empresa": "ILUMINAR", "categoria": "KIT Fotovoltaico"})),
    ("nova a pagar já paga", R("POST", "contas/nova", {"tipo": "Pagar", "fornecedor_cliente": "Imobiliária", "descricao": "Aluguel out", "valor": 1500,
                                                        "vencimento": "2026-10-05", "empresa": "LUMERIS", "categoria": "Aluguel", "pago": True})),
    ("nova a receber 2x", R("POST", "contas/nova", {"tipo": "Receber", "fornecedor_cliente": "Cliente Avulso", "valor": 800, "vencimento": "2026-11-15",
                                                     "parcelas": 2, "empresa": "ILUMINAR", "observacao": "Serviço extra"})),
    ("nova tipo ruim", R("POST", "contas/nova", {"tipo": "Outro"})),
    ("nova sem valor", R("POST", "contas/nova", {"tipo": "Pagar", "fornecedor_cliente": "X", "vencimento": "2026-11-01"})),
    ("nova 121 parcelas", R("POST", "contas/nova", {"tipo": "Pagar", "fornecedor_cliente": "X", "valor": 1, "vencimento": "2026-11-01", "parcelas": 121})),
    ("programar parcelas do projeto", R("PUT", "contas", {"origem": "instalacao", "ref": 1, "forma": "Boleto", "parcelas": 2, "banco": "Inter Iluminar",
                                                          "parcelas_lista": [{"data_prevista": "2026-11-05", "valor": 10000},
                                                                             {"data_prevista": "2026-12-05", "valor": 10000, "tipo": "parcela"}]})),
    ("programar parcelas 0", R("PUT", "contas", {"origem": "instalacao", "ref": 1, "parcelas": 0})),
    ("programar parcela sem valor", R("PUT", "contas", {"origem": "instalacao", "ref": 1, "parcelas_lista": [{"data_prevista": "2026-11-05"}]})),
    ("plano da manutenção (data prevista)", R("PUT", "contas", {"origem": "manutencao", "ref": 1, "data_prevista": "2026-11-20", "justificativa": "Cliente pediu"})),
    ("itens com hoje fixo", _itens),
    ("baixar parcela 1", R("POST", "contas/baixar", {"origem": "instalacao", "ref": 1, "n": 1, "data": "2026-11-05", "valor": 10000})),
    ("baixar com valor a menor", R("POST", "contas/baixar", {"origem": "manutencao", "ref": 1, "n": 0, "data": "2026-10-20", "valor": 500})),
    ("baixar sem valor (saldo)", R("POST", "contas/baixar", {"origem": "manutencao", "ref": 1, "n": 0, "data": "2026-10-21"})),
    ("baixar custo", lambda c, s, con: s.route("POST", "contas/baixar", {}, {"origem": "custo", "ref": _custo(con, "Forn Kit"), "data": "2026-11-10"}, con)),
    ("baixar lançamento", lambda c, s, con: s.route("POST", "contas/baixar", {}, {"origem": "lancamento", "ref": _lanc(con, "Cliente Avulso"),
                                                                                 "data": "2026-11-15"}, con)),
    ("baixar origem ruim", R("POST", "contas/baixar", {"origem": "xyz", "ref": 1, "data": "2026-11-01"})),
    ("baixar data ruim", R("POST", "contas/baixar", {"origem": "custo", "ref": 1, "data": "31/31/2026"})),
    ("desfazer baixa parcela 1", R("POST", "contas/baixar", {"origem": "instalacao", "ref": 1, "n": 1, "data": ""})),
    ("baixa em lote", lambda c, s, con: s.route("POST", "contas/baixar-lote", {}, {"data": "2026-11-12", "itens": [
        {"origem": "instalacao", "ref": 1, "n": 1, "valor": 10000},
        {"origem": "custo", "ref": con.execute("SELECT id FROM custos WHERE descricao='Forn Kit' ORDER BY id DESC").fetchone()[0], "n": 0}]}, con)),
    ("editar parcela 2 com desconto", _editar_parcela(desconto=500, juros=0, observacao="Pagou adiantado")),
    ("editar parcela 2 valor da tela antigo", _editar_parcela(valor_atual_certo=False, desconto=100)),
    ("editar parcela 2 desconto >= valor", _editar_parcela(desconto=999999)),
    ("editar parcela 2 desconto negativo", _editar_parcela(desconto=-1)),
    ("editar parcela de custo", R("POST", "contas/editar-parcela", {"origem": "custo", "ref": 1, "n": 0})),
    ("ajustar título valor final menor", _ajustar("Aluguel out", valor_final=1400)),
    ("ajustar título juros", lambda c, s, con: (lambda ref: s.route("POST", "banco/ajustar", {}, {"origem": "custo", "ref": ref, "n": 0, "juros": 30,
                                                                                                   "multa": 5, "valor_atual": _tit(c, con, "custo", ref, 0)["valor"]}, con))(
        con.execute("SELECT id FROM custos WHERE descricao='Forn Kit' ORDER BY id").fetchone()[0])),
    ("ajustar título valor da tela antigo", lambda c, s, con: s.route("POST", "banco/ajustar", {}, {"origem": "custo", "ref": _custo(con, "Aluguel out"),
                                                                                                    "n": 0, "valor_atual": 1.0, "valor_final": 1000}, con)),
    ("ajustar origem ruim", R("POST", "banco/ajustar", {"origem": "xyz", "ref": 1})),
    ("contrato contínuo 12x", R("POST", "contas/contrato-continuo", {"cliente": "Cli Contínua", "id_contrato": "MN 9", "valor": 500, "parcelas": 12,
                                                                     "primeiro_vencimento": "2026-11-30", "empresa": "ILUMINAR"})),
    ("contrato contínuo sem cliente", R("POST", "contas/contrato-continuo", {"valor": 500, "primeiro_vencimento": "2026-11-30"})),
    ("baixar contínua", R("POST", "contas/baixar", {"origem": "continua", "ref": 1, "n": 0, "data": "2026-11-30"})),
    ("editar conta a pagar", lambda c, s, con: s.route("POST", "contas/editar", {}, {"origem": "custo", "ref": con.execute("SELECT id FROM custos WHERE descricao='Forn Kit' ORDER BY id DESC").fetchone()[0],
                                                                                   "valor": 3100, "descricao": "Kit (3/3)", "vencimento": "2027-01-12"}, con)),
    ("editar conta a receber", lambda c, s, con: s.route("POST", "contas/editar", {}, {"origem": "lancamento", "ref": _lanc(con, "Cliente Avulso"),
                                                                                     "valor": 450, "fornecedor_cliente": "Cliente Avulso SA"}, con)),
    ("editar projeto (não pode)", R("POST", "contas/editar", {"origem": "instalacao", "ref": 1})),
    ("excluir conta a pagar", lambda c, s, con: s.route("POST", "contas/excluir", {}, {"itens": [{"origem": "custo", "ref": _custo(con, "Kit (3/3)")}]}, con)),
    ("excluir projeto (não pode)", R("POST", "contas/excluir", {"origem": "instalacao", "ref": 1})),
    ("GET forma-pagamento instalação", R("GET", "forma-pagamento/instalacao/1")),
    ("GET forma-pagamento manutenção", R("GET", "forma-pagamento/manutencao/1")),
    ("GET forma-pagamento contínua", R("GET", "forma-pagamento/continua/2")),
    ("PUT forma-pagamento manutenção", R("PUT", "forma-pagamento/manutencao/1", {"forma": "PIX", "parcelas": [
        {"n": 0, "tipo": "entrada", "data_prevista": "2026-09-10", "valor": 1000, "recebido": True, "baixa_data": "2026-09-10"},
        {"tipo": "parcela", "data_prevista": "2026-11-20", "valor": 1000}, {"tipo": "parcela", "data_prevista": "2026-12-20", "valor": 1000}]})),
    ("PUT forma-pagamento manutenção válida", R("PUT", "forma-pagamento/manutencao/1", {"forma": "PIX", "parcelas": [
        {"tipo": "parcela", "data_prevista": "2026-11-20", "valor": 1000, "forma": "Boleto"}]})),
    ("PUT forma-pagamento contínua",R("PUT", "forma-pagamento/continua/2", {"forma": "Boleto", "conta_id": 2})),
    ("PUT forma-pagamento origem ruim", R("PUT", "forma-pagamento/xyz/1", {})),
    ("titulos_conciliados", lambda c, s, con: c.titulos_conciliados(con, hoje=HOJE)),
    ("aplicar_conciliacao", lambda c, s, con: c.aplicar_conciliacao(con, hoje=HOJE)),
    ("resumo_receber", lambda c, s, con: c.resumo_receber(c.itens(con, HOJE)["itens"], "TOTAL", HOJE)),
    ("resumo_receber ILUMINAR", lambda c, s, con: c.resumo_receber(c.itens(con, HOJE)["itens"], "ILUMINAR", HOJE, 10, 40)),
    ("resumo_projetos", lambda c, s, con: [c.resumo_projetos(con, "instalacao"), c.resumo_projetos(con, "manutencao")]),
    ("custo_vencimento", lambda c, s, con: [c.custo_vencimento({"vencimento": "2026-11-10"}), c.custo_vencimento({"ano": 2026, "mes": 2, "dia": 31}),
                                            c.custo_vencimento({"ano": 2026, "mes": 3, "dia": ""})]),
    ("itens no fim", _itens),
    ("GET contas (fim)", R("GET", "contas")),
    ("tabelas no fim", _tabelas),
]


def executar(c, s, con):
    saida = []
    for nome, fn in CASOS:
        try:
            saida.append((nome, ["ok", _seguro(fn(c, s, con))]))
        except Exception as ex:  # noqa: BLE001
            try:
                con.rollback()
            except Exception:  # noqa: BLE001
                pass
            saida.append((nome, ["erro", type(ex).__name__, getattr(ex, "status", None), str(ex)]))
    return saida


def rodar(conectar=None):
    """Banco de dados novo, todos os casos, resultado normalizado. Usa o pacote lumeris que estiver no sys.path."""
    from lumeris import config, contas, db, modelo_mes, server
    antes = ambiente_isolado()
    # a abertura automática do mês (modelo do mês) usa a data real; aqui vale o mesmo "hoje" fixo dos casos, senão a
    # partir de dez/2026 o mês atual abre sozinho no banco de teste e a lista de títulos muda conforme o calendário
    abrir = modelo_mes.garantir_mes_atual
    modelo_mes.garantir_mes_atual = lambda con, hoje=None: abrir(con, hoje=HOJE)
    try:
        con = conectar() if conectar else db.connect()   # conectar: outra conexão (ex.: PostgreSQL de teste)
        db.init_db(con)
        try:
            return normalizar(executar(contas, server, con), config.db_path().parent)
        finally:
            con.close()
    finally:
        modelo_mes.garantir_mes_atual = abrir
        restaurar(antes)
