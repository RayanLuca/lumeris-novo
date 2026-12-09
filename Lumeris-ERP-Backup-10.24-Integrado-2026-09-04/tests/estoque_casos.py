"""Caracterização do bloco Estoque: uma sequência fixa de operações (pelas rotas /api/estoque/* e direto nas funções),
registrando o comportamento de HOJE, inclusive erros. Serve para provar que a divisão do estoque.py em arquivos não
mudou nada. Cada caso recebe (estoque, server, con) e chama pelo nome do módulo, então roda igual no código antigo e no
novo. Usado por test_estoque_caracterizacao.py e pela comparação em dois processos (antigo x novo).
Datas fixas (outubro/2026)."""
import base64
import datetime as dt
import io
import json

from fiscal_casos import ambiente_isolado, normalizar, restaurar  # noqa: F401  (mesmo isolamento e normalização)


def R(metodo, caminho, corpo=None, q=None):
    return lambda e, s, con: s.route(metodo, caminho, dict(q or {}), json.loads(json.dumps(corpo or {})), con)


def _id(con, tabela, campo, valor):
    r = con.execute(f"SELECT id FROM {tabela} WHERE {campo}=? ORDER BY id", (valor,)).fetchone()
    return r[0] if r else 0


def _centro(con, nome):
    return _id(con, "estoque_centros", "nome", nome)


def _preparar(e, s, con):
    from lumeris import tables
    p = tables.insert(con, "instalacao", {"id_projeto": "IE 1251-10-26", "cliente": "Salvador", "venda_valor": 10000,
                                          "data_conclusao": "2026-10-30", "empresa": "LUMERIS", "material": 999})
    m = tables.insert(con, "manutencao", {"id_projeto": "MN 315-10-26", "cliente": "Carneiro", "venda_valor": 5000, "empresa": "ILUMINAR"})
    return {"instalacao": p, "manutencao": m}


def _planilha():
    import openpyxl
    wb = openpyxl.Workbook()
    b = wb.active
    b.title = "Base_Estoque"
    b.append(["ID", "", "CÓDIGO", "ITEM", "CATEGORIA", "MÍN", "MÁX", "SALDO INICIAL", "CUSTO INICIAL"])
    b.append([1, "ok", "IE01", "Disjuntor 20A", "ELETRICA", 2, 10, 10, 10])
    b.append([2, "ok", "IE02", "Cabo 6mm", "ELETRICA", 50, 300, 100, 2])
    r = wb.create_sheet("Requisicao")
    r.append(["REQUISIÇÃO"]); r.append(["DATA", "QUEM", "PROJETO", "ITEM", "CÓD", "QTD"])
    r.append([dt.datetime(2026, 10, 1), "Marcos", "MN 315-10-26 Carneiro", "Disjuntor 20A", None, 2])
    r.append([dt.datetime(2026, 10, 2), "Rafael", "Uniforme", "Camisa G", None, 1])
    r.append([dt.datetime(2026, 10, 3), "Rafael", "Laurinda", "Disjuntor 20A", None, 1])
    a = wb.create_sheet("Abastecimento")
    a.append(["ABASTECIMENTO"]); a.append(["DATA", "FORNECEDOR", "NF", "ITEM", "CÓD", "QTD", "PREÇO"])
    a.append([dt.datetime(2026, 9, 20), "Ferrari", 1, "Disjuntor 20A", None, 10, 20])
    f = io.BytesIO()
    wb.save(f)
    return base64.b64encode(f.getvalue()).decode()


def _importar_planilha(e, s, con):
    return s.route("POST", "importar/estoque", {}, {"base64": _planilha(), "nome": "estoque.xlsx"}, con)


def _saida(destino_fn, qtd, data, item="Disjuntor 20A", **extra):
    def f(e, s, con):
        corpo = {"data": data, "item_id": _id(con, "estoque_itens", "nome", item), "qtd": qtd, "quem": "Teste", **extra}
        if destino_fn:
            corpo["destino"] = destino_fn(con)
        return s.route("POST", "estoque/saidas", {}, corpo, con)
    return f


def _tabelas(e, s, con):
    out = {}
    for t in ("estoque_itens", "estoque_entradas", "estoque_saidas", "estoque_devolucoes", "estoque_centros", "estoque_destinos"):
        out[t] = [dict(r) for r in con.execute(f"SELECT * FROM {t} ORDER BY 1")]
    out["projetos"] = [dict(r) for r in con.execute("SELECT id, id_projeto, material, estoque_auto FROM instalacao ORDER BY id")]
    out["manutencoes"] = [dict(r) for r in con.execute("SELECT id, id_projeto, material, estoque_auto FROM manutencao ORDER BY id")]
    return out


INST = lambda con: f"instalacao:{_id(con, 'instalacao', 'id_projeto', 'IE 1251-10-26')}"      # noqa: E731
MANU = lambda con: f"manutencao:{_id(con, 'manutencao', 'id_projeto', 'MN 315-10-26')}"       # noqa: E731
EPI = lambda con: f"centro:{_centro(con, 'EPI')}"                                             # noqa: E731

