"""Casos de caracterização da server.route(): uma sequência fixa de chamadas, cobrindo cada bloco da função.
Registra o comportamento de HOJE (inclusive erros e respostas que parecem erradas): serve para provar que a
refatoração não mudou nada. Usado por test_rotas.py (forma da resposta) e pela comparação com o código antigo."""
import base64
import json
import os
import re
import tempfile
from pathlib import Path

from lumeris import config, tables

XLSX_FALSO = base64.b64encode(b"isto nao e uma planilha").decode()


def _ultimo_backup(con):
    from lumeris import db
    b = db.list_backups()
    return {"arquivo": b[-1]["arquivo"] if b else ""}


# (método, caminho, query, corpo). Corpo pode ser função(con) -> dict, avaliada na hora.
CASOS = [
    ("GET", "", {}, {}),
    ("GET", "ping", {}, {}),
    ("GET", "params", {}, {}),
    ("PUT", "params", {}, {"ano": 2026, "nao_existe": 1}),
    ("GET", "dados-mensais", {}, {}),
    ("PUT", "dados-mensais", {}, {"ano": 2026, "dados": {}}),
    ("GET", "dados-mensais", {"ano": "2025"}, {}),
    ("GET", "relatorio", {}, {}),
    ("GET", "relatorio", {"modo": "mes"}, {}),
    ("GET", "relatorio", {"inicio": "2026-01-01", "fim": "2026-01-31"}, {}),
    ("GET", "relatorio", {"inicio": "2026-01-31", "fim": "2026-01-01"}, {}),
    ("GET", "relatorio", {"inicio": "x", "fim": "y"}, {}),
    ("PUT", "relatorio", {}, {"grupo_categoria": "Energia", "grupo": "Fixos", "inicio": "2026-01-01", "fim": "2026-01-31"}),
    ("PUT", "relatorio", {}, {"inicio": "2026-01-01", "fim": "2026-01-31", "saldos": {}, "saldo_anterior": 0}),
    ("GET", "contas", {}, {}),
    ("GET", "contas/qualquer-coisa", {}, {}),
    ("POST", "contas/baixar", {}, {"origem": "x", "ref": 1, "data": "2026-01-10"}),
    ("POST", "contas/editar-parcela", {}, {"origem": "x"}),
    ("POST", "contas/nova", {}, {"tipo": "Outro"}),
    ("POST", "contas/editar", {}, {"origem": "x", "ref": 1}),
    ("POST", "contas/excluir", {}, {"itens": [{"origem": "x", "ref": 1}]}),
    ("POST", "contas/baixar-lote", {}, {"itens": [], "data": "2026-01-10"}),
    ("POST", "contas/contrato-continuo", {}, {}),
    ("PUT", "contas", {}, {"origem": "x", "ref": None}),
    ("GET", "acesso", {}, {}),
    ("PUT", "acesso", {}, {"ativo": False, "senha": "123"}),
    ("PUT", "acesso", {}, {"ativo": False}),
    ("PUT", "acesso", {}, {"ativo": False, "senha": "senha-de-teste-123"}),
    ("GET", "fiscal", {}, {}),
    ("GET", "fiscal/nao-existe", {}, {}),
    ("GET", "pessoas/nao-existe", {}, {}),
    ("GET", "estoque/itens", {}, {}),
    ("GET", "estoque/nao-existe", {}, {}),
    ("GET", "agenda/nao-existe", {}, {}),
    ("GET", "forma-pagamento/instalacao/1", {}, {}),
    ("GET", "forma-pagamento/instalacao/abc", {}, {}),
    ("GET", "forma-pagamento/instalacao", {}, {}),
    ("PUT", "forma-pagamento/instalacao/1", {}, {"forma": "PIX"}),
    ("PUT", "forma-pagamento/nada/1", {}, {}),
    ("PUT", "forma-pagamento/instalacao/abc", {}, {}),
    ("GET", "meta", {}, {}),
    ("GET", "resumo", {}, {}),
    ("GET", "resumo", {"visao": "nada"}, {}),
    ("GET", "dre", {"visao": "iluminar", "ano": "2026"}, {}),
    ("GET", "kpis", {}, {}),
    ("PUT", "kpis/metas", {}, {"receita_bruta": {"meta": "100", "direcao": "menor"}, "ebitda": {"meta": "", "direcao": "x"}}),
    ("PUT", "kpis/metas", {}, {"receita_bruta": {"meta": "abc"}}),
    ("GET", "painel/composicao", {"mes": "3"}, {}),
    ("GET", "painel/composicao", {"mes": "13"}, {}),
    ("GET", "painel/outro", {}, {}),
    ("GET", "projeto-dre", {"tab": "instalacao", "id": "1"}, {}),
    ("GET", "projeto-dre", {"tab": "nada", "id": "1"}, {}),
    ("GET", "fluxo", {"dias": "30"}, {}),
    ("GET", "fluxo", {"visao": "nada"}, {}),
    ("PUT", "plano/3101", {}, {"natureza": "Fixo"}),
    ("PUT", "plano/xyz", {}, {"natureza": "Fixo"}),
    ("GET", "plano/3101", {}, {}),
    ("PUT", "empresas", {}, {"empresas": [{"nome": "ILUMINAR", "regime": "simples", "estimar_pis_cofins": True,
                                            "aliq_pis_cofins": "3.65", "aliq_simples": ""}]}),
    ("GET", "empresas", {}, {}),
    ("GET", "categorias", {}, {}),
    ("POST", "categorias", {}, {"nome": "  Categoria Teste "}),
    ("POST", "categorias", {}, {"nome": "  "}),
    ("DELETE", "categorias/Categoria Teste", {}, {}),
    ("GET", "depara", {}, {}),
    ("POST", "depara", {}, {"palavra": " CEMIG ", "categoria": "Energia"}),
    ("DELETE", "depara/1", {}, {}),
    ("DELETE", "depara/abc", {}, {}),
    ("GET", "conciliacao/painel", {}, {}),
    ("GET", "conciliacao/lancamentos", {}, {}),
    ("GET", "conciliacao/extrato", {}, {}),
    ("POST", "conciliacao/aplicar", {}, {}),
    ("GET", "conciliacao/outra", {}, {}),
    ("GET", "banco/contas", {}, {}),
    ("GET", "banco/nao-existe", {}, {}),
    ("GET", "custos/preparar-mes", {"ano": "2026", "mes": "2"}, {}),
    ("GET", "custos/preparar-mes", {}, {}),
    ("POST", "custos/preparar-mes", {}, {"ano": "x"}),
    ("POST", "custos/preparar-mes", {}, {"ano": 2026, "mes": 2}),
    ("PUT", "custos/preparar-mes", {}, {}),
    ("GET", "export/relatorio.xlsx", {}, {}),
    ("GET", "export/projeto-dre.xlsx", {"tab": "instalacao", "id": "1"}, {}),
    ("GET", "export/projeto-dre.xlsx", {"tab": "nada"}, {}),
    ("GET", "export/dados.xlsx", {}, {}),
    ("GET", "export/conciliacao.xlsx", {}, {}),
    ("GET", "export/outro", {}, {}),
    ("GET", "export/relatorio.xlsx", {"visao": "nada"}, {}),
    ("POST", "importar/dre", {}, {"base64": ""}),
    ("POST", "importar/dre", {}, {"base64": XLSX_FALSO, "nome": "a.xlsx"}),
    ("POST", "importar/estoque", {}, {"base64": XLSX_FALSO, "nome": "a.XLSM"}),
    ("POST", "importar/custos", {}, {"base64": XLSX_FALSO}),
    ("POST", "importar/conciliacao", {}, {"base64": XLSX_FALSO}),
    ("POST", "importar/dre", {}, {"base64": "@@@"}),
    ("POST", "importar/outro", {}, {"base64": XLSX_FALSO}),
    ("POST", "importar", {}, {"base64": XLSX_FALSO}),
    ("GET", "export", {}, {}),
    ("GET", "importar/dre", {}, {}),
    ("POST", "backup", {}, {}),
    ("GET", "backup", {}, {}),
    ("POST", "backup/restaurar", {}, {"arquivo": "../nao_existe.db"}),
    ("POST", "backup/restaurar", {}, _ultimo_backup),
    ("POST", "backup/outro", {}, {}),
    ("GET", "instalacao", {}, {}),
    ("GET", "lancamentos", {}, {}),
    ("POST", "operacional", {}, {"ano": 2026, "mes": 1, "leads": 5}),
    ("POST", "operacional", {}, {"ano": 2026, "mes": 1, "leads": 7}),
    ("GET", "operacional", {}, {}),
    ("POST", "custos", {}, {"empresa": "ILUMINAR", "fornecedor": "Fornecedor Teste", "valor": 100, "data": "2026-01-05"}),
    ("PUT", "custos/1", {}, {"valor": 150}),
    ("DELETE", "custos/1", {}, {}),
    ("GET", "custos/1", {}, {}),
    ("PATCH", "custos", {}, {}),
    ("PUT", "custos/abc", {}, {}),
    ("POST", "seguros", {}, {"cliente": "Cliente Seguro", "valor": 50}),
    ("GET", "seguros", {}, {}),
    ("GET", "nao-existe", {}, {}),
]


