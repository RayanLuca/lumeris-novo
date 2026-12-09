"""Caracterização do controle financeiro do estoque (estoque_fin): uma sequência fixa de operações sobre as notas reais
de nf_fixtures (lidas como pelo OCR) e o XML de teste, com "hoje" fixo em 11/11/2026, registrando o comportamento de
HOJE, inclusive erros. Serve para provar que a divisão do estoque_fin.py em arquivos não mudou nada. Cada caso recebe
(estoque_fin, server, con) e chama pelo nome do módulo, então roda igual no código antigo e no novo.
Usado por test_estoque_fin_caracterizacao.py e pela comparação em dois processos (antigo x novo)."""
import datetime as dt
import json
from pathlib import Path

from fiscal_casos import ambiente_isolado, normalizar, restaurar  # noqa: F401  (mesmo isolamento e normalização)
from estoque_casos import _seguro

FIX = Path(__file__).parent / "nf_fixtures"
HOJE = dt.date(2026, 11, 11)
XML = (Path(__file__).parent / "test_estoque_fin.py").read_text(encoding="utf-8").split('XML = """', 1)[1].split('"""', 1)[0]
ITENS = {"solar_pt": ("CABO SOLAR 6mm (PRETO) METROS", 5.5, 100), "solar_vm": ("CABO SOLAR 6mm (VERMELHO) METROS", 5.5, 100),
         "c6_pt": ("CABO 6mm (PRETO) METROS", 5, 50), "c1_pt": ("CABO 1mm (PRETO) METROS", 1, 10), "c25_vd": ("CABO 2,5mm (VERDE) METROS", 2, 10),
         "c25_vm": ("CABO 2,5mm (VERMELHO) METROS", 2, 10), "c4_pt": ("CABO 4mm (PRETO) METROS", 3, 10), "c16_pt": ("CABO 16mm (PRETO) METROS", 13, 10),
         "sb44": ("STRING BOX 4E/4S-32A-1040V CLAMPER", 1100, 1), "sb33": ("STRING BOX 3E/3S-32A-1040V CLAMPER", 800, 1),
         "dps_front": ("DPS Front Plugue (AC) ll 275V 45KA", 26, 5), "disj": ("DISJUNTOR BI C32 - SCHNEIDER", 40, 5)}
_estado = {}


def fx(nome):
    return json.loads((FIX / f"{nome}.json").read_text(encoding="utf-8"))


def _item(con, k):
    return con.execute("SELECT id FROM estoque_itens WHERE nome=?", (ITENS[k][0],)).fetchone()[0]


def _preparar(f, s, con):
    from lumeris import estoque
    con.execute("DELETE FROM estoque_centros WHERE nome IN (?,?)", (estoque.AJUSTE, estoque.PERDAS))
    con.commit()
    return {k: estoque.salvar_item(con, {"nome": n, "categoria": "ELETRICA", "saldo_inicial": sd, "custo_inicial": c}) for k, (n, c, sd) in ITENS.items()}


def _ler(nome, **extra):
    def g(f, s, con):
        _estado[nome] = f.ler_nota(con, {"paginas": fx(nome), "arquivo": f"{nome}.pdf", **extra}, HOJE)
        return _estado[nome]
    return g


def _linhas(nota, **forcar):
    out = []
    for ln in nota["itens"]:
        acao = forcar.get(str(ln["n"]), ln["acao"] if ln["acao"] != "indefinido" else "fora")
        out.append({"codigo": ln["codigo"], "descricao": ln["descricao"], "qtd_nf": ln["qtd"], "qtd": ln["qtd"], "custo_total": ln["custo_total"],
                    "acao": acao, "item_id": ln.get("item_id"), "novo": {"nome": ln["descricao"][:60], "categoria": "ELETRICA"}})
    return out