CASOS = [
    ("preparar", _preparar),
    ("GET painel vazio", R("GET", "estoque")),
    ("GET opcoes", R("GET", "estoque/opcoes")),
    ("POST item", R("POST", "estoque/itens", {"nome": "Cabo 10mm", "categoria": "eletrica", "minimo": 50, "maximo": 200,
                                             "saldo_inicial": 100, "custo_inicial": 2})),
    ("POST item sem nome", R("POST", "estoque/itens", {"categoria": "eletrica"})),
    ("POST item nome repetido", R("POST", "estoque/itens", {"nome": "cabo 10MM"})),
    ("importar planilha", _importar_planilha),
    ("importar planilha de novo", _importar_planilha),
    ("POST entrada", lambda e, s, con: s.route("POST", "estoque/entradas", {}, {"data": "2026-10-05", "item_id": _id(con, "estoque_itens", "nome", "Cabo 10mm"),
                                                                                "qtd": 100, "preco_unit": 4, "fornecedor": "Ferrari", "nf": "9"}, con)),
    ("POST entrada data ruim", R("POST", "estoque/entradas", {"data": "x", "item_id": 1, "qtd": 1, "preco_unit": 1})),
    ("custo_no_dia antes/depois", lambda e, s, con: [e.custo_no_dia(con, _id(con, "estoque_itens", "nome", "Cabo 10mm"), d)
                                                     for d in ("2026-10-01", "2026-10-05", "2026-10-31")]),
    ("saída p/ instalação", _saida(INST, 10, "2026-10-04", item="Cabo 10mm")),
    ("saída p/ instalação depois da compra", _saida(INST, 10, "2026-10-15", item="Cabo 10mm")),
    ("saída p/ EPI", _saida(EPI, 5, "2026-10-20", item="Cabo 10mm")),
    ("saída sem destino", _saida(None, 1, "2026-10-21", item="Cabo 10mm", destino_texto="Obra não cadastrada")),
    ("saída qtd zero", _saida(INST, 0, "2026-10-21")),
    ("saída destino inexistente", _saida(lambda con: "instalacao:999", 1, "2026-10-21")),
    ("PUT saída 1 (corrige qtd)", lambda e, s, con: s.route("PUT", f"estoque/saidas/{con.execute('SELECT MIN(id) FROM estoque_saidas WHERE origem=?', ('sistema',)).fetchone()[0]}",
                                                            {}, {"data": "2026-10-04", "item_id": _id(con, "estoque_itens", "nome", "Cabo 10mm"),
                                                                 "qtd": 20, "destino": INST(con)}, con)),
    ("GET destinos", R("GET", "estoque/destinos")),
    ("sugerir / resolver", lambda e, s, con: [e.sugerir(con, "IE 1251 Salvador"), e.resolver(con, "Uniforme"), e.resolver(con, "MN 315-10-26 Carneiro"),
                                              e.resolver(con, "xyz qualquer")]),
    ("PUT destinos (vincular)", lambda e, s, con: s.route("PUT", "estoque/destinos", {}, {"lista": [{"chave": e._norm("Obra não cadastrada"), "destino": INST(con)},
                                                                                                   {"chave": e._norm("Laurinda"), "destino": EPI(con)}]}, con)),
    ("devolução", lambda e, s, con: s.route("POST", "estoque/devolucoes", {}, {"saida_id": _id(con, "estoque_saidas", "qtd", 10), "qtd": 3,
                                                                              "data": "2026-10-22"}, con)),
    ("devolução maior que retirado", lambda e, s, con: s.route("POST", "estoque/devolucoes", {}, {"saida_id": _id(con, "estoque_saidas", "qtd", 10),
                                                                                                 "qtd": 50, "data": "2026-10-22"}, con)),
    ("GET devolucoes (405)", R("GET", "estoque/devolucoes")),
    ("excluir devolução", lambda e, s, con: s.route("DELETE", f"estoque/devolucoes/{con.execute('SELECT MAX(id) FROM estoque_devolucoes').fetchone()[0]}", {}, {}, con)),
    ("lote de saídas", lambda e, s, con: s.route("POST", "estoque/lote-saidas", {}, {"data": "2026-10-23", "quem": "Gustavo", "destino": MANU(con),
                                                                                  "itens": [{"item_id": _id(con, "estoque_itens", "nome", "Cabo 10mm"), "qtd": 4},
                                                                                            {"item_id": _id(con, "estoque_itens", "nome", "Disjuntor 20A"), "qtd": 1}]}, con)),
    ("lote de saídas destino ruim", R("POST", "estoque/lote-saidas", {"data": "2026-10-23", "destino": "instalacao:99999", "itens": [{"item_id": 1, "qtd": 1}]})),
    ("lote de entradas", lambda e, s, con: s.route("POST", "estoque/lote-entradas", {}, {"data": "2026-10-24", "fornecedor": "Ferrari", "nf": "77",
                                                                                      "itens": [{"item_id": _id(con, "estoque_itens", "nome", "Cabo 10mm"),
                                                                                                 "qtd": 2, "preco_unit": 5}]}, con)),
    ("contagem", lambda e, s, con: s.route("POST", "estoque/contagem", {}, {"data": "2026-10-25", "quem": "Marcos",
                                                                          "itens": [{"item_id": _id(con, "estoque_itens", "nome", "Cabo 10mm"), "contado": 60},
                                                                                    {"item_id": _id(con, "estoque_itens", "nome", "Disjuntor 20A"), "contado": 3}]}, con)),
    ("contagem sem diferença", lambda e, s, con: e.contagem(con, {"data": "2026-10-25", "itens": [{"item_id": _id(con, "estoque_itens", "nome", "Cabo 10mm"),
                                                                                                    "contado": 60}]})),
    ("PUT minmax", lambda e, s, con: s.route("PUT", "estoque/minmax", {}, {"lista": [{"id": _id(con, "estoque_itens", "nome", "Cabo 10mm"), "minimo": 15, "maximo": 60}]}, con)),
    ("GET reposicao", R("GET", "estoque/reposicao")),
    ("reposicao em data fixa", lambda e, s, con: e.reposicao(con, dt.date(2026, 10, 31))),
    ("saidas_internas", lambda e, s, con: e.saidas_internas(con, 2026) if e.saidas_internas.__code__.co_argcount == 2 else e.saidas_internas(con)),
    # só os meses do cenário (até nov/2026): o que o caso lança "hoje" cairia num mês novo a cada virada (1º/12/2026)
    ("requisicao_por_mes", lambda e, s, con: {k: v for k, v in (e.requisicao_por_mes(con, 2026) if e.requisicao_por_mes.__code__.co_argcount == 2
                                                                 else e.requisicao_por_mes(con)).items() if k <= (2026, 11)}),
    ("POST centro", R("POST", "estoque/centros", {"nome": "Ferramentas teste", "codigo_dre": 62, "empresa": "ILUMINAR"})),
    ("POST centro repetido", R("POST", "estoque/centros", {"nome": "EPI"})),
    ("GET centros", R("GET", "estoque/centros")),
    ("centros especiais", lambda e, s, con: [e._centro_ajuste(con), e._centro_perdas(con), sorted(e._centros_fora_consumo(con)),
                                             e._centro_perdas(con, criar=True), sorted(e._centros_fora_consumo(con))]),
    ("GET saidas", R("GET", "estoque/saidas")),
    ("GET saidas do projeto", lambda e, s, con: s.route("GET", f"estoque/projeto/instalacao/{_id(con, 'instalacao', 'id_projeto', 'IE 1251-10-26')}", {}, {}, con)),
    ("saidas_nfe", lambda e, s, con: sorted(e.saidas_nfe(con))),
    ("GET entradas", R("GET", "estoque/entradas")),
    ("GET itens", R("GET", "estoque/itens")),
    ("sincronizar_projetos", lambda e, s, con: e.sincronizar_projetos(con)),
    ("excluir entrada", lambda e, s, con: s.route("DELETE", f"estoque/entradas/{con.execute('SELECT MAX(id) FROM estoque_entradas').fetchone()[0]}", {}, {}, con)),
    ("excluir saída", lambda e, s, con: s.route("DELETE", f"estoque/saidas/{con.execute('SELECT MAX(id) FROM estoque_saidas').fetchone()[0]}", {}, {}, con)),
    ("excluir item com movimento", lambda e, s, con: s.route("DELETE", f"estoque/itens/{_id(con, 'estoque_itens', 'nome', 'Cabo 10mm')}", {}, {}, con)),
    ("excluir item sem movimento", lambda e, s, con: s.route("DELETE", f"estoque/itens/{e.salvar_item(con, {'nome': 'Item avulso'})}", {}, {}, con)),
    ("GET painel", R("GET", "estoque")),
    ("GET estoque/xyz", R("GET", "estoque/xyz")),
    ("tabelas no fim", _tabelas),
]


