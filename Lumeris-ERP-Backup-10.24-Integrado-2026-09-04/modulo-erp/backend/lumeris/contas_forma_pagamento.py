"""Contas a pagar e a receber – aba "Forma de pagamento" do cadastro do projeto (instalação, manutenção, seguros e
contínua): ler a programação completa de recebimento e gravar o que veio da aba (parcelas conciliadas no banco não
mudam de valor nem de situação).
Separado do contas.py em 16/11/2026 sem mudar comportamento; o contas.py continua oferecendo todos estes nomes."""
from __future__ import annotations

from . import db, projetos
from .util import num
from .contas_base import FORMAS, FP_ORIGENS, _data_ok, _rotulos


def _fp_projeto(con, origem, ref):
    if origem not in FP_ORIGENS:
        raise ValueError("Cadastro sem forma de pagamento por parcelas.")
    r = con.execute(f"SELECT * FROM {origem} WHERE id=?", (int(ref),)).fetchone()
    if not r:
        raise ValueError("Cadastro não encontrado.")
    r = dict(r)
    venda = num(r.get("valor") if origem == "seguros" else r.get("venda_valor"))
    antigo = num(r.get("recebido")) if origem == "seguros" else projetos.recebido_base(origem, r)
    return r, venda, antigo


def forma_pagamento(con, origem, ref):
    """Programação completa de recebimento de um cadastro: entrada e parcelas (recebidas ou não), com forma, conta e
    vencimento. É a mesma lista que aparece em Contas a receber."""
    cmap = {r["id"]: r["nome"] for r in con.execute("SELECT id, nome FROM contas_fin ORDER BY ordem, id")}
    contas_lista = [{"id": i, "nome": n} for i, n in cmap.items()]
    if origem == "continua":
        pl = con.execute("SELECT forma, conta_id FROM contas_plano WHERE origem='continua' AND ref=?", (str(ref),)).fetchone()
        return {"origem": origem, "forma": pl["forma"] if pl else None, "conta_id": pl["conta_id"] if pl else None,
                "contas": contas_lista, "formas": FORMAS}
    _, venda, antigo = _fp_projeto(con, origem, ref)
    rows = [dict(x) for x in con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=?", (origem, str(ref)))]
    links = {int(x["n"] or 0) for x in con.execute("SELECT n FROM conc_link WHERE origem=? AND ref=?", (origem, str(ref)))}
    ordem, nomes = _rotulos(rows)
    lista = []
    for x, nome in zip(ordem, nomes):
        cid = x.get("conta_id")
        lista.append({
            "n": x["n"], "rotulo": nome, "tipo": x.get("tipo") or "parcela", "data_prevista": x.get("data_prevista"),
            "valor": round(num(x.get("valor")), 2), "forma": x.get("forma"), "conta_id": cid,
            "banco": cmap.get(cid) or x.get("banco"), "antecipado": bool(x.get("antecipado")), "vezes": x.get("vezes"),
            "baixa_data": x.get("baixa_data"), "baixa_valor": x.get("baixa_valor"),
            "desconto": num(x.get("desconto")), "juros": num(x.get("juros")), "multa": num(x.get("multa")),
            "conciliada": int(x["n"]) in links, "obs": x.get("obs")})
    recebido = sum(num(x["baixa_valor"] if x["baixa_valor"] is not None else x["valor"]) for x in lista if x["baixa_data"])
    aberto = sum(x["valor"] for x in lista if not x["baixa_data"])
    return {"origem": origem, "ref": ref, "venda": round(venda, 2), "parcelas": lista, "contas": contas_lista, "formas": FORMAS,
            "recebido_antigo": round(antigo, 2), "recebido": round(recebido + antigo, 2), "programado_aberto": round(aberto, 2),
            "nao_programado": round(venda - antigo - recebido - aberto, 2)}


def salvar_forma_pagamento(con, origem, ref, d: dict):
    """Grava a programação vinda da aba Forma de pagamento. Parcelas conciliadas no banco não mudam de valor nem de
    situação (desfaça a conciliação antes); as demais podem ser alteradas, recebidas, reabertas ou excluídas."""
    from .contas import salvar_plano          # aqui dentro: o contas.py importa este arquivo
    if origem == "continua":
        salvar_plano(con, "continua", ref, {"forma": d.get("forma"), "conta_id": d.get("conta_id")})
        return forma_pagamento(con, origem, ref)
    _, venda, antigo = _fp_projeto(con, origem, ref)
    itens_novos = d.get("parcelas") or []
    atuais = {int(x["n"]): dict(x) for x in con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=?", (origem, str(ref)))}
    links = {int(x["n"] or 0) for x in con.execute("SELECT n FROM conc_link WHERE origem=? AND ref=?", (origem, str(ref)))}
    validas, total = [], 0.0
    for i, x in enumerate(itens_novos, 1):
        nome = "Entrada" if x.get("tipo") == "entrada" else f"Parcela {i}"
        v = round(num(x.get("valor")), 2)
        if v <= 0:
            raise ValueError(f"{nome}: informe o valor.")
        dp = _data_ok(x.get("data_prevista"), f"{nome}: vencimento")
        if not dp:
            raise ValueError(f"{nome}: informe o vencimento.")
        bd = _data_ok(x.get("baixa_data"), f"{nome}: data do recebimento")
        bv = round(num(x.get("baixa_valor")), 2) if bd and num(x.get("baixa_valor")) > 0 else (v if bd else None)
        cid = x.get("conta_id")
        cid = int(cid) if cid not in (None, "") else None
        n = int(x["n"]) if str(x.get("n") or "").isdigit() and int(x["n"]) in atuais else None
        if n is not None and n in links:
            a = atuais[n]
            if abs(num(a["valor"]) - v) > 0.004 or (a["baixa_data"] or None) != bd:
                raise ValueError(f"{nome} está conciliada no banco: desfaça a conciliação para mudar valor ou recebimento.")
        vezes = x.get("vezes")
        vezes = int(vezes) if str(vezes or "").isdigit() and int(vezes) > 1 else None
        validas.append({"n": n, "tipo": "entrada" if x.get("tipo") == "entrada" else "parcela", "data_prevista": dp, "valor": v,
                        "forma": (x.get("forma") or "").strip() or None, "conta_id": cid,
                        "antecipado": 1 if x.get("antecipado") else None, "vezes": vezes,
                        "baixa_data": bd, "baixa_valor": bv, "obs": (x.get("obs") or "").strip() or None})
        total += bv if bd else v
    if total + antigo > venda + 0.01:
        fmt = lambda z: f"R$ {z:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
        raise ValueError(f"A soma da entrada e das parcelas ({fmt(total + antigo)}) passa do valor da venda ({fmt(venda)}).")
    manter = {x["n"] for x in validas if x["n"] is not None}
    removidas = [n for n in atuais if n not in manter]
    if any(n in links for n in removidas):
        raise ValueError("Uma parcela conciliada no banco foi removida: desfaça a conciliação antes de excluí-la.")
    with db.WRITE_LOCK:
        for n in removidas:
            con.execute("DELETE FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", (origem, str(ref), n))
        mx = con.execute("SELECT MAX(n) FROM (SELECT n FROM contas_parcelas WHERE origem=? AND ref=? UNION ALL "
                         "SELECT n FROM conc_link WHERE origem=? AND ref=? UNION ALL SELECT n FROM contas_ajustes WHERE origem=? AND ref=?)",
                         (origem, str(ref)) * 3).fetchone()[0] or 0
        mx = max(mx, max(atuais) if atuais else 0)
        for x in validas:
            vals = (x["data_prevista"], x["valor"], x["forma"], x["conta_id"], x["tipo"], x["antecipado"], x["vezes"],
                    x["baixa_data"], x["baixa_valor"], x["obs"])
            if x["n"] is not None:
                con.execute("UPDATE contas_parcelas SET data_prevista=?, valor=?, forma=?, conta_id=?, tipo=?, antecipado=?, vezes=?, "
                            "baixa_data=?, baixa_valor=?, obs=? WHERE origem=? AND ref=? AND n=?", vals + (origem, str(ref), x["n"]))
            else:
                mx += 1
                con.execute("INSERT INTO contas_parcelas (data_prevista, valor, forma, conta_id, tipo, antecipado, vezes, baixa_data, "
                            "baixa_valor, obs, origem, ref, n) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", vals + (origem, str(ref), mx))
        con.commit()
    return forma_pagamento(con, origem, ref)
