"""Caracterização do bloco Pessoas (funcionários, feriados, presença, escala, folha, rateio e contas da folha): uma
sequência fixa de operações em novembro/2026 (pelas rotas /api/pessoas/* e direto nas funções), registrando o
comportamento de HOJE, inclusive erros. Serve para provar que a divisão do pessoas.py em arquivos não mudou nenhum
número da folha. Cada caso recebe (pessoas, server, con) e chama pelo nome do módulo, então roda igual no código antigo
e no novo. Usado por test_pessoas_caracterizacao.py e pela comparação em dois processos (antigo x novo)."""
import json

from fiscal_casos import ambiente_isolado, normalizar, restaurar  # noqa: F401  (mesmo isolamento e normalização)
from estoque_casos import _seguro

_e = {}


def R(metodo, caminho, corpo=None, q=None):
    return lambda p, s, con: s.route(metodo, caminho, dict(q or {}), json.loads(json.dumps(corpo or {})), con)


def _preparar(p, s, con):
    from lumeris import db, tables
    db.set_params(con, {"folha_inss_iluminar_pct": "20"})
    _e["pid"] = tables.insert(con, "instalacao", {"id_projeto": "IE 9-11-26", "cliente": "Obra", "venda_valor": 50000, "equipe": "Própria",
                                                   "modulos": 10, "empresa": "ILUMINAR"})
    _e["pid2"] = tables.insert(con, "instalacao", {"id_projeto": "IE 2-11-26", "cliente": "Obra B", "venda_valor": 10000, "empresa": "LUMERIS"})
    return dict(_e)


def _func(chave, d):
    def g(p, s, con):
        _e[chave] = s.route("POST", "pessoas/funcionarios", {}, d, con)["id"]
        return _e[chave]
    return g


def _marcar(chave, dias, locais, sit="P", mes=11, **extra):
    def g(p, s, con):
        loc = [l.format(**_e) for l in locais]
        m = [{"func_id": _e[chave], "data": f"2026-{mes:02d}-{d:02d}", "situacao": sit, "locais": loc, **extra} for d in dias]
        return s.route("PUT", "pessoas/presenca", {"ano": "2026", "mes": str(mes)}, {"marcacoes": m}, con)
    return g


def _no_dia(dia, caso, p, s, con):
    """Roda o caso como se hoje fosse `dia`. A confirmação de presença só vale até hoje: sem fixar a data, o mesmo caso
    dava 6 linhas no rateio em 16/11 (referência) e 7 depois de 17/11 (auditoria 18/11/2026, B6: era o relógio, não bug)."""
    import datetime as dt
    from lumeris import pessoas_presenca as pp
    fixo = dt.date.fromisoformat(dia)

    class _Data(dt.date):
        @classmethod
        def today(cls):
            return fixo

    class _Dt:
        date, datetime, timedelta = _Data, dt.datetime, dt.timedelta

    antes, pp.dt = pp.dt, _Dt
    try:
        return caso(p, s, con)
    finally:
        pp.dt = antes


def _folha(p, s, con):
    return p.folha(con, 2026, 11)


def _tabelas(p, s, con):
    out = {}
    for t in ("funcionarios", "feriados", "presenca", "presenca_locais", "escala", "folha_ajustes", "custos"):
        out[t] = [dict(r) for r in con.execute(f"SELECT * FROM {t} ORDER BY 1, 2")]
    from lumeris import tables
    out["projetos"] = [{k: r.get(k) for k in ("id", "mao_obra", "instalacao_calc")} for r in tables.list_rows(con, "instalacao")]
    return out


