"""Bloco Estoque – relatórios (só leitura): reposição automática (consumo médio, cobertura em dias, quanto comprar),
saídas para centros internos (para a DRE) e o valor requisitado por mês (para os KPIs).
Separado do estoque.py em 16/11/2026 sem mudar comportamento; o estoque.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt

from .util import num
from .estoque_base import DIAS_ALERTA, DIAS_CONSUMO, DIAS_MAX, DIAS_MIN, FORA_FORNECEDOR, _norm, itens
from .estoque_destinos import _centros_fora_consumo


def reposicao(con, hoje=None):
    """Lista de compras: consumo médio mensal dos últimos 90 dias, dias de cobertura do saldo e quantidade a comprar
    (até o máximo; sem máximo cadastrado, 60 dias de consumo). Entra quem está abaixo do mínimo ou com menos de
    30 dias de saldo. Traz também mínimo/máximo sugeridos para itens com consumo e sem mínimo."""
    import math
    hoje = hoje or dt.date.today()
    lim = (hoje - dt.timedelta(days=DIAS_CONSUMO)).isoformat()
    fora = _centros_fora_consumo(con)
    cons, ult_s = {}, {}
    for s in con.execute("SELECT s.item_id, s.data, s.qtd, s.centro_id, COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id),0) dev "
                         "FROM estoque_saidas s"):
        if s["centro_id"] in fora:
            continue                                   # ajuste de contagem e perda não são consumo
        if s["data"] >= lim:
            cons[s["item_id"]] = cons.get(s["item_id"], 0.0) + num(s["qtd"]) - num(s["dev"])
        if s["data"] > ult_s.get(s["item_id"], ""):
            ult_s[s["item_id"]] = s["data"]
    ult_c = {}
    for e in con.execute("SELECT item_id, data, fornecedor, preco_unit FROM estoque_entradas ORDER BY data, id"):
        if _norm(e["fornecedor"]) not in FORA_FORNECEDOR:
            ult_c[e["item_id"]] = (e["data"], e["fornecedor"], num(e["preco_unit"]))
    comprar, sugestoes, parados = [], [], []
    for i in itens(con):
        if i["ativo"] == 0:
            continue
        mes = cons.get(i["id"], 0.0) / (DIAS_CONSUMO / 30)
        saldo, mn, mx = i["saldo"], num(i["minimo"]), num(i["maximo"])
        cob = None if mes <= 0 else (round(saldo / (mes / 30)) if saldo > 0 else 0)
        uc = ult_c.get(i["id"])
        preco = uc[2] if uc and uc[2] > 0 else num(i["custo_medio"])
        base = {"id": i["id"], "codigo": i["codigo"], "nome": i["nome"], "categoria": i["categoria"], "saldo": saldo, "minimo": mn, "maximo": mx,
                "consumo_mes": round(mes, 2), "cobertura_dias": cob, "ultima_saida": ult_s.get(i["id"]), "fornecedor": uc[1] if uc else None,
                "ultima_compra": uc[0] if uc else None, "preco": round(preco, 4), "custo_medio": i["custo_medio"], "valor": i["valor"]}
        if (mn > 0 and saldo < mn) or (cob is not None and cob < DIAS_ALERTA):
            alvo = mx if mx > 0 else math.ceil(mes * DIAS_MAX / 30)
            qtd = max(math.ceil(alvo - max(saldo, 0)), 0)
            if qtd > 0:
                comprar.append({**base, "comprar": qtd, "total": round(qtd * preco, 2),
                                "motivo": "abaixo do mínimo" if (mn > 0 and saldo < mn) else f"saldo para {cob} dia(s)"})
        if mes > 0 and (mn <= 0 or mx <= 0):
            sugestoes.append({**base, "min_sugerido": mn if mn > 0 else max(math.ceil(mes * DIAS_MIN / 30), 1),
                              "max_sugerido": mx if mx > 0 else max(math.ceil(mes * DIAS_MAX / 30), 1)})
        if saldo > 0 and (ult_s.get(i["id"]) or "") < lim:
            parados.append(base)
    comprar.sort(key=lambda x: -x["total"])
    sugestoes.sort(key=lambda x: -(x["consumo_mes"] * num(x["custo_medio"])))
    parados.sort(key=lambda x: -x["valor"])
    return {"comprar": comprar, "sugestoes": sugestoes, "parados": parados,
            "regras": {"consumo_dias": DIAS_CONSUMO, "min_dias": DIAS_MIN, "max_dias": DIAS_MAX, "alerta_dias": DIAS_ALERTA},
            "total": round(sum(x["total"] for x in comprar), 2), "parados_valor": round(sum(x["valor"] for x in parados), 2)}


# ------------------------------------------------------------------ integração com DRE e KPIs
def saidas_internas(con):
    """Requisições para centros internos (Uniforme, EPI, Ferramentas…): entram na DRE no mês da retirada;
    devoluções entram negativas no mês da devolução."""
    # 4/12/2026: retirada de uso interno grava a própria linha da DRE e o centro de custo (sem centro do estoque)
    cod, emp, nome = "COALESCE(s.codigo_dre, c.codigo_dre)", "COALESCE(s.empresa, c.empresa)", "COALESCE(c.nome, s.centro_custos)"
    out = [dict(r) for r in con.execute(
        f"SELECT s.id, s.data, s.valor, {cod} codigo, {emp} empresa, {nome} centro FROM estoque_saidas s LEFT JOIN estoque_centros c ON c.id=s.centro_id "
        f"WHERE {cod} IS NOT NULL AND s.valor IS NOT NULL")]
    out += [dict(r) for r in con.execute(
        f"SELECT s.id, d.data, -d.qtd * COALESCE(s.custo_unit, 0) valor, {cod} codigo, {emp} empresa, {nome} || ' (devolução)' centro FROM estoque_devolucoes d "
        f"JOIN estoque_saidas s ON s.id=d.saida_id LEFT JOIN estoque_centros c ON c.id=s.centro_id WHERE {cod} IS NOT NULL")]
    return out


def requisicao_por_mes(con):
    """{(ano, mes): valor} de todas as requisições; meses sem saída depois da primeira = 0 (até o mês atual)."""
    out = {}
    for r in con.execute("SELECT substr(data,1,7) ym, SUM(valor) v FROM estoque_saidas GROUP BY ym"):
        if r["ym"]:
            out[(int(r["ym"][:4]), int(r["ym"][5:7]))] = round(num(r["v"]), 2)
    for r in con.execute("SELECT substr(d.data,1,7) ym, SUM(d.qtd * COALESCE(s.custo_unit,0)) v FROM estoque_devolucoes d "
                         "JOIN estoque_saidas s ON s.id=d.saida_id GROUP BY ym"):
        if r["ym"]:
            k = (int(r["ym"][:4]), int(r["ym"][5:7]))
            out[k] = round(out.get(k, 0.0) - num(r["v"]), 2)
    if out:
        a, m = min(out)
        hoje = dt.date.today()
        while (a, m) <= (hoje.year, hoje.month):
            out.setdefault((a, m), 0.0)
            a, m = (a + 1, 1) if m == 12 else (a, m + 1)
    return out
