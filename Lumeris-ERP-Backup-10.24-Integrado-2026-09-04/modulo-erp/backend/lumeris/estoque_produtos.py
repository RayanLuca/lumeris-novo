"""Bloco Estoque – Produtos (4/12/2026): ficha do produto (compras por fornecedor, último preço, NCM do cadastro fiscal)
e a curva ABC das saídas para projetos de instalação e de manutenção.

Curva ABC: só produtos do tipo MATERIAL (ferramenta e uso interno não giram como estoque de obra). Conta as retiradas
ligadas a um projeto de instalação ou manutenção e as do centro "Projetos antigos" (retiradas de obras antigas sem
cadastro), já descontadas as devoluções. Classes pelo acumulado: A até 80%, B até 95%, C o resto. Calculada por valor e
por quantidade; a tela escolhe qual mostrar.
"""
from __future__ import annotations

import datetime as dt
import json

from .estoque_base import FORA_FORNECEDOR, _norm, de_giro, itens
from .util import num

PROJETOS_ANTIGOS = "PROJETOS ANTIGOS"


def detalhe(con, iid):
    its = {i["id"]: i for i in itens(con)}
    it = its.get(iid)
    if not it:
        raise ValueError("Produto não encontrado.")
    from . import estoque_fornecedores as ef
    compras, por_forn = [], {}
    for e in con.execute("SELECT data, fornecedor, nf, qtd, preco_unit, origem FROM estoque_entradas WHERE item_id=? ORDER BY data DESC, id DESC", (iid,)):
        compras.append(dict(e))
        if _norm(e["fornecedor"]) in FORA_FORNECEDOR or ef._nome_fora(e["fornecedor"]):
            continue
        k = e["fornecedor"] or "(sem fornecedor)"
        x = por_forn.setdefault(_norm(k), {"fornecedor": k, "fornecedor_id": ef.fornecedor_do_nome(con, k), "compras": 0, "qtd": 0.0,
                                           "valor": 0.0, "ultima": e["data"], "ultimo_preco": num(e["preco_unit"]), "menor_preco": None})
        x["compras"] += 1
        x["qtd"] += num(e["qtd"])
        x["valor"] = round(x["valor"] + num(e["qtd"]) * num(e["preco_unit"]), 2)
        p = num(e["preco_unit"])
        if p > 0 and (x["menor_preco"] is None or p < x["menor_preco"]):
            x["menor_preco"] = p
    ult = next((c for c in compras if not ef._nome_fora(c["fornecedor"])), None)
    fp = con.execute("SELECT dados FROM fiscal_produtos WHERE item_id=?", (iid,)).fetchone()
    fiscal = {}
    if fp and fp["dados"]:
        try:
            fiscal = json.loads(fp["dados"]) or {}
        except ValueError:
            fiscal = {}
    pref = con.execute("SELECT id, nome, cnpj FROM estoque_fornecedores WHERE id=?", (it["fornecedor_id"],)).fetchone() if it.get("fornecedor_id") else None
    saidas = con.execute("SELECT COUNT(*) n, MAX(data) ult FROM estoque_saidas WHERE item_id=?", (iid,)).fetchone()
    return {**it, "compras": compras[:60], "por_fornecedor": sorted(por_forn.values(), key=lambda x: x["ultima"] or "", reverse=True),
            "ultimo_preco": num(ult["preco_unit"]) if ult else None, "ultima_compra": ult["data"] if ult else None,
            "ultimo_fornecedor": ult["fornecedor"] if ult else None,
            "ncm": fiscal.get("ncm"), "fiscal_descricao": fiscal.get("descricao"), "fornecedor": dict(pref) if pref else None,
            "retiradas": saidas["n"], "ultima_saida": saidas["ult"]}


