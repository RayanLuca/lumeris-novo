"""Bloco Banco – relatórios (só leitura): extrato de movimentações (realizado + previsto, com filtros e cards) e fluxo de
caixa por período, com os saldos de cada conta.
Separado do banco.py em 16/11/2026 sem mudar comportamento; o banco.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import calendar
import datetime as dt

from . import conciliacao, contas
from .util import num
from .banco_base import _chave, _links_por_mov, _norm, baixas_sem_extrato, ids_expostas


# ====================================================================== linhas unificadas (extrato e fluxo)
def _ids(v):
    if v in (None, "", "todas"):
        return None
    if isinstance(v, (list, tuple, set)):
        return {int(x) for x in v}
    return {int(x) for x in str(v).split(",") if x.strip().isdigit()}


def _f_emp(filtros):
    """Filtro de empresa: ILUMINAR, LUMERIS, SEM (lançamentos sem empresa definida) ou None (todas)."""
    e = (filtros.get("empresa") or "").upper().strip()
    return e if e in conciliacao.BANCOS or e == "SEM" else None


def _linhas(con, filtros, hoje=None):
    """Todas as linhas (sem corte de período): movimentações do banco, baixas sem extrato e lançamentos em aberto."""
    hoje = hoje or dt.date.today()
    f_contas = _ids(filtros.get("contas") or filtros.get("conta_id"))
    f_emp = _f_emp(filtros)
    f_cat = (filtros.get("categoria") or "").strip() or None
    f_cc = (filtros.get("centro_custos") or "").strip() or None
    tits = contas.itens(con, hoje)["itens"]
    por_chave = {_chave(t): t for t in tits}
    cmap = {r["id"]: dict(r) for r in con.execute("SELECT * FROM contas_fin")}
    links = _links_por_mov(con)
    # 1º/12/2026: sem conta escolhida, só as contas correntes (o investimento e o caixa ficam dentro da própria conta);
    # o dinheiro que vai para o investimento ou volta dele aparece como movimento de investimento
    expostas = None if f_contas else ids_expostas(con)
    linhas = []
    for m in con.execute("SELECT * FROM extrato_mov ORDER BY data, id"):
        c = cmap.get(m["conta_id"], {})
        if f_contas and m["conta_id"] not in f_contas:
            continue
        if expostas is not None and m["conta_id"] not in expostas:
            continue
        if f_emp and f_emp != "SEM" and c.get("empresa") != f_emp:
            continue
        L = {"fonte": "banco", "mov_id": m["id"], "data": m["data"], "valor": m["valor"], "conta_id": m["conta_id"],
             "conta": c.get("nome"), "empresa": c.get("empresa"), "arquivado": bool(m["arquivado"]), "banco_desc": m["descricao"],
             "resumo": m["descricao"] or "Movimentação", "cliente": None, "categoria": None, "centro_custos": None,
             "situacao": "Não conciliado", "tipo": "receita" if m["valor"] > 0 else "despesa", "sem_extrato": False,
             "n_vinculos": 0}
        ls = links.get(m["id"], [])
        if ls:
            if ls[0]["origem"] == "ajuste":
                L["situacao"] = "Depósito" if m["valor"] > 0 else "Retirada"
            elif ls[0]["origem"] == "transferencia":
                L["tipo"], L["situacao"] = "transferencia", "Transferido"
                L["resumo"] = "Transferência entre contas"
                o = ls[0]["ref"]
                if str(o).isdigit():
                    r = con.execute("SELECT c.id, c.nome FROM extrato_mov x JOIN contas_fin c ON c.id=x.conta_id WHERE x.id=?", (int(o),)).fetchone()
                else:
                    cid = str(o).split(":")[-1]
                    r = con.execute("SELECT id, nome FROM contas_fin WHERE id=?", (cid,)).fetchone() if cid.isdigit() else None
                if r:
                    L["resumo"] += (" para " if m["valor"] < 0 else " de ") + r["nome"]
                    if expostas is not None and r["id"] not in expostas:     # a outra ponta está fora das contas correntes
                        L["tipo"], L["situacao"] = "investimento", ("Aplicação" if m["valor"] < 0 else "Resgate")
                        L["resumo"] = ("Aplicação em " if m["valor"] < 0 else "Resgate de ") + r["nome"]
            else:
                ts = [por_chave.get(f'{l["origem"]}:{l["ref"]}:{l["n"]}') for l in ls]
                ts = [t for t in ts if t]
                L["situacao"] = "Recebido" if m["valor"] > 0 else "Pago"
                L["n_vinculos"] = len(ls)
                if len(ts) == 1:
                    t = ts[0]
                    L.update(resumo=t["descricao"], cliente=t["cliente"], categoria=t.get("categoria"), centro_custos=t.get("centro_custos"),
                             origem=t["origem"], ref=t["ref"], n=int(t["n"] or 0))
                elif ts:
                    L.update(resumo=f"Lote de {len(ts)} lançamentos", cliente=", ".join(sorted({t["cliente"] or "" for t in ts if t["cliente"]}))[:80],
                             categoria=ts[0].get("categoria") if len({t.get("categoria") for t in ts}) == 1 else "Várias")
                    cc = {t.get("centro_custos") for t in ts}
                    L["centro_custos"] = ts[0].get("centro_custos") if len(cc) == 1 else None
                L["sem_empresa"] = bool(ts) and all(t.get("sem_empresa") for t in ts)
        # "Sem empresa": do banco, só as movimentações conciliadas com lançamentos sem empresa definida
        if f_emp == "SEM" and not L.get("sem_empresa"):
            continue
        linhas.append(L)
    for t in tits:
        if t.get("link_mov") is not None or t.get("sem_valor") or t.get("historico"):
            continue
        if f_contas and (t.get("conta_id") not in f_contas):
            continue
        if expostas is not None and t.get("conta_id") and t["conta_id"] in cmap and t["conta_id"] not in expostas:
            continue                                # baixa feita numa conta que não é corrente (ex.: Caixa físico)
        if f_emp == "SEM":
            if not t.get("sem_empresa"):
                continue
        elif f_emp and t.get("empresa") != f_emp:
            continue
        baixado = t["status"] == "Baixado"
        data = t.get("baixa_data") if baixado else t.get("data_efetiva")
        if not data:
            continue
        rec = t["tipo"] == "receber"
        c = cmap.get(t.get("conta_id"), {})
        linhas.append({
            "fonte": "baixa" if baixado else "aberto", "mov_id": None, "data": data, "valor": t["valor"] if rec else -t["valor"],
            "conta_id": t.get("conta_id"), "conta": c.get("nome"), "empresa": t.get("empresa"), "arquivado": False,
            "banco_desc": None, "resumo": t["descricao"], "cliente": t["cliente"], "categoria": t.get("categoria"),
            "centro_custos": t.get("centro_custos"),
            "situacao": ("Recebido" if rec else "Pago") if baixado else ("Vencido" if t["status"] == "Vencido" else "Em aberto"),
            "tipo": "receita" if rec else "despesa", "sem_extrato": baixado, "origem": t["origem"], "ref": t["ref"],
            "n": int(t["n"] or 0), "n_vinculos": 0})
    if f_cat:
        linhas = [l for l in linhas if (l.get("categoria") or "") == f_cat]
    if f_cc:
        linhas = [l for l in linhas if (l.get("centro_custos") or "") == f_cc]
    return linhas


def _saldo_antes(con, f_contas, f_emp, antes_de, baixas=None):
    """Saldo das contas filtradas antes de uma data: saldo inicial + movimentações do banco e baixas sem extrato anteriores."""
    tot = 0.0
    baixas = baixas if baixas is not None else baixas_sem_extrato(con)
    f_contas = f_contas or ids_expostas(con)          # 1º/12/2026: sem conta escolhida, só as contas correntes
    ids_ok = {c["id"] for c in con.execute("SELECT * FROM contas_fin") if (not f_contas or c["id"] in f_contas) and (not f_emp or c["empresa"] == f_emp)}
    tot += sum(b["valor"] for b in baixas if b["conta_id"] in ids_ok and b["data"] < antes_de)
    for c in con.execute("SELECT * FROM contas_fin").fetchall():
        if f_contas and c["id"] not in f_contas:
            continue
        if f_emp and c["empresa"] != f_emp:
            continue
        tot += num(c["saldo_inicial"])
        r = con.execute("SELECT COALESCE(SUM(valor),0) FROM extrato_mov WHERE conta_id=? AND data<?", (c["id"], antes_de)).fetchone()
        tot += r[0]
    return round(tot, 2)


def _saldos(con, f_contas, f_emp, de, baixas=None):
    """(saldo antes de `de`, {mov_id ou chave da baixa: saldo após}) somando as contas filtradas."""
    baixas = baixas if baixas is not None else baixas_sem_extrato(con)
    f_contas = f_contas or ids_expostas(con)          # 1º/12/2026: sem conta escolhida, só as contas correntes
    inicial = 0.0
    ids = []
    for c in con.execute("SELECT * FROM contas_fin").fetchall():
        if f_contas and c["id"] not in f_contas:
            continue
        if f_emp and c["empresa"] != f_emp:
            continue
        inicial += num(c["saldo_inicial"])
        ids.append(c["id"])
    if not ids:
        return 0.0, {}
    ev = [(m["data"], 0, m["id"], m["id"], m["valor"]) for m in
          con.execute(f"SELECT id, data, valor FROM extrato_mov WHERE conta_id IN ({','.join('?' * len(ids))}) ORDER BY data, id", ids)]
    ev += [(b["data"], 1, i, b["chave"], b["valor"]) for i, b in enumerate(baixas) if b["conta_id"] in ids]
    ev.sort(key=lambda e: e[:3])
    acc, antes, mapa = round(inicial, 2), None, {}
    for data, _, _, k, v in ev:
        if antes is None and data >= de:
            antes = acc
        acc = round(acc + v, 2)
        mapa[k] = acc
    return (acc if antes is None else antes), mapa


def extrato(con, filtros, hoje=None):
    hoje = hoje or dt.date.today()
    hoje_s = hoje.isoformat()
    de = filtros.get("de") or "0000-01-01"
    ate = filtros.get("ate") or "9999-12-31"
    sit = (filtros.get("situacao") or "todas").lower()
    q = _norm(filtros.get("q"))
    incluir_sem = str(filtros.get("sem_extrato", "1")) not in ("0", "false", "False")
    f_contas = _ids(filtros.get("contas") or filtros.get("conta_id"))
    f_emp = _f_emp(filtros)
    linhas = _linhas(con, filtros, hoje)
    sel = []
    for l in linhas:
        if l["arquivado"] and sit != "arquivado":
            continue
        if not (de <= l["data"] <= ate):
            continue
        if l["sem_extrato"] and not incluir_sem:
            continue
        s = l["situacao"]
        if sit == "recebido" and s != "Recebido":
            continue
        if sit == "pago" and s != "Pago":
            continue
        if sit == "transferido" and s not in ("Transferido", "Aplicação", "Resgate"):
            continue
        if sit == "deposito" and s not in ("Depósito", "Retirada"):
            continue
        if sit == "aberto" and s not in ("Em aberto", "Vencido"):
            continue
        if sit == "nao_conciliado" and s != "Não conciliado":
            continue
        if q and q not in _norm(f'{l["resumo"]} {l["cliente"]} {l["categoria"]} {l["banco_desc"]} {l["valor"]} {l["conta"]}'):
            continue
        sel.append(l)
    sel.sort(key=lambda l: (l["data"], 0 if l["fonte"] == "banco" else 1, l.get("mov_id") or 0))
    saldo_ini, saldos = _saldos(con, f_contas, f_emp, de)
    saldo = saldo_ini
    cards = {"receitas_aberto": 0.0, "receitas_realizadas": 0.0, "despesas_aberto": 0.0, "despesas_realizadas": 0.0}
    for l in sel:
        if l["fonte"] == "banco":
            l["saldo"] = saldos.get(l["mov_id"])
            if l["saldo"] is not None:
                saldo = l["saldo"]
        elif l["fonte"] == "baixa":
            l["saldo"] = saldos.get(f'{l["origem"]}:{l["ref"]}:{l["n"]}')
            if l["saldo"] is not None:
                saldo = l["saldo"]
        v = abs(l["valor"])
        if l["situacao"] in ("Em aberto", "Vencido"):
            cards["receitas_aberto" if l["tipo"] == "receita" else "despesas_aberto"] += v
        elif l["situacao"] in ("Recebido", "Pago"):
            cards["receitas_realizadas" if l["tipo"] == "receita" else "despesas_realizadas"] += v
    cards = {k: round(v, 2) for k, v in cards.items()}
    cards["total_periodo"] = round(cards["receitas_realizadas"] - cards["despesas_realizadas"], 2)
    return {"linhas": sel, "cards": cards, "saldo_inicial": saldo_ini, "saldo_final": saldo, "hoje": hoje_s}


def caixa_realizado(con, de: str, ate: str, empresa: str = "", hoje=None) -> dict:
    """1º/12/2026: o CAIXA DO PERÍODO, conta única para Relatório semanal/mensal, Fluxo de caixa e Análise Controller.
    Recebimentos e pagamentos = o que passou no banco (extrato) + baixas sem extrato, das contas correntes; ficam fora as
    transferências entre contas próprias e a aplicação/resgate de investimento (mostradas à parte).
    nao_conciliado_* = parte do extrato ainda sem título (conta a pagar/receber) ligado."""
    ex = extrato(con, {"de": de, "ate": ate, "empresa": empresa or ""}, hoje)
    t = {"recebimentos": 0.0, "pagamentos": 0.0, "transferencias": 0.0, "aplicacoes": 0.0, "resgates": 0.0,
         "nao_conciliado_recebimentos": 0.0, "nao_conciliado_pagamentos": 0.0, "em_aberto_receitas": 0.0, "em_aberto_despesas": 0.0}
    linhas = []
    for l in ex.get("linhas") or []:
        if l.get("arquivado"):
            continue
        v = float(l.get("valor") or 0)
        if l.get("fonte") not in ("banco", "baixa"):
            if l.get("tipo") not in ("transferencia", "investimento"):
                t["em_aberto_" + ("receitas" if v > 0 else "despesas")] += abs(v)
            continue
        if l.get("tipo") == "transferencia":
            t["transferencias"] += abs(v)
            continue
        if l.get("tipo") == "investimento":
            t["resgates" if v > 0 else "aplicacoes"] += abs(v)
            continue
        t["recebimentos" if v > 0 else "pagamentos"] += abs(v)
        if l.get("fonte") == "banco" and l.get("situacao") == "Não conciliado":
            t["nao_conciliado_" + ("recebimentos" if v > 0 else "pagamentos")] += abs(v)
        linhas.append(l)
    out = {k: round(v, 2) for k, v in t.items()}
    out["resultado"] = round(t["recebimentos"] - t["pagamentos"], 2)
    out["linhas"] = linhas
    return out


def fluxo(con, filtros, hoje=None):
    """Fluxo de caixa no formato Conta Azul: diário (um mês) ou mensal (um ano)."""
    hoje = hoje or dt.date.today()
    modo = "mensal" if (filtros.get("modo") or "").lower().startswith("m") else "diario"
    ano = int(filtros.get("ano") or hoje.year)
    mes = int(filtros.get("mes") or hoje.month)
    previstos = str(filtros.get("previstos", "1")) not in ("0", "false", "False")
    incluir_sem = str(filtros.get("sem_extrato", "1")) in ("1", "true", "True")
    f_contas = _ids(filtros.get("contas") or filtros.get("conta_id"))
    f_emp = _f_emp(filtros)
    if modo == "diario":
        ini = dt.date(ano, mes, 1)
        fim = dt.date(ano, mes, calendar.monthrange(ano, mes)[1])
        chaves = [(ini + dt.timedelta(days=i)).isoformat() for i in range((fim - ini).days + 1)]
        cut = lambda d: d
    else:
        ini, fim = dt.date(ano, 1, 1), dt.date(ano, 12, 31)
        chaves = [f"{ano}-{m:02d}" for m in range(1, 13)]
        cut = lambda d: d[:7]
    P = {k: {"periodo": k, "rec_real": 0.0, "rec_prev": 0.0, "pag_real": 0.0, "pag_prev": 0.0, "transf_ent": 0.0, "transf_sai": 0.0,
             "inv_ent": 0.0, "inv_sai": 0.0} for k in chaves}
    for l in _linhas(con, filtros, hoje):
        if l["arquivado"] or not (ini.isoformat() <= l["data"] <= fim.isoformat()):
            continue
        p = P.get(cut(l["data"]))
        if p is None:
            continue
        if l["fonte"] == "banco":
            if l["tipo"] == "transferencia":
                p["transf_ent" if l["valor"] > 0 else "transf_sai"] += abs(l["valor"])
            elif l["tipo"] == "investimento":         # resgate entra, aplicação sai (não é receita nem despesa)
                p["inv_ent" if l["valor"] > 0 else "inv_sai"] += abs(l["valor"])
            elif l["valor"] > 0:
                p["rec_real"] += l["valor"]
            else:
                p["pag_real"] += -l["valor"]
        elif l["fonte"] == "baixa":
            if incluir_sem:
                p["rec_real" if l["valor"] > 0 else "pag_real"] += abs(l["valor"])
        elif previstos:
            p["rec_prev" if l["valor"] > 0 else "pag_prev"] += abs(l["valor"])
    saldo = _saldo_antes(con, f_contas, f_emp, ini.isoformat())
    saldo_ini = saldo
    out = []
    tot = {"rec": 0.0, "pag": 0.0, "ent": 0.0, "sai": 0.0, "ient": 0.0, "isai": 0.0}
    for k in chaves:
        p = P[k]
        rec, pag = p["rec_real"] + p["rec_prev"], p["pag_real"] + p["pag_prev"]
        saldo = round(saldo + rec - pag + p["transf_ent"] - p["transf_sai"] + p["inv_ent"] - p["inv_sai"], 2)
        out.append({"periodo": k, "recebimentos": round(rec, 2), "pagamentos": round(pag, 2),
                    "recebimentos_previstos": round(p["rec_prev"], 2), "pagamentos_previstos": round(p["pag_prev"], 2),
                    "transf_entrada": round(p["transf_ent"], 2), "transf_saida": round(p["transf_sai"], 2),
                    "invest_entrada": round(p["inv_ent"], 2), "invest_saida": round(p["inv_sai"], 2), "saldo_final": saldo})
        tot["rec"] += rec; tot["pag"] += pag; tot["ent"] += p["transf_ent"]; tot["sai"] += p["transf_sai"]
        tot["ient"] += p["inv_ent"]; tot["isai"] += p["inv_sai"]
    return {"modo": modo, "ano": ano, "mes": mes, "saldo_inicial": saldo_ini, "linhas": out, "previstos": previstos,
            "totais": {"recebimentos": round(tot["rec"], 2), "pagamentos": round(tot["pag"], 2),
                       "transf_entrada": round(tot["ent"], 2), "transf_saida": round(tot["sai"], 2),
                       "invest_entrada": round(tot["ient"], 2), "invest_saida": round(tot["isai"], 2), "saldo_final": saldo},
            "hoje": hoje.isoformat()}