def _lancar(f, con, nota, linhas=None, **extra):
    campos = ("fornecedor", "cnpj", "numero", "serie", "chave", "emissao", "total_nota", "total_produtos", "empresa", "origem", "arquivo")
    return f.registrar_nf(con, {**{k: nota.get(k) for k in campos}, "data": HOJE.isoformat(),
                                "linhas": _linhas(nota) if linhas is None else linhas, **extra}, HOJE)


def _ferrari(f, s, con):
    n = _estado["ferrari"]
    ls = _linhas(n)
    ls[0].update(acao="item", item_id=_item(con, "disj"), qtd=12)
    ls[1].update(acao="novo", novo={"nome": "Adaptador de saída PVC 1", "categoria": "ELETRICA"})
    _estado["ferrari_linhas"] = ls
    return _lancar(f, con, {**n, "fornecedor": "Ferrari"}, ls)


def _pend(f, s, con):
    _estado["pend"] = f.pendencias(con, HOJE)
    return _estado["pend"]


def _resolver(i, **d):
    def g(f, s, con):
        lista = _estado["pend"]["lista"]
        return f.resolver(con, {**d, "chave": lista[i]["chave"]} if i is not None else d)
    return g


def _custo(con, desc):
    return con.execute("SELECT id FROM custos WHERE descricao=?", (desc,)).fetchone()[0]


def _tabelas(f, s, con):
    out = {}
    for t in ("estoque_nf", "estoque_entradas", "estoque_saidas", "estoque_liberacoes", "estoque_dispensas", "estoque_nf_mapa", "estoque_itens",
              "custos", "estoque_centros"):
        out[t] = [dict(r) for r in con.execute(f"SELECT * FROM {t} ORDER BY 1")]
    out["params"] = [dict(r) for r in con.execute("SELECT * FROM params WHERE chave LIKE 'estoque%' ORDER BY chave")]
    return out


def _inserir_custo(desc, valor, status, venc, forn):
    def g(f, s, con):
        from lumeris import tables
        return tables.insert(con, "custos", {"ano": 2026, "mes": 11, "codigo": 15, "descricao": desc, "empresa": "ILUMINAR", "valor": valor,
                                             "status": status, "vencimento": venc, "fornecedor": forn})
    return g


def _entrada(data, forn, nf, item, qtd, preco):
    def g(f, s, con):
        from lumeris import estoque
        return estoque.salvar_entrada(con, {"data": data, "fornecedor": forn, "nf": nf, "item_id": _item(con, item), "qtd": qtd, "preco_unit": preco})
    return g


