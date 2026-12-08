"""Bloco Banco – conciliação: sugestões automáticas (mesmo valor, data próxima), conciliar uma linha do extrato com um
ou mais lançamentos (com a trava que impede conciliar duas vezes), desvincular, conciliar sugestões em lote, buscar
títulos, sugestão de transferência para aplicação e a tela de conciliação de uma conta.
Separado do banco.py em 16/11/2026 sem mudar comportamento; o banco.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt

from . import conciliacao, contas, db, tables
from .util import num, parse_date
from .banco_base import ESPELHO, _chave, _conta, _links_por_mov, _mov, _norm, agora


# ====================================================================== sugestões e conciliação
def _brl(v):
    return "R$ " + f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _resumo_titulo(t):
    return {"chave": _chave(t), "origem": t["origem"], "ref": t["ref"], "n": int(t["n"] or 0), "tipo": t["tipo"],
            "descricao": t["descricao"], "cliente": t["cliente"], "valor": t["valor"], "vencimento": t["data_efetiva"],
            "categoria": t.get("categoria"), "centro_custos": t.get("centro_custos"), "empresa": t.get("empresa"),
            "banco": t.get("banco"), "conta_id": t.get("conta_id"), "baixado": t["status"] == "Baixado",
            "status": t["status"], "cod": t.get("cod")}


def _tolerancia(con):
    try:
        return max(int(db.get_params(con).get("tolerancia_dias") or 0), 3)
    except (TypeError, ValueError):
        return 3


def _sugestoes(con, hoje=None, tits=None):
    """Para cada linha do extrato sem vínculo: lançamentos de mesmo valor e sinal (até 60 dias de diferença).
    {mov_id: {'candidatos': [...], 'auto': bool}}. 'auto' = exatamente um candidato dentro da tolerância."""
    hoje = hoje or dt.date.today()
    tits = tits if tits is not None else contas.itens(con, hoje)["itens"]
    tol = _tolerancia(con)
    contas_fin = {r["id"]: dict(r) for r in con.execute("SELECT * FROM contas_fin")}
    por_valor = {}
    for t in tits:
        if t.get("link_mov") is not None or t.get("sem_valor") or not t["valor"]:
            continue
        por_valor.setdefault((t["tipo"], round(t["valor"], 2)), []).append(t)
    links = {r[0] for r in con.execute("SELECT DISTINCT mov_id FROM conc_link")}
    out = {}
    for m in con.execute("SELECT * FROM extrato_mov WHERE arquivado=0").fetchall():
        if m["id"] in links or m["valor"] is None:
            continue
        conta = contas_fin.get(m["conta_id"]) or {}
        tipo = "receber" if m["valor"] > 0 else "pagar"
        d0 = parse_date(m["data"])
        cands = []
        for t in por_valor.get((tipo, round(abs(m["valor"]), 2)), []):
            if t.get("conta_id") not in (None, m["conta_id"]):
                continue
            if t.get("conta_id") is None and t.get("empresa_definida", True) and t.get("empresa") and conta.get("empresa") \
                    and t["empresa"] != conta["empresa"]:
                continue
            ref = parse_date(t.get("data_efetiva")) or parse_date(t.get("baixa_data"))
            gap = abs((d0 - ref).days) if (d0 and ref) else None
            if gap is not None and gap > 60:
                continue
            cands.append((gap if gap is not None else 999, 1 if t["status"] == "Baixado" else 0, t))
        if not cands:
            continue
        cands.sort(key=lambda x: (x[0], x[1], x[2]["cliente"] or ""))
        itens = []
        for gap, _, t in cands[:6]:
            r = _resumo_titulo(t)
            r["gap"] = None if gap == 999 else gap
            itens.append(r)
        dentro = [c for c in itens if c["gap"] is not None and c["gap"] <= tol]
        invest = any(p in _norm(m["descricao"]) for p in INVEST_PALAVRAS)    # aplicação/resgate: nunca concilia sozinho
        out[m["id"]] = {"candidatos": itens, "auto": len(dentro) == 1 and itens[0] is dentro[0] and not invest}
    return out


def _titulos_por_chave(con, hoje=None):
    return {_chave(t): t for t in contas.itens(con, hoje)["itens"]}


def conciliar(con, mov_id, itens, forcar=False, hoje=None, _tits=None):
    """Liga a linha do extrato a um ou mais lançamentos (lote) e dá a baixa com a data e o valor do extrato."""
    m = _mov(con, mov_id)
    if m["arquivado"]:
        raise ValueError("Esta linha está arquivada. Desarquive para conciliar.")
    if con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", (mov_id,)).fetchone():
        raise ValueError("Esta linha já está conciliada.")       # aviso rápido; a garantia está em _reservar_vinculos
    if not itens:
        raise ValueError("Escolha pelo menos um lançamento.")
    tits = _tits if _tits is not None else _titulos_por_chave(con, hoje)
    escolhidos = []
    for it in itens:
        t = tits.get(f'{it["origem"]}:{it["ref"]}:{int(it.get("n") or 0)}')
        if not t:
            raise ValueError("Lançamento não encontrado (talvez já tenha sido alterado). Atualize a tela.")
        if t.get("link_mov") is not None:
            raise ValueError(f'"{t["descricao"]}" já está conciliado com outra linha do extrato.')
        if t.get("sem_valor"):
            raise ValueError(f'"{t["descricao"]}" ainda está sem valor: preencha o valor antes de conciliar.')
        if (t["tipo"] == "receber") != (m["valor"] > 0):
            raise ValueError("Recebimentos só conciliam com entradas e pagamentos com saídas do extrato.")
        escolhidos.append(t)
    soma = round(sum(t["valor"] for t in escolhidos), 2)
    dif = round(abs(m["valor"]) - soma, 2)
    if abs(dif) > 0.01:
        if forcar and len(escolhidos) == 1:
            pass
        else:
            e = ValueError(f"A soma dos lançamentos ({_brl(soma)}) é diferente da linha do extrato "
                           f"({_brl(abs(m['valor']))}); diferença de {_brl(dif)}.")
            e.diferenca = dif
            raise e
    pares = [(t, abs(m["valor"]) if (forcar and len(escolhidos) == 1) else t["valor"]) for t in escolhidos]
    ids = _reservar_vinculos(con, m, pares)
    try:
        for (t, v), lid in zip(pares, ids):
            previa, n = _gravar_vinculo(con, m, t, v)
            with db.WRITE_LOCK:
                con.execute("UPDATE conc_link SET baixa_previa=?, n=? WHERE id=?", (previa, n, lid))
                con.commit()
    except Exception:
        desvincular(con, m["id"])                  # algo falhou no meio: desfaz as baixas e os vínculos desta conciliação
        raise
    return {"ok": True, "vinculados": len(escolhidos)}


def _reservar_vinculos(con, m, pares):
    """Grava os vínculos ANTES de qualquer baixa, numa transação só: a linha do extrato tem de estar livre (conferido dentro
    da transação) e cada lançamento só pode estar em uma linha (índice único ux_conc_link_titulo). Duas conciliações
    iguais ao mesmo tempo: uma reserva, a outra recebe o aviso e não baixa nada."""
    ids = []
    with db.transacao_imediata(con):
        if con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", (m["id"],)).fetchone():
            raise ValueError("Esta linha já está conciliada.")
        for t, v in pares:
            # conferido aqui também (dentro da transação), para valer mesmo se o índice ainda não pôde ser criado
            if con.execute("SELECT 1 FROM conc_link WHERE origem=? AND ref=? AND n=? AND origem NOT IN ('transferencia', 'ajuste')",
                           (t["origem"], str(t["ref"]), int(t["n"] or 0))).fetchone():
                raise ValueError(f'"{t["descricao"]}" já está conciliado com outra linha do extrato.')
            try:
                ids.append(con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,?,?)",
                                       (m["id"], t["origem"], str(t["ref"]), int(t["n"] or 0), v, 1 if t["status"] == "Baixado" else 0, agora())).lastrowid)
            except db.IntegrityError:
                raise ValueError(f'"{t["descricao"]}" já está conciliado com outra linha do extrato.')
    return ids


def _gravar_vinculo(con, m, t, valor_real=None):
    """Baixa do lançamento já reservado. Devolve (baixa_previa, n) para o vínculo."""
    previa = 1 if t["status"] == "Baixado" else 0
    n = int(t["n"] or 0)
    origem, ref = t["origem"], t["ref"]
    valor_real = t["valor"] if valor_real is None else valor_real
    if previa == 0:
        if abs(valor_real - t["valor"]) > 0.005 and origem in ("custo", "lancamento"):
            tab = "custos" if origem == "custo" else "lancamentos"
            tables.update(con, tab, int(ref), {"valor": valor_real})
        n_real = contas.baixar(con, origem, ref, n, m["data"], valor_real)
        if origem in contas.ORIGENS_PROJETO and origem != "continua" and n == 0:
            previa, n = 2, n_real            # a baixa criou uma parcela nova; desvincular remove essa parcela
    elif abs(valor_real - t["valor"]) > 0.005 and origem in ("custo", "lancamento"):
        tables.update(con, "custos" if origem == "custo" else "lancamentos", int(ref), {"valor": valor_real})
    return previa, n


def desvincular(con, mov_id):
    m = _mov(con, mov_id)
    if m["manual"] and str(m["descricao"] or "").endswith(ESPELHO):
        # desfazer pelo lado da aplicação: desfaz pela linha do banco (que apaga este espelho)
        par = con.execute("SELECT ref FROM conc_link WHERE mov_id=? AND origem='transferencia'", (mov_id,)).fetchone()
        if par and str(par[0]).isdigit():
            return desvincular(con, int(par[0]))
    links = [dict(r) for r in con.execute("SELECT * FROM conc_link WHERE mov_id=?", (mov_id,))]
    if not links:
        raise ValueError("Esta linha não está conciliada.")
    if any(l["origem"] == "ajuste" for l in links):
        raise ValueError("Depósito/retirada não é conciliação: use Excluir para remover o lançamento.")
    for l in links:
        if l["origem"] == "transferencia":
            if str(l["ref"]).isdigit():                      # desfaz também o lado da conta de destino
                with db.WRITE_LOCK:
                    con.execute("DELETE FROM conc_link WHERE mov_id=? AND origem='transferencia'", (int(l["ref"]),))
                    # espelho criado na conta de aplicação: some junto
                    con.execute("DELETE FROM extrato_mov WHERE id=? AND manual=1 AND descricao LIKE ?", (int(l["ref"]), f"%{ESPELHO}"))
            continue
        if l["baixa_previa"] == 2:
            with db.WRITE_LOCK:
                con.execute("DELETE FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", (l["origem"], l["ref"], l["n"]))
                con.commit()
        elif not l["baixa_previa"]:
            try:
                contas.baixar(con, l["origem"], l["ref"], l["n"], "")
            except ValueError:
                pass                                         # lançamento já excluído: só some o vínculo
    from . import trilha
    with db.WRITE_LOCK:
        con.execute("DELETE FROM conc_link WHERE mov_id=?", (mov_id,))
        trilha.registrar(con, "desvincular conciliação", "extrato_mov", mov_id,
                         {"data": m["data"], "valor": m["valor"], "vinculos": [{k: l[k] for k in ("origem", "ref", "n", "valor")} for l in links]},
                         None)                                    # A1
        con.commit()


# palavras do extrato que indicam aplicação/resgate de investimento (sugerem "transferência" para a conta de aplicação)
INVEST_PALAVRAS = ("resgate", "aplicacao", "aplic ", "fundo", "invest", "cdb", "conta max", "poupanca", "rdb", "lci", "lca")


def transf_sugerida(con, m, aplicacoes=None):
    """Conta de aplicação sugerida para uma linha do banco que parece aplicação/resgate (mesma empresa; nome parecido)."""
    d = _norm(m["descricao"])
    if not any(p in d for p in INVEST_PALAVRAS):
        return None
    apl = aplicacoes if aplicacoes is not None else [dict(r) for r in con.execute("SELECT * FROM contas_fin WHERE tipo='Aplicação' AND COALESCE(ativa,1)=1")]
    origem = con.execute("SELECT * FROM contas_fin WHERE id=?", (m["conta_id"],)).fetchone()
    if not origem or origem["tipo"] == "Aplicação":
        return None
    cands = [c for c in apl if c["empresa"] == origem["empresa"]] or apl
    if not cands:
        return None
    palavras = {w for w in d.split() if len(w) >= 4}
    banco_o = _norm(origem["banco"] or origem["nome"]).split()
    def nota(c):
        n = _norm(c["nome"])
        return (sum(1 for w in palavras if w in n) * 2 + sum(1 for w in banco_o if len(w) >= 4 and w in n))
    cands.sort(key=nota, reverse=True)
    return cands[0]["id"]


def conciliar_sugestoes(con, conta_id=None, hoje=None):
    """Concilia de uma vez todas as linhas com UMA sugestão inequívoca."""
    hoje = hoje or dt.date.today()
    sug = _sugestoes(con, hoje)
    tits = _titulos_por_chave(con, hoje)
    feitos, falhas = 0, 0
    for mid, s in sug.items():
        if not s["auto"]:
            continue
        if conta_id and con.execute("SELECT conta_id FROM extrato_mov WHERE id=?", (mid,)).fetchone()["conta_id"] != int(conta_id):
            continue
        c = s["candidatos"][0]
        try:
            conciliar(con, mid, [{"origem": c["origem"], "ref": c["ref"], "n": c["n"]}], hoje=hoje, _tits=tits)
            t = tits.get(c["chave"])
            if t is not None:
                t["link_mov"], t["status"] = mid, "Baixado"
            feitos += 1
        except ValueError:
            falhas += 1
    return {"conciliadas": feitos, "puladas": falhas}


def buscar_titulos(con, mov_id=None, q="", tipo=None, de=None, ate=None, valor=None, so_abertos=True, limite=60, hoje=None):
    """Busca manual de lançamentos para ligar a uma linha do extrato."""
    tits = contas.itens(con, hoje)["itens"]
    if mov_id:
        m = _mov(con, mov_id)
        tipo = tipo or ("receber" if m["valor"] > 0 else "pagar")
    qn = _norm(q)
    out = []
    for t in tits:
        if t.get("link_mov") is not None or t.get("sem_valor"):
            continue
        if tipo and t["tipo"] != tipo:
            continue
        if so_abertos and t["status"] == "Baixado" and not q:
            continue
        d = t.get("data_efetiva")
        if de and (not d or d < de):
            continue
        if ate and (not d or d > ate):
            continue
        if valor not in (None, "") and abs(t["valor"] - abs(num(valor))) > 0.01:
            continue
        if qn and qn not in _norm(f'{t["cliente"]} {t["descricao"]} {t.get("categoria") or ""} {t["valor"]} {t.get("cod") or ""}'):
            continue
        out.append(_resumo_titulo(t))
        if len(out) >= limite:
            break
    return out


def tela_conciliacao(con, conta_id, tab="pendentes", tipo="todos", q="", de=None, ate=None, arquivados=False, hoje=None):
    """Cartões da tela de conciliação de uma conta financeira."""
    hoje = hoje or dt.date.today()
    conta = _conta(con, conta_id)
    links = _links_por_mov(con)
    tits_l = contas.itens(con, hoje)["itens"]
    tits = {_chave(t): t for t in tits_l}
    sug = _sugestoes(con, hoje, tits_l)
    movs = [dict(r) for r in con.execute("SELECT * FROM extrato_mov WHERE conta_id=? ORDER BY data DESC, id DESC", (conta_id,))]
    depara = [(r["palavra"], r["categoria"]) for r in con.execute("SELECT palavra, categoria FROM depara_extrato ORDER BY id")]
    aplicacoes = [dict(r) for r in con.execute("SELECT * FROM contas_fin WHERE tipo='Aplicação' AND COALESCE(ativa,1)=1")]
    qn = _norm(q)
    pend_total = sum(1 for m in movs if not m["arquivado"] and m["id"] not in links)
    arq_total = sum(1 for m in movs if m["arquivado"])
    cards = []
    for m in movs:
        ligado = m["id"] in links
        if tab == "pendentes":
            if ligado or bool(m["arquivado"]) != bool(arquivados):
                continue
        if tipo == "recebimentos" and m["valor"] <= 0:
            continue
        if tipo == "pagamentos" and m["valor"] >= 0:
            continue
        if de and m["data"] < de:
            continue
        if ate and m["data"] > ate:
            continue
        if qn and qn not in _norm(f'{m["descricao"]} {m["valor"]}'):
            continue
        c = {"id": m["id"], "conta_id": m["conta_id"], "data": m["data"], "descricao": m["descricao"], "valor": m["valor"], "arquivado": bool(m["arquivado"]),
             "manual": bool(m["manual"]), "conciliado": ligado,
             "ajuste": ligado and links[m["id"]][0]["origem"] == "ajuste"}
        if ligado:
            c["vinculos"] = _vinculos_desc(con, links[m["id"]], tits)
        else:
            s = sug.get(m["id"])
            c["candidatos"] = s["candidatos"] if s else []
            c["auto"] = bool(s and s["auto"])
            c["categoria_sugerida"] = conciliacao.categoria_sugerida(m["descricao"], depara)
            c["transf_sugerida"] = transf_sugerida(con, m, aplicacoes)     # aplicação/resgate: vira transferência
        cards.append(c)
        if len(cards) >= 400:
            break
    return {"conta": conta, "cards": cards, "pendentes": pend_total, "arquivadas": arq_total,
            "sugeridas": sum(1 for m in movs if m["id"] in sug and sug[m["id"]]["auto"] and m["id"] not in links),
            "limitado": len(cards) >= 400}


def _vinculos_desc(con, lista, tits):
    out = []
    for l in lista:
        if l["origem"] == "ajuste":
            out.append({"origem": "ajuste", "descricao": "Depósito" if l["ref"] == "deposito" else "Retirada", "valor": l["valor"]})
            continue
        if l["origem"] == "transferencia":
            r = l["ref"]
            if str(r).isdigit():
                o = con.execute("SELECT c.nome FROM extrato_mov m JOIN contas_fin c ON c.id=m.conta_id WHERE m.id=?", (int(r),)).fetchone()
                out.append({"origem": "transferencia", "descricao": "Transferência" + (f" · {o[0]}" if o else ""), "valor": l["valor"]})
            else:
                cid = str(r).split(":")[-1]
                o = con.execute("SELECT nome FROM contas_fin WHERE id=?", (cid,)).fetchone() if cid.isdigit() else None
                out.append({"origem": "transferencia", "descricao": "Transferência" + (f" · {o[0]}" if o else ""), "valor": l["valor"]})
            continue
        t = tits.get(f'{l["origem"]}:{l["ref"]}:{l["n"]}')
        out.append({"origem": l["origem"], "ref": l["ref"], "n": l["n"], "valor": l["valor"],
                    "descricao": t["descricao"] if t else "(lançamento excluído)", "cliente": t["cliente"] if t else None,
                    "categoria": t.get("categoria") if t else None, "cod": t.get("cod") if t else None})
    return out
