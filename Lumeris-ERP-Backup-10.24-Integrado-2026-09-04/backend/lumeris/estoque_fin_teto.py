"""Controle financeiro do estoque – teto mensal de compras e liberações: configuração (teto e data de início do
controle), compras do mês, quanto ainda cabe no teto e os pedidos de liberação (pedir, decidir, listar). Também as
constantes e ajudantes usados pelos outros arquivos estoque_fin_*.
Separado do estoque_fin.py em 16/11/2026 sem mudar comportamento; o estoque_fin.py continua oferecendo estes nomes."""
from __future__ import annotations

import datetime as dt
import re

from . import db, estoque
from .util import num, parse_date

PERDAS = estoque.PERDAS

MOTIVOS = ["Avaria / dano", "Extravio / furto", "Descarte / obsoleto", "Outro"]

CATEGORIA = "Materiais Aplicados na Prestação de Serviços"


def _agora():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _fora(fornecedor) -> bool:
    f = estoque._norm(fornecedor)                       # "Retorno obra Fulano" também não é compra
    return f in estoque.FORA_FORNECEDOR or f.startswith("RETORNO")


def _mes(v=None, hoje=None) -> str:
    v = str(v or "")
    if re.fullmatch(r"\d{4}-\d{2}", v) and 1 <= int(v[5:]) <= 12:
        return v
    return (hoje or dt.date.today()).strftime("%Y-%m")


# ------------------------------------------------------------------ configuração (teto e início do controle)
def config(con, hoje=None) -> dict:
    p = db.get_params(con)
    desde = p.get("estoque_controle_desde")
    if not parse_date(desde):
        desde = (hoje or dt.date.today()).replace(day=1).isoformat()
        db.set_params(con, {"estoque_controle_desde": desde})
    return {"teto": round(num(p.get("estoque_teto")), 2), "desde": desde}


def salvar_config(con, d) -> dict:
    v = {}
    if "teto" in d:
        t = num(d.get("teto"))
        if t < 0:
            raise ValueError("O teto não pode ser negativo.")
        v["estoque_teto"] = round(t, 2)
    if d.get("desde"):
        dd = parse_date(d.get("desde"))
        if not dd:
            raise ValueError("Data de início inválida.")
        v["estoque_controle_desde"] = dd.isoformat()
    if v:
        db.set_params(con, v)
    return config(con)


# ------------------------------------------------------------------ teto de compras e liberações
def compras_mes(con, mes) -> float:
    return round(sum(num(r["v"]) for r in con.execute(
        "SELECT fornecedor, SUM(qtd*preco_unit) v FROM estoque_entradas WHERE substr(data,1,7)=? GROUP BY fornecedor", (mes,))
        if not _fora(r["fornecedor"])), 2)


def teto(con, mes=None, extra=0.0, hoje=None) -> dict:
    """Situação do teto no mês. `extra` = valor de uma compra que ainda vai entrar.
    Limite = teto + liberações aprovadas no mês. `precisa` = quanto falta pedir (desconta o que já está pedido)."""
    mes = _mes(mes, hoje)
    t = config(con, hoje)["teto"]
    lib = {r["status"]: num(r["v"]) for r in con.execute("SELECT status, SUM(valor) v FROM estoque_liberacoes WHERE mes=? GROUP BY status", (mes,))}
    comp = compras_mes(con, mes)
    limite = round(t + lib.get("liberada", 0.0), 2)
    exc = round(max(comp + num(extra) - limite, 0), 2) if t > 0 else 0.0
    return {"mes": mes, "teto": t, "liberado": round(lib.get("liberada", 0.0), 2), "pendente": round(lib.get("pendente", 0.0), 2),
            "compras": comp, "limite": limite, "disponivel": round(max(limite - comp, 0), 2) if t > 0 else None,
            "excedente": exc, "precisa": round(max(exc - lib.get("pendente", 0.0), 0), 2), "usado_pct": round(comp / limite * 100, 1) if limite > 0 else None}


def pedir_liberacao(con, d, hoje=None) -> int:
    valor, motivo = round(num(d.get("valor")), 2), (d.get("motivo") or "").strip()
    if valor <= 0:
        raise ValueError("Informe o valor a liberar.")
    if not motivo:
        raise ValueError("Informe o motivo da compra acima do teto.")
    with db.WRITE_LOCK:
        lid = con.execute("INSERT INTO estoque_liberacoes (mes, valor, origem, fornecedor, nf_id, motivo, pedido_por, pedido_em) VALUES (?,?,?,?,?,?,?,?)",
                          (_mes(d.get("mes"), hoje), valor, d.get("origem") or "previa", (d.get("fornecedor") or "").strip() or None, d.get("nf_id"),
                           motivo, (d.get("por") or "").strip() or None, _agora())).lastrowid
        con.commit()
    return lid


def decidir_liberacao(con, lid, d) -> dict:
    st = d.get("status")
    if st not in ("liberada", "recusada", "pendente"):
        raise ValueError("Decisão inválida.")
    if not con.execute("SELECT 1 FROM estoque_liberacoes WHERE id=?", (lid,)).fetchone():
        raise ValueError("Pedido de liberação não encontrado.")
    with db.WRITE_LOCK:
        con.execute("UPDATE estoque_liberacoes SET status=?, decidido_por=?, decidido_em=?, obs=? WHERE id=?",
                    (st, (d.get("por") or "").strip() or None, _agora() if st != "pendente" else None, (d.get("obs") or "").strip() or None, lid))
        con.commit()
    return {"ok": True}


def liberacoes(con, mes=None) -> list:
    sql, args = "SELECT l.*, n.numero nf FROM estoque_liberacoes l LEFT JOIN estoque_nf n ON n.id=l.nf_id", []
    if mes:
        sql, args = sql + " WHERE l.mes=?", [mes]
    return [dict(r) for r in con.execute(sql + " ORDER BY (l.status='pendente') DESC, l.id DESC", args)]
