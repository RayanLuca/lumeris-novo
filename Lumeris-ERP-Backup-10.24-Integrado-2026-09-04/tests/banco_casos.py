"""Caracterização do bloco Banco: uma sequência fixa de operações (pelas rotas /api/banco/* e direto nas funções),
registrando o comportamento de HOJE, inclusive erros. Serve para provar que a divisão do banco.py em arquivos não mudou
nada. Cada caso recebe (banco, server, con) e chama pelo nome do módulo, então roda igual no código antigo e no novo.
Usado por test_banco_caracterizacao.py e pela comparação em dois processos (antigo x novo).
Datas fixas (outubro/2026), para o resultado não depender do dia."""
import base64
import json

from fiscal_casos import ambiente_isolado, normalizar, restaurar  # noqa: F401  (mesmo isolamento e normalização)

CSV = ("Extrato\n\nData Lançamento;Histórico;Descrição;Valor;Saldo\n"
       "01/10/2026;PIX;PIX FORNECEDOR SOLAR;-700,00;0,00\n"
       "02/10/2026;PIX;PIX CLIENTE PROJETO;10000,00;0,00\n"
       "03/10/2026;APLIC;APLICACAO CDB INTER;-1000,00;0,00\n"
       "04/10/2026;PIX;PIX FOLHA OUTUBRO;-5000,00;0,00\n"
       "05/10/2026;TARIFA;TARIFA PACOTE;-10,00;0,00\n"
       "06/10/2026;PIX;PIX FORNECEDOR B;-300,00;0,00\n")
CSV2 = "Extrato\n\nData Lançamento;Histórico;Descrição;Valor;Saldo\n07/10/2026;PIX;PIX AVULSO;-45,00;0,00\n"


def R(metodo, caminho, corpo=None, q=None):
    return lambda b, s, con: s.route(metodo, caminho, dict(q or {}), json.loads(json.dumps(corpo or {})), con)


def _conta(con, nome):
    return con.execute("SELECT id FROM contas_fin WHERE nome=?", (nome,)).fetchone()[0]


def _mov(con, desc):
    r = con.execute("SELECT id FROM extrato_mov WHERE descricao LIKE ? ORDER BY id", (f"%{desc}%",)).fetchone()
    return r[0] if r else 0


def _preparar(b, s, con):
    from lumeris import tables
    ids = {}
    for desc, valor, venc, extra in (("Fornecedor Solar", 700, "2026-10-01", {}), ("Fornecedor B", 280, "2026-10-06", {}),
                                     ("Salário A", 2000, "2026-10-04", {}), ("Salário B", 2000, "2026-10-04", {}),
                                     ("Salário C", 1000, "2026-10-04", {}), ("Aplicação mensal", 1000, "2026-10-03", {"categoria": "INVESTIMENTO"}),
                                     ("Aluguel", 1500, "2026-09-10", {})):
        ids[desc] = tables.insert(con, "custos", {"ano": 2026, "mes": 10 if venc >= "2026-10" else 9, "descricao": desc, "valor": valor,
                                                  "empresa": "ILUMINAR", "status": "AGENDADO", "vencimento": venc, **extra})
    tables.insert(con, "instalacao", {"id_projeto": "P1", "cliente": "Cliente", "inicio": "2026-08-01", "venda_valor": 30000,
                                      "entrada": 20000, "empresa": "ILUMINAR"})
    return ids


def _importar(nome, texto, conta="Banco Inter Iluminar"):
    def f(b, s, con):
        cid = _conta(con, conta)
        return s.route("POST", f"banco/contas/{cid}/importar", {}, {"nome": nome, "base64": base64.b64encode(texto.encode()).decode()}, con)
    return f


def _rota_conta(metodo, acao, corpo=None, q=None, conta="Banco Inter Iluminar"):
    def f(b, s, con):
        cid = _conta(con, conta)
        return s.route(metodo, f"banco/contas/{cid}/{acao}".rstrip("/"), dict(q or {}), json.loads(json.dumps(corpo or {})), con)
    return f


def _conciliar(desc_mov, itens, forcar=False):
    def f(b, s, con):
        return s.route("POST", "banco/conciliar", {}, {"mov_id": _mov(con, desc_mov), "itens": itens, "forcar": forcar}, con)
    return f


def _com_mov(rota, desc_mov, **extra):
    def f(b, s, con):
        corpo = {"mov_id": _mov(con, desc_mov), **extra}
        if "conta_destino" in corpo:
            corpo["conta_destino_id"] = _conta(con, corpo.pop("conta_destino"))
        return s.route("POST", rota, {}, corpo, con)
    return f


def _migrar_investimentos(b, s, con):
    con.execute("DELETE FROM params WHERE chave='schema_invest_transf'"); con.commit()
    return b.migrar_investimentos(con)