CASOS = [
    ("preparar", _preparar),
    ("feriados 2026", lambda p, s, con: p.feriados(con, 2026)),
    ("salvar feriado", R("POST", "pessoas/feriados", {"data": "2026-11-21", "nome": "Feriado local teste"}, {"ano": "2026"})),
    ("salvar feriado sem data", R("POST", "pessoas/feriados", {"nome": "x"})),
    ("excluir feriado", R("DELETE", "pessoas/feriados/2026-11-21", q={"ano": "2026"})),
    ("funcionário CLT obra", _func("clt", {"nome": "Marcos", "tipo": "CLT", "area": "OBRA", "empresa": "ILUMINAR", "salario": 3000,
                                            "vt_dia": 10, "adiantamento_pct": 40})),
    ("funcionário cooperado por dia", _func("coop", {"nome": "Renan", "tipo": "COOPERADO", "area": "OBRA", "empresa": "ILUMINAR", "salario": 150,
                                                      "remuneracao_base": "dia", "flash_valor": 20, "flash_base": "dia", "taxa_coop_pct": 10})),
    ("funcionário CLT escritório", _func("adm", {"nome": "Renato", "tipo": "CLT", "area": "ADM", "empresa": "ILUMINAR", "salario": 4000})),
    ("eletricista por dia", _func("el", {"nome": "Eletricista", "tipo": "COOPERADO", "area": "OBRA", "salario": 204, "remuneracao_base": "dia"})),
    ("mensalista com diária de obra", _func("men", {"nome": "Renam", "tipo": "COOPERADO", "area": "OBRA", "salario": 2625, "diaria_obra": 160})),
    ("funcionário sem nome", R("POST", "pessoas/funcionarios", {"tipo": "CLT"})),
    ("funcionário tipo ruim", R("POST", "pessoas/funcionarios", {"nome": "X", "tipo": "PJ"})),
    ("editar funcionário", lambda p, s, con: s.route("PUT", f"pessoas/funcionarios/{_e['adm']}", {}, {"nome": "Renato", "tipo": "CLT", "area": "ADM",
                                                                                                    "empresa": "ILUMINAR", "salario": 4000, "obs": "editado"}, con)),
    ("funcionário temporário", _func("tmp", {"nome": "Temporário", "tipo": "CLT", "area": "OBRA", "salario": 2000})),
    ("excluir funcionário sem presença", lambda p, s, con: s.route("DELETE", f"pessoas/funcionarios/{_e['tmp']}", {}, {}, con)),
    ("locais possíveis", lambda p, s, con: p.destinos(con)),
    ("regras da folha", lambda p, s, con: p.regras(__import__("lumeris.db", fromlist=["x"]).get_params(con))),
    ("Marcos 10 dias na obra", _marcar("clt", (3, 4, 5, 6, 9, 10, 11, 12, 13, 16), ["instalacao:{pid}"])),
    ("Marcos 10 dias no escritório", _marcar("clt", (17, 18, 19, 23, 24, 25, 26, 27, 30, 3), ["escritorio"])),
    ("Marcos dia 3 meio a meio", _marcar("clt", (3,), ["instalacao:{pid}", "escritorio"])),
    ("Marcos falta dia 24", _marcar("clt", (24,), [], sit="F")),
    ("Renan 3 dias", _marcar("coop", (3, 4, 5), ["instalacao:{pid}"])),
    ("Renato 2 dias", _marcar("adm", (3, 4), ["escritorio"])),
    ("situação ruim", _marcar("adm", (5,), ["escritorio"], sit="Z")),
    ("local ruim", _marcar("adm", (5,), ["xyz:1"])),
    ("horas extras demais", _marcar("adm", (5,), ["escritorio"], horas_extra=20)),
    ("alocar eletricista", lambda p, s, con: s.route("POST", "pessoas/alocar", {}, {"funcionarios": [_e["el"]], "locais": [f"instalacao:{_e['pid2']}"],
                                                                                    "de": "2026-11-02", "ate": "2026-11-06"}, con)),
    ("eletricista sábado", _marcar("el", (7,), ["instalacao:{pid2}"])),
    ("eletricista meio período", _marcar("el", (9,), ["instalacao:{pid2}"], sit="M")),
    ("eletricista 2h extras", _marcar("el", (10,), ["instalacao:{pid2}"], horas_extra=2)),
    ("Renam obra e sábado", _marcar("men", (3, 14), ["instalacao:{pid}"])),
    ("Renam meio período", _marcar("men", (4,), ["instalacao:{pid}"], sit="M")),
    ("alocar de novo (não sobrescreve)", lambda p, s, con: p.alocar(con, {"funcionarios": [_e["el"]], "locais": ["escritorio"], "de": "2026-11-03",
                                                                          "ate": "2026-11-10"})),
    ("escala do Renato", lambda p, s, con: s.route("POST", "pessoas/escala", {}, {"funcionarios": [_e["adm"], _e["coop"]], "destino": "escritorio", "de": "2026-11-17",
                                                                                  "ate": "2026-11-20"}, con)),
    ("escala destino ruim", lambda p, s, con: s.route("POST", "pessoas/escala", {}, {"funcionarios": [_e["adm"]], "destino": "xyz", "de": "2026-11-17",
                                                                                     "ate": "2026-11-18"}, con)),
    ("grade do mês", R("GET", "pessoas/presenca", q={"ano": "2026", "mes": "11"})),
    ("confirmar previstos", lambda p, s, con: _no_dia("2026-11-16", R("POST", "pessoas/confirmar", {"de": "2026-11-17", "ate": "2026-11-18"}), p, s, con)),
    ("lista da escala", R("GET", "pessoas/escala")),
    ("excluir escala", lambda p, s, con: s.route("DELETE", f"pessoas/escala/{con.execute('SELECT MAX(id) FROM escala').fetchone()[0]}", {}, {}, con)),
    ("folha de novembro", _folha),
    ("folha da tela", R("GET", "pessoas/folha", q={"ano": "2026", "mes": "11"})),
    ("ajuste manual do saldo", lambda p, s, con: s.route("PUT", "pessoas/folha/ajuste", {}, {"ano": 2026, "mes": 11, "func_id": _e["clt"], "campo": "saldo",
                                                                                            "valor": 1500}, con)),
    ("ajuste campo ruim", lambda p, s, con: p.salvar_ajuste(con, 2026, 11, _e["clt"], "xyz", 1)),
    ("rateio", R("GET", "pessoas/rateio", q={"ano": "2026", "mes": "11"})),
    ("mão de obra por projeto", lambda p, s, con: p.mao_obra_projetos(con)),
    ("contas da folha (simular)", R("POST", "pessoas/folha/gerar", {"ano": 2026, "mes": 11, "simular": True})),
    ("contas da folha (gerar)", R("POST", "pessoas/folha/gerar", {"ano": 2026, "mes": 11})),
    ("pagar o adiantamento", lambda p, s, con: (con.execute("UPDATE custos SET status='OK', data_pagamento='2026-11-20' WHERE folha_ref=?",
                                                            (f"2026-11:{_e['clt']}:adiantamento",)), con.commit(), "ok")[-1]),
    ("contas da folha (gerar de novo)", R("POST", "pessoas/folha/gerar", {"ano": 2026, "mes": 11})),
    ("contas da folha só algumas", lambda p, s, con: p.gerar_contas(con, 2026, 11, [f"2026-11:{_e['adm']}:saldo"])),
    ("contas da folha de outubro (vazia)", lambda p, s, con: p.gerar_contas(con, 2026, 10, simular=True)),
    ("excluir funcionário com presença", lambda p, s, con: s.route("DELETE", f"pessoas/funcionarios/{_e['adm']}", {}, {}, con)),
    ("rota inexistente", R("GET", "pessoas/xyz")),
    ("tabelas no fim", _tabelas),
]


def executar(p, s, con):
    _e.clear()
    saida = []
    for nome, fn in CASOS:
        try:
            saida.append((nome, ["ok", _seguro(fn(p, s, con))]))
        except Exception as ex:  # noqa: BLE001
            try:
                con.rollback()
            except Exception:  # noqa: BLE001
                pass
            saida.append((nome, ["erro", type(ex).__name__, getattr(ex, "status", None), str(ex)]))
    return saida


def rodar(conectar=None):
    """Banco de dados novo, todos os casos, resultado normalizado. Usa o pacote lumeris que estiver no sys.path."""
    from lumeris import config, db, pessoas, server
    antes = ambiente_isolado()
    try:
        con = conectar() if conectar else db.connect()   # conectar: outra conexão (ex.: PostgreSQL de teste)
        db.init_db(con)
        try:
            return normalizar(executar(pessoas, server, con), config.db_path().parent)
        finally:
            con.close()
    finally:
        restaurar(antes)
