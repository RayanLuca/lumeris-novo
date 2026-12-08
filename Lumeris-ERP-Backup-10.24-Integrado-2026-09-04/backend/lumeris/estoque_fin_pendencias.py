"""Controle financeiro do estoque – pendências: o que não fecha entre estoque e financeiro (compra sem conta a pagar,
valor da nota diferente da conta, custo de estoque sem nota, liberações em aberto) e a ação que resolve cada uma.
Separado do estoque_fin.py em 16/11/2026 sem mudar comportamento; o estoque_fin.py continua oferecendo estes nomes."""
from __future__ import annotations

import datetime as dt
import json

from . import db, estoque
from .util import norm_empresa, num
from .estoque_fin_teto import CATEGORIA, _agora, _fora, config, liberacoes
from .estoque_fin_nota import _custo_ids, _custos_usados, _data_custo, contas_candidatas


# ------------------------------------------------------------------ pendências entre estoque e financeiro
def _grupos_entradas(con, desde):
    """Entradas de compra a partir de `desde`, agrupadas por nota (nf_id) ou, nas antigas, por fornecedor + NF + data."""
    g = {}
    for e in con.execute("SELECT * FROM estoque_entradas WHERE data>=? ORDER BY data, id", (desde,)):
        if _fora(e["fornecedor"]):
            continue
        k = f'nf:{e["nf_id"]}' if e["nf_id"] else f'g:{estoque._norm(e["fornecedor"])}|{(e["nf"] or "").strip()}|{e["data"]}'
        x = g.setdefault(k, {"chave": k, "nf_id": e["nf_id"], "fornecedor": e["fornecedor"], "nf": e["nf"], "data": e["data"], "valor": 0.0, "itens": 0, "ids": []})
        x["valor"] = round(x["valor"] + num(e["qtd"]) * num(e["preco_unit"]), 2)
        x["itens"] += 1
        x["ids"].append(e["id"])
    return g


def pendencias(con, hoje=None) -> dict:
    hoje = hoje or dt.date.today()
    cfg = config(con, hoje)
    desde = cfg["desde"]
    disp = {(r["tipo"], r["ref"]) for r in con.execute("SELECT tipo, ref FROM estoque_dispensas")}
    nfs = {r["id"]: r for r in con.execute("SELECT * FROM estoque_nf")}
    lista = []
    for k, g in _grupos_entradas(con, desde).items():
        nf = nfs.get(g["nf_id"]) if g["nf_id"] else None
        base = {kk: g[kk] for kk in ("chave", "fornecedor", "nf", "data", "itens")}
        if nf is not None:
            ids = _custo_ids(nf)
            if ids:
                pago = round(sum(num(r["valor"]) for r in con.execute(f"SELECT valor FROM custos WHERE id IN ({','.join('?' * len(ids))})", ids)), 2)
                alvo = round(num(nf["total_nota"]) or g["valor"], 2)
                if abs(pago - alvo) > 0.05 and ("valor", k) not in disp:
                    lista.append({**base, "tipo": "valor", "valor": alvo, "conta": pago, "diferenca": round(pago - alvo, 2), "custo_ids": ids})
                continue
            if nf["sem_conta"]:
                continue
        elif ("grupo", k) in disp:
            continue
        alvo = round(num(nf["total_nota"]) if nf is not None and num(nf["total_nota"]) else g["valor"], 2)
        lista.append({**base, "tipo": "sem_conta", "valor": alvo, "valor_estoque": g["valor"],
                      "candidatas": contas_candidatas(con, g["fornecedor"], g["nf"], alvo, g["data"], 3)})
    usados = _custos_usados(con)
    for c in con.execute("SELECT * FROM custos WHERE codigo=15 AND valor>0 ORDER BY id DESC"):
        d = _data_custo(c)
        if c["id"] in usados or ("custo", str(c["id"])) in disp or not d or d.isoformat() < desde:
            continue
        lista.append({"tipo": "custo_sem_nota", "chave": f'custo:{c["id"]}', "custo_id": c["id"], "fornecedor": c["fornecedor"], "descricao": c["descricao"],
                      "valor": round(num(c["valor"]), 2), "data": d.isoformat(), "so_pagamento": c["so_pagamento"]})
    sem = [x for x in estoque.destinos(con) if not x["vinculado"]]
    neg = [{"id": i["id"], "nome": i["nome"], "saldo": i["saldo"]} for i in estoque.itens(con) if i["saldo"] < 0]
    libs = [l for l in liberacoes(con) if l["status"] == "pendente"]
    ordem = {"sem_conta": 0, "valor": 1, "custo_sem_nota": 2}
    lista.sort(key=lambda x: (ordem[x["tipo"]], x.get("data") or ""), reverse=False)
    return {"desde": desde, "lista": lista, "liberacoes": libs, "negativos": neg,
            "sem_vinculo": {"destinos": len(sem), "valor": round(sum(x["valor"] for x in sem), 2), "saidas": sum(x.get("qtd", 0) or 0 for x in sem)},
            "total": len(lista) + len(libs) + (1 if sem else 0) + (1 if neg else 0),
            "resumo": {t: sum(1 for x in lista if x["tipo"] == t) for t in ordem}}