def preparar(con):
    """Dados mínimos para as rotas terem o que mostrar (banco de teste)."""
    tables.insert(con, "instalacao", {"id_projeto": "IE 0001-01-26", "cliente": "Cliente Teste", "venda_valor": 10000,
                                      "empresa": "LUMERIS", "equipe": "Própria", "status_projeto": "EM ANDAMENTO",
                                      "data_conclusao": "2026-03-10"})
    tables.insert(con, "custos", {"empresa": "ILUMINAR", "fornecedor": "Energia SA", "valor": 300, "data": "2026-03-05",
                                  "categoria": "Energia"})


def executar(route, con, papel="admin"):
    """Roda todos os CASOS em ordem e devolve [(caso, resultado)], com resultado = ("ok", resposta) ou ("erro", ...)."""
    saida = []
    for metodo, caminho, q, corpo in CASOS:
        b = corpo(con) if callable(corpo) else json.loads(json.dumps(corpo))
        try:
            r = route(metodo, caminho, dict(q), b, con, papel)
            if isinstance(r, tuple):
                r = {"__arquivo__": [r[1], r[2], len(r[0]) > 0]}
            saida.append(((metodo, caminho, q), ("ok", r)))
        except Exception as e:  # noqa: BLE001
            try:
                con.rollback()
            except Exception:  # noqa: BLE001
                pass
            saida.append(((metodo, caminho, q), ("erro", type(e).__name__, getattr(e, "status", None), str(e))))
    return saida


