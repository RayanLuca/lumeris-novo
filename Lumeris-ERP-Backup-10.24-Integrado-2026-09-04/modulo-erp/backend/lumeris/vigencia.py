"""Contratos com vigência (23/11/2026): Seguro, Monitoramento e Manutenção Preventiva.

Coluna do kanban (etapa) = o que foi gravado (status_fin) + as datas da vigência:
  PROPOSTA    cadastro / negociação (gravado: vazio ou PROPOSTA)
  VIGENTE     contratado (gravado: VIGENTE); fica aqui até faltar 30 dias para o fim
  RENOVACAO   sozinho, faltando 30 dias para o fim da vigência (botão Renovar)
  FINALIZADO  sozinho, depois do fim sem renovação; ou encerrado à mão (gravado: FINALIZADO)
Fora do quadro (só na lista):
  RENOVADO    período antigo que terminou e já tem o novo período cadastrado
  PROXIMO     novo período criado pela renovação que ainda não começou (o cartão do período atual volta a Vigente)

A renovação cria um registro NOVO para o novo período (novo número, valor e boletos): a receita de cada período
continua no seu mês na DRE, sem somar duas vezes. Nada aqui mexe na DRE.
"""
from __future__ import annotations

import datetime as dt

from . import db, tables
from .util import num, parse_date

DIAS_RENOVACAO = 30
TABS = ("seguros", "preventiva")


def mais_meses(d: dt.date, n: int) -> dt.date:
    m = d.month - 1 + n
    a, m = d.year + m // 12, m % 12 + 1
    dias = [31, 29 if a % 4 == 0 and (a % 100 or a % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]
    return dt.date(a, m, min(d.day, dias))


def fim_padrao(inicio) -> str | None:
    """Fim da vigência sugerido: início + 12 meses − 1 dia (18/06/2026 → 17/06/2027)."""
    d = parse_date(inicio)
    return (mais_meses(d, 12) - dt.timedelta(days=1)).isoformat() if d else None


def etapa(r: dict, hoje: dt.date | None = None) -> str:
    hoje = hoje or dt.date.today()
    st = str(r.get("status_fin") or "").strip().upper()
    if st == "FINALIZADO":
        return "FINALIZADO"
    if st != "VIGENTE":
        return "PROPOSTA"
    ini, fim = parse_date(r.get("vig_inicio")), parse_date(r.get("vig_fim"))
    if r.get("renovado_de") and ini and ini > hoje:
        return "PROXIMO"
    if fim and hoje > fim:
        return "RENOVADO" if r.get("renovado_para") else "FINALIZADO"
    if r.get("renovado_para"):
        return "VIGENTE"
    if fim and hoje >= fim - dt.timedelta(days=DIAS_RENOVACAO):
        return "RENOVACAO"
    return "VIGENTE"


def calc(r: dict) -> dict:
    fim = parse_date(r.get("vig_fim"))
    return {"etapa": etapa(r), "dias_para_fim": (fim - dt.date.today()).days if fim else None}


def renovar(con, tab: str, rid: int, d: dict) -> dict:
    """Cria o novo período e liga os dois. O período atual volta para Vigente até o fim da vigência dele."""
    if tab not in TABS:
        raise ValueError("Renovação só existe em Seguro, Monitoramento e Manutenção Preventiva.")
    r = con.execute(f"SELECT * FROM {tab} WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ValueError("Contrato não encontrado.")
    r = dict(r)
    if r.get("renovado_para"):
        raise ValueError("Este contrato já foi renovado.")
    ini = parse_date(d.get("vig_inicio"))
    if ini is None:
        fim_ant = parse_date(r.get("vig_fim"))
        ini = fim_ant + dt.timedelta(days=1) if fim_ant else dt.date.today()
    fim = parse_date(d.get("vig_fim")) or parse_date(fim_padrao(ini))
    if fim < ini:
        raise ValueError("O fim da vigência não pode ser antes do início.")
    valor = num(d.get("valor"))
    if valor <= 0:
        raise ValueError("Informe o valor do novo período.")
    novo = {"cliente": r.get("cliente"), "empresa": r.get("empresa"), "mod_pagto": d.get("mod_pagto") or r.get("mod_pagto"),
            "status_fin": "VIGENTE", "vig_inicio": ini.isoformat(), "vig_fim": fim.isoformat(), "renovado_de": rid,
            "observacao": f"Renovação de {r.get('numero') or r.get('id_contrato') or '#' + str(rid)}"}
    if tab == "seguros":
        numero = str(d.get("numero") or "").strip()
        if not numero:
            raise ValueError("Informe o número do novo período.")
        pre = str(r.get("numero") or "").strip().upper()[:3]
        if pre in ("ISS", "IMS") and not numero.upper().startswith(pre):
            numero = f"{pre} {numero}"
        novo.update(numero=numero, valor=valor, data=ini.isoformat(), status_nf="NÃO EMITIDA", seguradora=d.get("seguradora"))
    else:
        novo.update(id_contrato=str(d.get("id_contrato") or "").strip() or r.get("id_contrato"), venda_valor=valor,
                    equipe=r.get("equipe"), parcelas=int(num(d.get("parcelas")) or num(r.get("parcelas")) or 12),
                    primeiro_vencimento=d.get("primeiro_vencimento"))
    nid = tables.insert(con, tab, novo)
    with db.WRITE_LOCK:
        # período atual: volta para Vigente (mesmo encerrado à mão) até o fim da vigência dele
        con.execute(f"UPDATE {tab} SET renovado_para=?, status_fin='VIGENTE' WHERE id=?", (nid, rid))
        con.commit()
    return {"id": nid}