def curva_abc(con, de=None, ate=None, hoje=None):
    hoje = hoje or dt.date.today()
    ate = ate or hoje.isoformat()
    de = de or (hoje - dt.timedelta(days=182)).isoformat()
    its = {i["id"]: i for i in itens(con) if i["ativo"] != 0 or i["saldo"] > 0}
    antigos = {r["id"] for r in con.execute("SELECT id, nome FROM estoque_centros") if _norm(r["nome"]) == PROJETOS_ANTIGOS}
    mov = {}
    for s in con.execute("SELECT s.item_id, s.qtd, s.valor, s.vinc_tab, s.centro_id, "
                         "COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id),0) dev, s.custo_unit "
                         "FROM estoque_saidas s WHERE s.data>=? AND s.data<=?", (de, ate)):
        if s["vinc_tab"] not in ("instalacao", "manutencao") and s["centro_id"] not in antigos:
            continue
        it = its.get(s["item_id"])
        if not it or not de_giro(it):
            continue
        x = mov.setdefault(s["item_id"], {"qtd": 0.0, "valor": 0.0, "retiradas": 0, "inst": 0.0, "manut": 0.0})
        q = num(s["qtd"]) - num(s["dev"])
        v = num(s["valor"]) - num(s["dev"]) * num(s["custo_unit"])
        x["qtd"] += q
        x["valor"] += v
        x["retiradas"] += 1
        x["manut" if s["vinc_tab"] == "manutencao" else "inst"] += v
    dias = max((dt.date.fromisoformat(ate) - dt.date.fromisoformat(de)).days + 1, 1)
    linhas = []
    for iid, x in mov.items():
        it = its[iid]
        if x["qtd"] <= 0 and x["valor"] <= 0:
            continue
        diario = x["qtd"] / dias
        linhas.append({"id": iid, "codigo": it["codigo"], "nome": it["nome"], "categoria": it["categoria"], "unidade": it.get("unidade"),
                       "qtd": round(x["qtd"], 3), "valor": round(x["valor"], 2), "retiradas": x["retiradas"],
                       "instalacao": round(x["inst"], 2), "manutencao": round(x["manut"], 2),
                       "saldo": it["saldo"], "valor_estoque": it["valor"],
                       "cobertura_dias": round(it["saldo"] / diario) if diario > 0 and it["saldo"] > 0 else (0 if diario > 0 else None)})

    def classificar(campo):
        tot = sum(max(l[campo], 0) for l in linhas) or 1
        acum = 0.0
        for l in sorted(linhas, key=lambda l: -l[campo]):
            antes = acum
            acum += max(l[campo], 0)
            l["classe_" + campo] = "A" if antes / tot < 0.80 else ("B" if antes / tot < 0.95 else "C")
            l["pct_" + campo] = round(max(l[campo], 0) / tot * 100, 2)
            l["acum_" + campo] = round(acum / tot * 100, 2)
    classificar("valor")
    classificar("qtd")
    resumo = {}
    for campo in ("valor", "qtd"):
        r = {c: {"itens": 0, "valor": 0.0, "qtd": 0.0, "estoque": 0.0} for c in "ABC"}
        for l in linhas:
            c = r[l["classe_" + campo]]
            c["itens"] += 1
            c["valor"] = round(c["valor"] + l["valor"], 2)
            c["qtd"] = round(c["qtd"] + l["qtd"], 3)
            c["estoque"] = round(c["estoque"] + l["valor_estoque"], 2)
        resumo[campo] = r
    parados = [{"id": i["id"], "codigo": i["codigo"], "nome": i["nome"], "categoria": i["categoria"], "saldo": i["saldo"], "valor": i["valor"]}
               for i in its.values() if de_giro(i) and i["valor"] > 0 and i["id"] not in mov]
    parados.sort(key=lambda x: -x["valor"])
    fora = {}
    for i in its.values():
        if not de_giro(i) and i["valor"] > 0:
            f = fora.setdefault(i["tipo"], {"tipo": i["tipo"], "itens": 0, "valor": 0.0})
            f["itens"] += 1
            f["valor"] = round(f["valor"] + i["valor"], 2)
    return {"de": de, "ate": ate, "dias": dias, "linhas": sorted(linhas, key=lambda l: -l["valor"]), "resumo": resumo,
            "total_valor": round(sum(l["valor"] for l in linhas), 2), "total_qtd": round(sum(l["qtd"] for l in linhas), 3),
            "parados": parados, "parados_valor": round(sum(p["valor"] for p in parados), 2),
            "fora_giro": sorted(fora.values(), key=lambda x: -x["valor"])}
