"""Controle financeiro do estoque – painel (só leitura): dinheiro parado no estoque e sua evolução, compras do mês e
teto, giro e cobertura, itens parados, perdas e faltas de contagem, e o resumo das pendências.
Separado do estoque_fin.py em 16/11/2026 sem mudar comportamento; o estoque_fin.py continua oferecendo estes nomes."""
from __future__ import annotations

import datetime as dt

from . import estoque
from .util import num
from .estoque_fin_teto import MOTIVOS, _fora, _mes, config, liberacoes, teto
from .estoque_fin_pendencias import pendencias


# ------------------------------------------------------------------ painel do controle
def _fim_mes(a, m):
    return (dt.date(a + (m == 12), m % 12 + 1, 1) - dt.timedelta(days=1))


def _meses(hoje, n):
    out, a, m = [], hoje.year, hoje.month
    for _ in range(n):
        out.append((a, m))
        a, m = (a - 1, 12) if m == 1 else (a, m - 1)
    return out[::-1]


def painel(con, mes=None, hoje=None) -> dict:
    hoje = hoje or dt.date.today()
    mes = _mes(mes, hoje)
    its = estoque.itens(con)
    por_id = {i["id"]: i for i in its}
    fora_cons = estoque._centros_fora_consumo(con)                      # ajuste de inventário e perdas não são consumo
    cid_aj, cid_pd = estoque._centro_ajuste(con), estoque._centro_perdas(con)

    ent = [dict(r) for r in con.execute("SELECT item_id, data, qtd, preco_unit, fornecedor, nf FROM estoque_entradas ORDER BY data, id")]
    sai = [dict(r) for r in con.execute("SELECT id, item_id, data, qtd, valor, custo_unit, centro_id, vinc_tab, motivo, quem, obs FROM estoque_saidas ORDER BY data, id")]
    dev = [dict(r) for r in con.execute("SELECT s.item_id, d.data, d.qtd, s.custo_unit, s.centro_id FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id")]

    # 1) dinheiro no estoque
    total = round(sum(i["valor"] for i in its), 2)
    # 4/12/2026: ferramenta e uso interno ficam fora do giro, da cobertura e do capital parado (total à parte)
    de_giro = {i["id"] for i in its if estoque.de_giro(i)}
    total_giro = round(sum(i["valor"] for i in its if i["id"] in de_giro), 2)
    cat, forn_item = {}, {}
    for e in ent:
        if not _fora(e["fornecedor"]) and e["fornecedor"]:
            forn_item[e["item_id"]] = e["fornecedor"]
    por_forn = {}
    for i in its:
        c = cat.setdefault(i["categoria"] or "SEM CATEGORIA", {"nome": i["categoria"] or "SEM CATEGORIA", "itens": 0, "valor": 0.0})
        c["itens"] += 1
        c["valor"] = round(c["valor"] + i["valor"], 2)
        if i["valor"] > 0:
            f = por_forn.setdefault(forn_item.get(i["id"]) or "(sem compra registrada)", {"nome": forn_item.get(i["id"]) or "(sem compra registrada)", "itens": 0, "valor": 0.0})
            f["itens"] += 1
            f["valor"] = round(f["valor"] + i["valor"], 2)
    ent_item = {}
    for e in ent:
        ent_item.setdefault(e["item_id"], []).append((e["data"], num(e["qtd"]), num(e["preco_unit"])))
    datas_mov = [x["data"] for x in ent + sai if x["data"]]
    primeiro = min(datas_mov)[:7] if datas_mov else hoje.strftime("%Y-%m")
    evol = []
    for a, m in _meses(hoje, 12):
        ym = f"{a}-{m:02d}"
        if ym < primeiro:
            continue
        lim = min(_fim_mes(a, m), hoje).isoformat()
        q = {i["id"]: num(i["saldo_inicial"]) for i in its}
        for e in ent:
            if e["data"] <= lim:
                q[e["item_id"]] = q.get(e["item_id"], 0) + num(e["qtd"])
        for s in sai:
            if s["data"] <= lim:
                q[s["item_id"]] = q.get(s["item_id"], 0) - num(s["qtd"])
        for d in dev:
            if d["data"] <= lim:
                q[d["item_id"]] = q.get(d["item_id"], 0) + num(d["qtd"])
        vi = {i["id"]: max(q.get(i["id"], 0), 0) * estoque._custo_no_dia(i, ent_item.get(i["id"], []), lim) for i in its}
        evol.append({"mes": ym, "valor": round(sum(vi.values()), 2), "giro": round(sum(v for k, v in vi.items() if k in de_giro), 2)})
    valor = {"total": total, "itens": sum(1 for i in its if i["saldo"] > 0), "evolucao": evol,
             "categorias": sorted(cat.values(), key=lambda x: -x["valor"]), "fornecedores": sorted(por_forn.values(), key=lambda x: -x["valor"]),
             "maiores": [{"id": i["id"], "nome": i["nome"], "saldo": i["saldo"], "custo_medio": i["custo_medio"], "valor": i["valor"]}
                         for i in sorted(its, key=lambda x: -x["valor"])[:15] if i["valor"] > 0],
             "variacao": round(evol[-1]["valor"] - evol[-2]["valor"], 2) if len(evol) > 1 else None}

    # 2) compras do mês
    cf, notas = {}, {}
    for e in ent:
        if e["data"][:7] == mes and not _fora(e["fornecedor"]):
            v = num(e["qtd"]) * num(e["preco_unit"])
            f = cf.setdefault(e["fornecedor"] or "(sem fornecedor)", {"nome": e["fornecedor"] or "(sem fornecedor)", "valor": 0.0, "notas": set()})
            f["valor"] = round(f["valor"] + v, 2)
            f["notas"].add(e["nf"] or e["data"])
    serie = []
    for a, m in _meses(dt.date(int(mes[:4]), int(mes[5:]), 1), 6):
        ym = f"{a}-{m:02d}"
        serie.append({"mes": ym, "compras": round(sum(num(e["qtd"]) * num(e["preco_unit"]) for e in ent if e["data"][:7] == ym and not _fora(e["fornecedor"])), 2),
                      "saidas": round(sum(num(s["valor"]) for s in sai if s["data"][:7] == ym and s["centro_id"] not in fora_cons)
                                      - sum(num(d["qtd"]) * num(d["custo_unit"]) for d in dev if d["data"][:7] == ym), 2)})
    sit = teto(con, mes, hoje=hoje)
    excesso = [{"id": i["id"], "nome": i["nome"], "saldo": i["saldo"], "maximo": i["maximo"], "valor": round((i["saldo"] - num(i["maximo"])) * i["custo_medio"], 2)}
               for i in its if i["acima_max"]]
    compras = {"mes": mes, "total": sit["compras"], "teto": sit, "serie": serie, "liberacoes": liberacoes(con, mes),
               "fornecedores": sorted(({"nome": f["nome"], "valor": f["valor"], "notas": len(f["notas"])} for f in cf.values()), key=lambda x: -x["valor"]),
               "excesso": {"itens": len(excesso), "valor": round(sum(x["valor"] for x in excesso), 2), "lista": sorted(excesso, key=lambda x: -x["valor"])[:30]}}

    # 3) giro e cobertura (consumo dos últimos 90 dias) e 4) parado
    lim90 = (hoje - dt.timedelta(days=90)).isoformat()
    cons_v, cons_item, ult_s, ult_e = 0.0, {}, {}, {}
    for s in sai:
        if s["centro_id"] in fora_cons or s["item_id"] not in de_giro:
            continue
        if s["data"] >= lim90:
            cons_v += num(s["valor"])
            cons_item[s["item_id"]] = cons_item.get(s["item_id"], 0.0) + num(s["valor"])
        ult_s[s["item_id"]] = max(ult_s.get(s["item_id"], ""), s["data"])
    for d in dev:
        if d["centro_id"] not in fora_cons and d["item_id"] in de_giro and d["data"] >= lim90:
            cons_v -= num(d["qtd"]) * num(d["custo_unit"])
            cons_item[d["item_id"]] = cons_item.get(d["item_id"], 0.0) - num(d["qtd"]) * num(d["custo_unit"])
    for e in ent:
        ult_e[e["item_id"]] = max(ult_e.get(e["item_id"], ""), e["data"])
    medio = sum(x["giro"] for x in evol[-3:]) / len(evol[-3:]) if evol else total_giro
    giro_ano = round(cons_v * 365 / 90 / medio, 2) if medio > 0 else None
    cob = round(total_giro / (cons_v / 90)) if cons_v > 0 else None
    lentos = []
    for i in its:
        if i["valor"] <= 0 or i["id"] not in de_giro:
            continue
        c = cons_item.get(i["id"], 0.0)
        lentos.append({"id": i["id"], "nome": i["nome"], "valor": i["valor"], "consumo_90d": round(c, 2),
                       "cobertura_dias": round(i["valor"] / (c / 90)) if c > 0 else None})
    lentos.sort(key=lambda x: (x["cobertura_dias"] is not None, -(x["cobertura_dias"] or 0), -x["valor"]))
    giro = {"consumo_90d": round(cons_v, 2), "consumo_mes": round(cons_v / 3, 2), "estoque_medio": round(medio, 2), "giro_ano": giro_ano,
            "cobertura_dias": cob, "permanencia_dias": round(365 / giro_ano) if giro_ano else None,
            "lentos": [x for x in lentos if x["cobertura_dias"] is None or x["cobertura_dias"] > 180][:40],
            "fora_giro": {"itens": sum(1 for i in its if i["id"] not in de_giro and i["valor"] > 0),
                          "valor": round(total - total_giro, 2), "material": total_giro}}

    faixas = {"30": {"rotulo": "30 a 59 dias", "itens": 0, "valor": 0.0}, "60": {"rotulo": "60 a 89 dias", "itens": 0, "valor": 0.0},
              "90": {"rotulo": "90 dias ou mais", "itens": 0, "valor": 0.0}}
    par = []
    for i in its:
        if i["valor"] <= 0 or i["id"] not in de_giro:
            continue
        ref = ult_s.get(i["id"]) or ult_e.get(i["id"])
        dias = (hoje - dt.date.fromisoformat(ref)).days if ref else None
        if dias is not None and dias < 30:
            continue
        fx = "90" if dias is None or dias >= 90 else ("60" if dias >= 60 else "30")
        faixas[fx]["itens"] += 1
        faixas[fx]["valor"] = round(faixas[fx]["valor"] + i["valor"], 2)
        par.append({"id": i["id"], "nome": i["nome"], "categoria": i["categoria"], "saldo": i["saldo"], "valor": i["valor"], "dias": dias, "faixa": fx,
                    "ultima_saida": ult_s.get(i["id"]), "ultima_entrada": ult_e.get(i["id"]), "nunca_saiu": i["id"] not in ult_s})
    par.sort(key=lambda x: -x["valor"])
    parado = {"total": round(sum(f["valor"] for f in faixas.values()), 2), "itens": len(par), "faixas": faixas, "lista": par[:80],
              "pct": round(sum(f["valor"] for f in faixas.values()) / total_giro * 100, 1) if total_giro > 0 else None}

    # 5) perdas e divergências (mês escolhido e acumulado do ano)
    ano = mes[:4]

    def _perdas(pref):
        linhas, mot, faltas, sobras, mov = [], {}, 0.0, 0.0, 0.0
        for s in sai:
            if not s["data"].startswith(pref):
                continue
            if s["centro_id"] == cid_pd and cid_pd:
                m = s["motivo"] or "Sem motivo"
                mot[m] = round(mot.get(m, 0.0) + num(s["valor"]), 2)
                linhas.append({"data": s["data"], "item": por_id.get(s["item_id"], {}).get("nome"), "qtd": s["qtd"], "valor": round(num(s["valor"]), 2),
                               "tipo": m, "quem": s["quem"], "obs": s["obs"]})
            elif s["centro_id"] == cid_aj and cid_aj:
                faltas += num(s["valor"])
                linhas.append({"data": s["data"], "item": por_id.get(s["item_id"], {}).get("nome"), "qtd": s["qtd"], "valor": round(num(s["valor"]), 2),
                               "tipo": "Falta na contagem", "quem": s["quem"], "obs": s["obs"]})
            else:
                mov += num(s["valor"])
        for e in ent:
            if e["data"].startswith(pref) and estoque._norm(e["fornecedor"]) == estoque._norm(estoque.AJUSTE):
                v = num(e["qtd"]) * num(e["preco_unit"])
                sobras += v
                linhas.append({"data": e["data"], "item": por_id.get(e["item_id"], {}).get("nome"), "qtd": e["qtd"], "valor": round(-v, 2),
                               "tipo": "Sobra na contagem", "quem": None, "obs": None})
        perdas = round(sum(mot.values()), 2)
        liq = round(perdas + faltas - sobras, 2)
        return {"perdas": perdas, "motivos": mot, "faltas": round(faltas, 2), "sobras": round(sobras, 2), "liquido": liq, "movimentado": round(mov, 2),
                "pct": round((perdas + faltas) / mov * 100, 2) if mov > 0 else None, "linhas": sorted(linhas, key=lambda x: x["data"], reverse=True)[:60]}

    pend = pendencias(con, hoje)
    return {"mes": mes, "hoje": hoje.isoformat(), "config": config(con, hoje), "valor": valor, "compras": compras, "giro": giro, "parado": parado,
            "perdas": {"mes": _perdas(mes), "ano": {k: v for k, v in _perdas(ano).items() if k != "linhas"}, "negativos": pend["negativos"]},
            "pendencias": pend, "motivos": MOTIVOS}