def _nf_da_chave(con, chave):
    """Devolve o id da nota de uma pendência; nas entradas antigas (sem nota), cria a nota a partir do grupo."""
    if chave.startswith("nf:"):
        nid = int(chave[3:])
        if not con.execute("SELECT 1 FROM estoque_nf WHERE id=?", (nid,)).fetchone():
            raise ValueError("Nota não encontrada.")
        return nid
    g = _grupos_entradas(con, "0000-00-00").get(chave)
    if not g:
        raise ValueError("Entradas não encontradas (talvez já tenham sido resolvidas).")
    with db.WRITE_LOCK:
        nid = con.execute("INSERT INTO estoque_nf (numero, fornecedor, emissao, data, total_nota, total_estoque, empresa, origem, criado_em) "
                          "VALUES (?,?,?,?,?,?,?,?,?)", ((g["nf"] or "").strip() or None, g["fornecedor"], g["data"], g["data"], g["valor"], g["valor"],
                                                         "ILUMINAR", "planilha", _agora())).lastrowid
        con.execute(f"UPDATE estoque_entradas SET nf_id=? WHERE id IN ({','.join('?' * len(g['ids']))})", [nid] + g["ids"])
        con.commit()
    return nid


ACOES_RESOLVER = ("dispensar_custo", "aceitar_valor", "vincular", "desvincular", "sem_conta", "criar")


def resolver(con, d) -> dict:
    """Resolve uma pendência: vincular a conta já lançada, criar a conta, marcar que não precisa, aceitar a diferença
    de valor ou dizer que um custo não é de estoque."""
    acao, chave = d.get("acao"), str(d.get("chave") or "")
    if acao not in ACOES_RESOLVER:            # antes de tudo: ação desconhecida não procura nem cria nada
        raise ValueError("Ação inválida.")
    if acao == "dispensar_custo":
        with db.WRITE_LOCK:
            con.execute("INSERT INTO estoque_dispensas (tipo, ref, criado_em) VALUES ('custo', ?, ?) ON CONFLICT DO NOTHING", (str(int(d.get("custo_id"))), _agora()))
            con.commit()
        return {"ok": True}
    if acao == "aceitar_valor":
        with db.WRITE_LOCK:
            con.execute("INSERT INTO estoque_dispensas (tipo, ref, criado_em) VALUES ('valor', ?, ?) ON CONFLICT DO NOTHING", (chave, _agora()))
            con.commit()
        return {"ok": True}
    nid = _nf_da_chave(con, chave)
    nf = con.execute("SELECT * FROM estoque_nf WHERE id=?", (nid,)).fetchone()
    if acao == "vincular":
        ids = [int(x) for x in d.get("custo_ids") or []]
        if not ids or any(not con.execute("SELECT 1 FROM custos WHERE id=?", (i,)).fetchone() for i in ids):
            raise ValueError("Escolha a conta a pagar.")
        novo = json.dumps(sorted(set(_custo_ids(nf)) | set(ids)))
        with db.WRITE_LOCK:
            con.execute("UPDATE estoque_nf SET custo_ids=?, sem_conta=0 WHERE id=?", (novo, nid))
            con.commit()
        return {"ok": True, "nf_id": nid}
    if acao == "desvincular":
        with db.WRITE_LOCK:
            con.execute("UPDATE estoque_nf SET custo_ids=NULL WHERE id=?", (nid,))
            con.execute("DELETE FROM estoque_dispensas WHERE tipo='valor' AND ref=?", (f"nf:{nid}",))
            con.commit()
        return {"ok": True, "nf_id": nid}
    if acao == "sem_conta":
        with db.WRITE_LOCK:
            con.execute("UPDATE estoque_nf SET sem_conta=1, obs=? WHERE id=?", ((d.get("obs") or "").strip() or None, nid))
            con.commit()
        return {"ok": True, "nf_id": nid}
    if acao == "criar":
        from . import contas
        if not (nf["fornecedor"] or "").strip():
            raise ValueError("A entrada não tem fornecedor: corrija em Compras antes de criar a conta.")
        valor = round(num(nf["total_nota"]) or num(nf["total_estoque"]), 2)
        venc = estoque._data(d.get("vencimento") or nf["data"], "Vencimento")
        cid = contas.criar_conta(con, {
            "tipo": "Pagar", "vencimento": venc, "valor": valor, "fornecedor_cliente": nf["fornecedor"], "categoria": CATEGORIA, "codigo": 15,
            "so_pagamento": 1, "empresa": norm_empresa(d.get("empresa") or nf["empresa"], "ILUMINAR"), "parcelas": 1,
            "descricao": f"Compra de estoque{' · NF ' + nf['numero'] if nf['numero'] else ''} · {nf['fornecedor']}",
            "observacao": f"Gerada pelo controle do estoque (entrada de {dt.date.fromisoformat(nf['data']):%d/%m/%Y})"})[0]
        with db.WRITE_LOCK:
            con.execute("UPDATE estoque_nf SET custo_ids=?, sem_conta=0 WHERE id=?", (json.dumps([cid]), nid))
            con.commit()
        return {"ok": True, "nf_id": nid, "conta_id": cid}
    raise ValueError("Ação inválida.")