def _seguro(o):
    """Chaves que não são texto (ex.: tupla (ano, mês)) viram texto, para comparar em JSON."""
    if isinstance(o, dict):
        return {(k if isinstance(k, str) else repr(k)): _seguro(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_seguro(x) for x in o]
    if isinstance(o, set):
        return sorted(_seguro(x) for x in o)
    return o


def executar(e, s, con):
    saida = []
    for nome, fn in CASOS:
        try:
            saida.append((nome, ["ok", _seguro(fn(e, s, con))]))
        except Exception as ex:  # noqa: BLE001
            try:
                con.rollback()
            except Exception:  # noqa: BLE001
                pass
            saida.append((nome, ["erro", type(ex).__name__, getattr(ex, "status", None), str(ex)]))
    return saida


def rodar(conectar=None):
    """Banco de dados novo, todos os casos, resultado normalizado. Usa o pacote lumeris que estiver no sys.path."""
    from lumeris import config, db, estoque, server
    antes = ambiente_isolado()
    try:
        con = conectar() if conectar else db.connect()   # conectar: outra conexão (ex.: PostgreSQL de teste)
        db.init_db(con)
        try:
            return normalizar(executar(estoque, server, con), config.db_path().parent)
        finally:
            con.close()
    finally:
        restaurar(antes)