CASOS = [
    ("preparar", _preparar),
    ("config (inicial)", lambda f, s, con: f.config(con, HOJE)),
    ("salvar_config desde", lambda f, s, con: f.salvar_config(con, {"desde": "2026-11-01"})),
    ("salvar_config teto negativo", lambda f, s, con: f.salvar_config(con, {"teto": -1})),
    ("ler reicon", _ler("reicon")),
    ("ler condex", _ler("condex")),
    ("ler clamper", _ler("clamper")),
    ("ler ferrari", _ler("ferrari")),
    ("ler xml", lambda f, s, con: f.ler_nota(con, {"xml": XML, "arquivo": "n.xml"}, HOJE)),
    ("ler vazio", lambda f, s, con: f.ler_nota(con, {}, HOJE)),
    ("lançar ferrari (aprende)", _ferrari),
    ("ler ferrari de novo (aprendido)", _ler("ferrari")),
    ("lançar ferrari de novo (repetida)", lambda f, s, con: _lancar(f, con, {**_estado["ferrari"], "fornecedor": "Ferrari"}, _estado["ferrari_linhas"])),
    ("lançar clamper criando conta", lambda f, s, con: _lancar(f, con, _estado["clamper"], _linhas(_estado["clamper"], **{"3": "fora"}),
                                                               conta={"modo": "criar", "parcelas": [{"vencimento": "2026-11-30", "valor": 1801.72},
                                                                                                    {"vencimento": "2026-12-30", "valor": 1801.72}]})),
    ("custo da reicon", _inserir_custo("Cabos solar NF 9470", 11500.0, "AGENDADO", "2026-11-20", "Reicon Condutores")),
    ("custo sem nota", _inserir_custo("Blocos obra", 300.0, "OK", "2026-11-05", "Blocos Santos")),
    ("ler reicon (sugere a conta)", _ler("reicon")),
    ("validação: linha indefinida", lambda f, s, con: _lancar(f, con, _estado["reicon"], [{**_linhas(_estado["reicon"])[0], "acao": "indefinido"}])),
    ("validação: qtd zero", lambda f, s, con: _lancar(f, con, _estado["reicon"], [{**_linhas(_estado["reicon"])[0], "qtd": 0}])),
    ("validação: item inexistente", lambda f, s, con: _lancar(f, con, _estado["reicon"], [{**_linhas(_estado["reicon"])[0], "item_id": 99999}])),
    ("validação: sem linhas", lambda f, s, con: _lancar(f, con, _estado["reicon"], [])),
    ("validação: conta inexistente", lambda f, s, con: _lancar(f, con, _estado["reicon"], conta={"modo": "vincular", "custo_ids": [99999]})),
    ("lançar reicon vinculando", lambda f, s, con: _lancar(f, con, _estado["reicon"], conta={"modo": "vincular", "custo_ids": [_custo(con, "Cabos solar NF 9470")]})),
    ("pendências (valor e custo sem nota)", _pend),
    ("resolver: aceitar valor", _resolver(0, acao="aceitar_valor")),
    ("resolver: dispensar custo", lambda f, s, con: f.resolver(con, {"acao": "dispensar_custo", "custo_id": _custo(con, "Blocos obra")})),
    ("resolver: ação ruim", lambda f, s, con: f.resolver(con, {"acao": "xyz"})),
    ("entrada antiga 1", _entrada("2026-11-03", "Condex", "777", "c6_pt", 100, 5)),
    ("entrada antiga 2", _entrada("2026-11-03", "Condex", "777", "c4_pt", 100, 3)),
    ("entrada antes do início", _entrada("2026-10-20", "Condex", "700", "c4_pt", 10, 3)),
    ("retorno de obra", _entrada("2026-11-04", "Retorno obra", None, "c4_pt", 5, 3)),
    ("pendências (sem conta)", _pend),
    ("resolver: criar conta", _resolver(0, acao="criar", vencimento="2026-12-01")),
    ("config desde outubro", lambda f, s, con: f.salvar_config(con, {"desde": "2026-10-01"})),
    ("pendências (desde outubro)", _pend),
    ("resolver: sem conta", _resolver(0, acao="sem_conta", obs="pago no cartão")),
    ("pendências (zerou)", _pend),
    ("teto 10 mil", lambda f, s, con: f.salvar_config(con, {"teto": 10000})),
    ("teto com compra extra", lambda f, s, con: f.teto(con, "2026-11", extra=11580, hoje=HOJE)),
    ("lançar condex xml acima do teto", lambda f, s, con: _lancar(f, con, f.ler_nota(con, {"xml": XML}, HOJE))),
    ("lançar condex xml com liberação", lambda f, s, con: _lancar(f, con, f.ler_nota(con, {"xml": XML}, HOJE),
                                                                  liberacao={"motivo": "Obra da usina antecipada", "por": "Ana"})),
    ("liberações", lambda f, s, con: f.liberacoes(con)),
    ("decidir liberação", lambda f, s, con: f.decidir_liberacao(con, con.execute("SELECT MAX(id) FROM estoque_liberacoes").fetchone()[0],
                                                                {"status": "liberada", "por": "Master"})),
    ("decidir status ruim", lambda f, s, con: f.decidir_liberacao(con, 1, {"status": "x"})),
    ("decidir inexistente", lambda f, s, con: f.decidir_liberacao(con, 999, {"status": "liberada"})),
    ("teto novembro", lambda f, s, con: f.teto(con, "2026-11", hoje=HOJE)),
    ("lote de entradas acima do teto", lambda f, s, con: __import__("lumeris.estoque", fromlist=["x"]).lote_entradas(
        con, {"data": HOJE.isoformat(), "fornecedor": "Ferrari", "nf": "1", "itens": [{"item_id": _item(con, "disj"), "qtd": 30, "preco_unit": 40}]})),
    ("lote de entradas com liberação", lambda f, s, con: __import__("lumeris.estoque", fromlist=["x"]).lote_entradas(
        con, {"data": HOJE.isoformat(), "fornecedor": "Ferrari", "nf": "1", "liberacao": {"motivo": "urgente"},
              "itens": [{"item_id": _item(con, "disj"), "qtd": 30, "preco_unit": 40}]})),
    ("pedir liberação prévia", lambda f, s, con: f.pedir_liberacao(con, {"valor": 500, "motivo": "lista de reposição", "mes": "2026-12"}, HOJE)),
    ("pedir sem motivo", lambda f, s, con: f.pedir_liberacao(con, {"valor": 100, "motivo": ""})),
    ("pedir sem valor", lambda f, s, con: f.pedir_liberacao(con, {"motivo": "x"})),
    ("liberar a prévia", lambda f, s, con: f.decidir_liberacao(con, con.execute("SELECT MAX(id) FROM estoque_liberacoes").fetchone()[0], {"status": "liberada"})),
    ("teto dezembro", lambda f, s, con: f.teto(con, "2026-12", hoje=HOJE)),
    ("perda com motivo", lambda f, s, con: f.registrar_perda(con, {"item_id": _item(con, "disj"), "qtd": 2, "motivo": "Avaria / dano", "data": "2026-11-05",
                                                                   "quem": "Gustavo"})),
    ("perda motivo ruim", lambda f, s, con: f.registrar_perda(con, {"item_id": _item(con, "disj"), "qtd": 1, "motivo": "qualquer"})),
    ("painel novembro", lambda f, s, con: f.painel(con, "2026-11", HOJE)),
    ("painel outubro", lambda f, s, con: f.painel(con, "2026-10", HOJE)),
    ("pendências (fim)", _pend),
    ("rota GET controle", lambda f, s, con: s.route("GET", "estoque/controle", {"mes": "2026-11"}, {}, con)),
    ("rota GET teto", lambda f, s, con: s.route("GET", "estoque/teto", {"mes": "2026-11", "valor": "100"}, {}, con)),
    ("rota GET liberacoes", lambda f, s, con: s.route("GET", "estoque/liberacoes", {"mes": "2026-11"}, {}, con)),
    ("rota POST nf/ler", lambda f, s, con: s.route("POST", "estoque/nf/ler", {}, {"paginas": fx("andra"), "arquivo": "andra.pdf"}, con)),
    ("rota PUT controle/config", lambda f, s, con: s.route("PUT", "estoque/controle/config", {}, {"teto": 50000}, con)),
    ("tabelas no fim", _tabelas),
]


def executar(f, s, con):
    _estado.clear()
    saida = []
    for nome, fn in CASOS:
        try:
            saida.append((nome, ["ok", _seguro(fn(f, s, con))]))
        except Exception as ex:  # noqa: BLE001
            try:
                con.rollback()
            except Exception:  # noqa: BLE001
                pass
            saida.append((nome, ["erro", type(ex).__name__, getattr(ex, "status", None), str(ex)]))
    return saida


def rodar(conectar=None):
    """Banco de dados novo, todos os casos, resultado normalizado. Usa o pacote lumeris que estiver no sys.path."""
    from lumeris import config, db, estoque_fin, server
    antes = ambiente_isolado()
    try:
        con = conectar() if conectar else db.connect()   # conectar: outra conexão (ex.: PostgreSQL de teste)
        db.init_db(con)
        try:
            return normalizar(executar(estoque_fin, server, con), config.db_path().parent)
        finally:
            con.close()
    finally:
        restaurar(antes)