def _migrar_v3(b, s, con):
    con.execute("DELETE FROM params WHERE chave='schema_v3'"); con.commit()
    return [b.migrar_v3(con), con.execute("SELECT valor FROM params WHERE chave='schema_v3'").fetchone()[0]]


def _tabelas(b, s, con):
    out = {}
    for t in ("contas_fin", "extrato_mov", "extrato_import", "conc_link", "custos", "lancamentos", "contas_parcelas", "params"):
        out[t] = [dict(r) for r in con.execute(f"SELECT * FROM {t} ORDER BY 1")]
    return out


CASOS = [
    ("preparar", _preparar),
    ("GET opcoes", R("GET", "banco/opcoes")),
    ("GET contas", R("GET", "banco/contas")),
    ("POST conta aplicação", R("POST", "banco/contas", {"nome": "Aplicação CDB Inter", "tipo": "Aplicação", "banco": "Inter",
                                                        "empresa": "ILUMINAR", "saldo_inicial": 5000})),
    ("POST conta sem nome", R("POST", "banco/contas", {"tipo": "Caixa"})),
    ("POST conta tipo ruim", R("POST", "banco/contas", {"nome": "X", "tipo": "Cofre"})),
    ("PUT conta 1", R("PUT", "banco/contas/1", {"nome": "Caixa físico", "tipo": "Caixa", "banco": "Caixa", "empresa": "ILUMINAR",
                                                "saldo_inicial": 150})),
    ("GET conta 1", R("GET", "banco/contas/1")),
    ("GET conta 999", R("GET", "banco/contas/999")),
    ("importar extrato", _importar("inter.csv", CSV)),
    ("importar de novo (repetidas)", _importar("inter.csv", CSV)),
    ("importar sem linhas", _importar("vazio.csv", "nada aqui")),
    ("importar outra conta", _importar("santander.csv", CSV2, "Santander Iluminar")),
    ("GET importacoes", _rota_conta("GET", "importacoes")),
    ("detectar_config cabeçalho", lambda b, s, con: b.detectar_config([["Data", "Descrição", "Valor"], ["01/10/2026", "X", "1,00"]])),
    ("importar sem cabeçalho", lambda b, s, con: b.importar(con, 1, "x", [["abc", "def"], ["1", "2"]])),
    ("GET conciliacao pendentes", _rota_conta("GET", "conciliacao", q={"tab": "pendentes"})),
    ("GET conciliacao filtro", _rota_conta("GET", "conciliacao", q={"tab": "pendentes", "tipo": "pagar", "q": "forn",
                                                                     "de": "2026-10-01", "ate": "2026-10-31"})),
    ("_sugestoes", lambda b, s, con: b._sugestoes(con)),
    ("GET buscar", lambda b, s, con: s.route("GET", "banco/buscar", {"mov_id": str(_mov(con, "PIX FORNECEDOR B")), "q": "forn"}, {}, con)),
    ("GET buscar todos", R("GET", "banco/buscar", q={"q": "sal", "abertos": "0"})),
    ("conciliar fornecedor", _conciliar("PIX FORNECEDOR SOLAR", [{"origem": "custo", "ref": 1, "n": 0}])),
    ("conciliar de novo (já conciliada)", _conciliar("PIX FORNECEDOR SOLAR", [{"origem": "custo", "ref": 2, "n": 0}])),
    ("conciliar folha incompleta (409)", _conciliar("PIX FOLHA OUTUBRO", [{"origem": "custo", "ref": 3, "n": 0}, {"origem": "custo", "ref": 4, "n": 0}])),
    ("conciliar folha", _conciliar("PIX FOLHA OUTUBRO", [{"origem": "custo", "ref": r, "n": 0} for r in (3, 4, 5)])),
    ("conciliar com diferença forçada", _conciliar("PIX FORNECEDOR B", [{"origem": "custo", "ref": 2, "n": 0}], forcar=True)),
    ("conciliar recebimento projeto", _conciliar("PIX CLIENTE PROJETO", [{"origem": "instalacao", "ref": 1, "n": 0}])),
    ("conciliar aplicação com custo INVESTIMENTO", _conciliar("APLICACAO CDB INTER", [{"origem": "custo", "ref": 6, "n": 0}])),
    ("GET conciliacao conciliados", _rota_conta("GET", "conciliacao", q={"tab": "conciliados"})),
    ("desvincular projeto", _com_mov("banco/desvincular", "PIX CLIENTE PROJETO")),
    ("conciliar-sugestoes", lambda b, s, con: s.route("POST", "banco/conciliar-sugestoes", {}, {"conta_id": _conta(con, "Banco Inter Iluminar")}, con)),
    ("novo-lancamento da tarifa", _com_mov("banco/novo-lancamento", "TARIFA PACOTE", categoria="Tarifas Bancárias", descricao="Tarifa",
                                           empresa="ILUMINAR", codigo=40)),
    ("novo-lancamento sem categoria", _com_mov("banco/novo-lancamento", "PIX AVULSO")),
    ("arquivar avulso", _com_mov("banco/arquivar", "PIX AVULSO")),
    ("desarquivar avulso", _com_mov("banco/arquivar", "PIX AVULSO", arquivar=False)),
    ("transferência p/ conta inexistente", lambda b, s, con: s.route("POST", "banco/transferencia", {},
                                                                    {"mov_id": _mov(con, "PIX AVULSO"), "conta_destino_id": 999}, con)),
    ("transf_sugerida aplicação", lambda b, s, con: b.transf_sugerida(con, b._mov(con, _mov(con, "APLICACAO CDB INTER")))),
    ("migrar_investimentos", _migrar_investimentos),
    ("migrar_investimentos de novo", lambda b, s, con: b.migrar_investimentos(con)),
    ("migrar_v3 (extrato já existe)", _migrar_v3),
    ("depósito", _rota_conta("POST", "deposito", {"valor": 200, "data": "2026-10-08", "descricao": "Depósito"}, conta="Caixa físico")),
    ("retirada", _rota_conta("POST", "retirada", {"valor": 50, "data": "2026-10-09", "descricao": "Retirada"}, conta="Caixa físico")),
    ("retirada valor zero", _rota_conta("POST", "retirada", {"valor": 0, "data": "2026-10-09"}, conta="Caixa físico")),
    ("ajustar saldo", _rota_conta("POST", "ajustar-saldo", {"saldo": 1000}, conta="Caixa físico")),
    ("movimentação manual", _rota_conta("POST", "movimentacao", {"valor": -25, "data": "2026-10-10", "descricao": "Café"})),
    ("movimentação manual sem data", _rota_conta("POST", "movimentacao", {"valor": -25})),
    ("excluir mov manual", lambda b, s, con: s.route("DELETE", f"banco/mov/{_mov(con, 'Café')}", {}, {}, con)),
    ("excluir mov do extrato", lambda b, s, con: s.route("DELETE", f"banco/mov/{_mov(con, 'PIX FORNECEDOR SOLAR')}", {}, {}, con)),
    ("desfazer importação santander", lambda b, s, con: s.route(
        "DELETE", f"banco/importacao/{con.execute('SELECT MAX(id) FROM extrato_import').fetchone()[0]}", {}, {}, con)),
    ("GET contas (saldos)", R("GET", "banco/contas")),
    ("GET extrato", R("GET", "banco/extrato", q={"de": "2026-10-01", "ate": "2026-10-31"})),
    ("GET extrato filtros", lambda b, s, con: s.route("GET", "banco/extrato", {"conta_id": str(_conta(con, "Banco Inter Iluminar")),
                                                                               "situacao": "pago", "q": "pix", "de": "2026-10-01",
                                                                               "ate": "2026-10-31", "empresa": "ILUMINAR"}, {}, con)),
    ("GET extrato aberto", R("GET", "banco/extrato", q={"situacao": "aberto", "de": "2026-09-01", "ate": "2026-12-31"})),
    ("GET fluxo", R("GET", "banco/fluxo", q={"de": "2026-10-01", "ate": "2026-10-31"})),
    ("GET fluxo empresa", R("GET", "banco/fluxo", q={"de": "2026-09-01", "ate": "2026-10-31", "empresa": "ILUMINAR", "agrupar": "mes"})),
    ("baixas_sem_extrato", lambda b, s, con: b.baixas_sem_extrato(con)),
    ("excluir conta com movimento", lambda b, s, con: s.route("DELETE", f"banco/contas/{_conta(con, 'Banco Inter Iluminar')}", {}, {}, con)),
    ("excluir conta aplicação", lambda b, s, con: s.route("DELETE", f"banco/contas/{_conta(con, 'Aplicação CDB Inter')}", {}, {}, con)),
    ("GET banco/xyz", R("GET", "banco/xyz")),
    ("tabelas no fim", _tabelas),
]


def executar(b, s, con):
    saida = []
    for nome, fn in CASOS:
        try:
            r = fn(b, s, con)
            saida.append((nome, ["ok", r]))
        except Exception as e:  # noqa: BLE001
            try:
                con.rollback()
            except Exception:  # noqa: BLE001
                pass
            saida.append((nome, ["erro", type(e).__name__, getattr(e, "status", None), str(e)]))
    return saida


def rodar(conectar=None):
    """Banco de dados novo, todos os casos, resultado normalizado. Usa o pacote lumeris que estiver no sys.path."""
    from lumeris import banco, config, db, server
    antes = ambiente_isolado()
    try:
        con = conectar() if conectar else db.connect()   # conectar: outra conexão (ex.: PostgreSQL de teste)
        db.init_db(con)
        try:
            return normalizar(executar(banco, server, con), config.db_path().parent)
        finally:
            con.close()
    finally:
        restaurar(antes)
