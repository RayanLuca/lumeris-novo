"""Contas a pagar e a receber – peças comuns: formas de pagamento, bancos, origens dos títulos, códigos de receita,
categoria -> código da DRE, rótulos, validação de data, somar meses, vencimento de um custo, normalizar texto
(minúsculas, sem acento) e valor em R$.
Separado do contas.py em 16/11/2026 sem mudar comportamento; o contas.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt

from .util import parse_date

FORMAS = ["PIX", "Boleto", "Cartão de crédito", "Financiamento", "Transferência / TED", "Dinheiro", "Cheque", "Outra"]

BANCOS = ["Inter Iluminar", "Inter Lumeris", "Santander Ilu", "Santander Lum"]

ORIGENS = ("instalacao", "manutencao", "continua", "seguros", "lancamento", "custo")

ORIGENS_PROJETO = ("instalacao", "manutencao", "continua", "seguros")

CODIGOS_RECEITA = {1, 2, 3, 4, 5, 6, 49, 52, 53, 54, 55, 68}   # linhas de Custos que são receita: não geram conta a pagar


# código da DRE sugerido pela categoria (só preenche quando o código não é informado)
CATEGORIA_CODIGO = {
    "KIT Fotovoltaico": 14, "Materiais Aplicados na Prestação de Serviços": 15, "Fretes pagos": 19,
    "Honorários - Instaladores Terceirizados": 20, "CREA / ART / Taxas Técnicas": 21,
    "Comissões de Vendedores": 28, "Marketing e Publicidade": 29, "ISS sobre Faturamento": 9,
    "Aluguel": 36, "Energia Elétrica": 37, "Telefonia e Internet": 37, "Telefonia Móvel": 37,
    "Seguros de Veículos": 40, "Materiais de Escritório": 41, "Água e Saneamento": 48,
    "Tarifas Bancárias": 57,
}


def _rotulos(lista):
    """Nome de cada parcela na ordem das datas: 'entrada' e 'parcela 1/3', 'parcela 2/3'… (o nº interno n não muda,
    porque a conciliação bancária guarda o vínculo por ele)."""
    ordem = sorted(lista, key=lambda x: (0 if x.get("tipo") == "entrada" else 1, x.get("data_prevista") or "9999", x["n"]))
    ents = [x for x in ordem if x.get("tipo") == "entrada"]
    parc = [x for x in ordem if x.get("tipo") != "entrada"]
    nomes = []
    for i, x in enumerate(ents, 1):
        nomes.append("entrada" if len(ents) == 1 else f"entrada {i}/{len(ents)}")
    for i, x in enumerate(parc, 1):
        nomes.append(f"parcela {i}/{len(parc)}")
    return ents + parc, nomes


def _data_ok(v, nome):
    if v in (None, ""):
        return None
    d = parse_date(v)
    if d is None:
        raise ValueError(f"{nome} inválida.")
    return d.isoformat()


def _add_meses(d: dt.date, k: int) -> dt.date:
    m = d.month - 1 + k
    y, m = d.year + m // 12, m % 12 + 1
    import calendar
    return dt.date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def custo_vencimento(r: dict):
    """Vencimento do custo: a data informada ou, se vazia, o 'dia' dentro do mês de competência."""
    v = parse_date(r.get("vencimento"))
    if v:
        return v
    try:
        dia = int(float(str(r.get("dia") or "").strip()))
    except ValueError:
        return None
    try:
        import calendar
        a, m = int(r.get("ano") or 0), int(r.get("mes") or 0)
        return dt.date(a, m, min(max(dia, 1), calendar.monthrange(a, m)[1]))
    except (ValueError, TypeError):
        return None


def _norm(s):
    import unicodedata
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return " ".join(s.lower().split())


def _brl_txt(v):
    return f"R$ {v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


# ---------------------------------------------------------------- aba "Forma de pagamento" do cadastro
FP_ORIGENS = ("instalacao", "manutencao", "seguros")
