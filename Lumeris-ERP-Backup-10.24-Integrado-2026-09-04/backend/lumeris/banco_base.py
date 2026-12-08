"""Bloco Banco – peças comuns: constantes, data/hora de gravação, normalização de texto, leitura de uma conta financeira
e de uma linha do extrato, a chave de um título e as baixas feitas sem extrato. Usadas pelos demais arquivos banco_*.
Separado do banco.py em 16/11/2026 sem mudar comportamento; o banco.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt
import json
import unicodedata

from . import contas
from .util import num

TIPOS_CONTA = ("Caixa", "Conta corrente", "Poupança", "Cartão de crédito", "Aplicação", "Outra")

SITUACOES = ("todas", "recebido", "pago", "transferido", "aberto", "nao_conciliado")


def agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _norm(s):
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return " ".join(s.lower().split())


# ====================================================================== contas financeiras
def _conta(con, cid):
    r = con.execute("SELECT * FROM contas_fin WHERE id=?", (cid,)).fetchone()
    if not r:
        raise ValueError("Conta financeira não encontrada.")
    d = dict(r)
    try:
        d["config"] = json.loads(d["config"]) if d.get("config") else None
    except ValueError:
        d["config"] = None
    return d


def saldo_exposto(tipo) -> bool:
    """1º/12/2026: só conta corrente tem o saldo à mostra e entra nos totais (Conciliação, Extrato e Fluxo com todas as
    contas, Painel). Aplicação (investimento), Caixa e as demais mostram o saldo só dentro da própria conta."""
    return str(tipo or "").strip().lower().startswith("conta corrente")


def ids_expostas(con) -> set:
    return {r["id"] for r in con.execute("SELECT id, tipo FROM contas_fin") if saldo_exposto(r["tipo"])} or {-1}


def _links_por_mov(con):
    out = {}
    for r in con.execute("SELECT * FROM conc_link ORDER BY id"):
        out.setdefault(r["mov_id"], []).append(dict(r))
    return out


def baixas_sem_extrato(con, hoje=None, tits=None):
    """Pagamentos/recebimentos baixados à mão numa conta financeira e ainda sem linha de extrato conciliada.
    Entram no saldo da conta (receber +, pagar −); ao conciliar com o extrato passam a valer pela linha do banco."""
    hoje = hoje or dt.date.today()
    tits = tits if tits is not None else contas.itens(con, hoje)["itens"]
    emp = {r["id"]: r["empresa"] for r in con.execute("SELECT id, empresa FROM contas_fin")}
    out = []
    for t in tits:
        if t["status"] != "Baixado" or t.get("link_mov") is not None or t.get("sem_valor"):
            continue
        cid = t.get("conta_id")
        if not cid or cid not in emp or not t.get("baixa_data"):
            continue
        v = num(t.get("valor_caixa") if t["tipo"] == "receber" and t.get("valor_caixa") is not None else t["valor"])
        out.append({"conta_id": cid, "empresa": emp[cid], "data": t["baixa_data"], "chave": _chave(t),
                    "valor": round(v if t["tipo"] == "receber" else -v, 2)})
    return out


def _mov(con, mov_id):
    r = con.execute("SELECT * FROM extrato_mov WHERE id=?", (mov_id,)).fetchone()
    if not r:
        raise ValueError("Movimentação não encontrada.")
    return dict(r)


def _chave(t):
    return f'{t["origem"]}:{t["ref"]}:{int(t["n"] or 0)}'

ESPELHO = "[espelho]"         # marca da movimentação criada na conta de aplicação (some ao desfazer a transferência)