_DT = re.compile(r"\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?")
_BKP = re.compile(r"lumeris_\d{8}_\d{6}_[a-z_]+\.db")


def normalizar(obj):
    """Tira o que muda a cada execução (hora exata, nome do arquivo de backup, pastas temporárias)."""
    s = json.dumps(obj, ensure_ascii=False, sort_keys=True, default=str)
    s = s.replace(json.dumps(str(config.backup_dir()))[1:-1], "<PASTA_BACKUP>")
    s = s.replace(json.dumps(str(config.db_path()))[1:-1], "<BANCO>")
    s = s.replace(json.dumps(tempfile.gettempdir())[1:-1], "<TMP>")
    s = _BKP.sub("<BACKUP>", _DT.sub("<DATAHORA>", s))
    s = re.sub(r'"tamanho": \d+', '"tamanho": 0', s)
    return json.loads(s)


def forma(res):
    """Resumo estável da resposta (não depende do dia): tipo e chaves, ou o erro."""
    if res[0] == "erro":
        return ["erro", res[1], res[2], re.sub(r"\d", "#", res[3])[:160]]
    r = res[1]
    if isinstance(r, dict):
        if "__arquivo__" in r:
            return ["arquivo", re.sub(r"\d", "#", r["__arquivo__"][0]), r["__arquivo__"][2]]
        return ["dict", sorted(r.keys())]
    return [type(r).__name__]


def ambiente_isolado():
    """Banco novo, arquivo de configuração e pasta de backup só deste teste (a rota de acesso grava no
    configuracao.json; categorias, de-para e metas não são limpas pelo novo_banco). Devolve o que restaurar."""
    antes = (config.CONFIG_FILE, os.environ.get("LUMERIS_DB"), os.environ.get("LUMERIS_BACKUP"))
    config.CONFIG_FILE = Path(tempfile.mkdtemp()) / "configuracao.json"
    config.CONFIG_FILE.write_text(json.dumps({"acesso_rede": False}), encoding="utf-8")
    os.environ["LUMERIS_DB"] = str(Path(tempfile.mkdtemp()) / "rotas.db")
    os.environ["LUMERIS_BACKUP"] = tempfile.mkdtemp()
    return antes


def restaurar(antes):
    config.CONFIG_FILE = antes[0]
    for k, v in zip(("LUMERIS_DB", "LUMERIS_BACKUP"), antes[1:]):
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v
