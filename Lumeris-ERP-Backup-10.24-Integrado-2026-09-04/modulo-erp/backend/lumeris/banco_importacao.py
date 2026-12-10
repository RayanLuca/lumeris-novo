"""Bloco Banco – importação do extrato: reconhecer as colunas do arquivo do banco, normalizar as linhas, gravar só o que
ainda não existe na conta (extrato acumulativo), histórico dos envios e desfazer um envio.
Separado do banco.py em 16/11/2026 sem mudar comportamento; o banco.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import json

from . import conciliacao, db
from .util import parse_date
from .banco_base import ESPELHO, _conta, _norm, agora


# ====================================================================== leitura do arquivo e importação
_HEAD_DESC = ("historico", "descricao", "lancamento", "memo", "nome", "detalhe")


def detectar_config(grid):
    """Procura a linha de títulos (Data / Histórico / Valor ou Crédito e Débito) nas primeiras linhas do arquivo."""
    for i, row in enumerate(grid[:60]):
        cells = [_norm(c) for c in row]
        col_data = next((j for j, c in enumerate(cells) if c.startswith("data")), None)
        if col_data is None:
            continue
        col_valor = next((j for j, c in enumerate(cells) if c.startswith("valor") and "saldo" not in c), None)
        col_cred = next((j for j, c in enumerate(cells) if c.startswith("credito") or c.startswith("entrada")), None)
        col_deb = next((j for j, c in enumerate(cells) if c.startswith("debito") or c.startswith("saida")), None)
        if col_valor is None and col_cred is not None:
            col_valor, col_deb_use = col_cred, col_deb
        else:
            col_deb_use = None
        if col_valor is None:
            continue
        descs = [j for j, c in enumerate(cells) if j not in (col_data, col_valor) and any(c.startswith(h) for h in _HEAD_DESC)]
        if not descs:
            descs = [j for j, c in enumerate(cells) if c and j not in (col_data, col_valor, col_deb_use)
                     and "saldo" not in c and "docto" not in c and "situacao" not in c][:1]
        return {"primeira_linha": i + 2, "col_data": col_data + 1, "col_desc": descs[0] + 1 if descs else None,
                "col_desc2": descs[1] + 1 if len(descs) > 1 else None, "col_valor": col_valor + 1,
                "col_debito": col_deb_use + 1 if col_deb_use is not None else None}
    return None


def normalizar(grid, c):
    """Linhas do arquivo -> [{data, descricao, valor}] e quantidade ignorada (sem data ou sem valor)."""
    out, ign = [], 0
    ini = c.get("primeira_linha") or 1
    for i, row in enumerate(grid, start=1):
        if i < ini or all(v in (None, "") for v in row):
            continue
        d = parse_date(conciliacao._cell(row, c["col_data"]))
        val = conciliacao.parse_valor(conciliacao._cell(row, c["col_valor"]))
        deb_raw = conciliacao._cell(row, c.get("col_debito"))
        if val is not None and c.get("col_debito") and deb_raw not in (None, ""):
            deb = conciliacao.parse_valor(deb_raw)
            val = None if deb is None else round(val - abs(deb), 2)
        if d is None or val is None or abs(val) < 0.005:
            ign += 1
            continue
        d1 = conciliacao._cell(row, c.get("col_desc"))
        d2 = conciliacao._cell(row, c.get("col_desc2"))
        desc = " | ".join(str(x).strip() for x in (d1, d2) if x not in (None, "")).strip()
        out.append({"data": d.isoformat(), "descricao": desc, "valor": val})
    return out, ign


def importar(con, conta_id, nome_arquivo, grid, cfg=None, cfg_sugerida=None):
    """Acrescenta ao extrato da conta só o que ainda não existe. Devolve o resumo ou {'precisa_config': True, 'previa': [...]}."""
    conta = _conta(con, conta_id)
    cfg = cfg or cfg_sugerida or detectar_config(grid) or conta.get("config")
    if not cfg or not cfg.get("col_data") or not cfg.get("col_valor"):
        return {"precisa_config": True, "previa": grid[:25]}
    linhas, ign = normalizar(grid, cfg)
    if not linhas:
        return {"precisa_config": True, "previa": grid[:25],
                "aviso": "Nenhuma linha com data e valor foi lida com estas colunas. Confira a configuração."}
    r = gravar_linhas(con, conta_id, nome_arquivo, linhas, cfg=cfg)
    datas = [l["data"] for l in linhas]
    return {"importacao_id": r["importacao_id"], "lidas": len(linhas), "novas": r["novas"], "repetidas": r["repetidas"], "ignoradas": ign,
            "periodo": [min(datas), max(datas)], "config": cfg}


def gravar_linhas(con, conta_id, origem, linhas, cfg=None, registrar_sem_novas=True):
    """Grava no extrato da conta só as linhas [{data, descricao, valor}] que ainda não existem — a mesma regra para o
    arquivo do banco e para a API (18/11/2026): mesma data e mesmo valor = já existe (contando as repetidas: duas
    linhas iguais no banco viram duas no sistema). Devolve {importacao_id, novas, repetidas}."""
    # a leitura das linhas que já existem e a gravação das novas são uma transação só: dois envios do mesmo arquivo ao
    # mesmo tempo não duplicam o extrato (o segundo espera e encontra tudo como "repetido")
    with db.transacao_imediata(con):
        existentes = {}
        # espelho de transferência (lado criado pelo sistema antes de o extrato desta conta chegar): não conta como linha
        # do banco; a linha do banco toma o lugar dele logo abaixo (25/11/2026)
        espelhos = [dict(r) for r in con.execute("SELECT id, data, valor FROM extrato_mov WHERE conta_id=? AND manual=1 AND descricao LIKE ?",
                                                 (conta_id, f"%{ESPELHO}"))]
        ids_esp = {e["id"] for e in espelhos}
        for r in con.execute("SELECT id, data, valor FROM extrato_mov WHERE conta_id=?", (conta_id,)):
            if r["id"] in ids_esp:
                continue
            k = (r["data"], round(r["valor"], 2))
            existentes[k] = existentes.get(k, 0) + 1
        novas, rep, adotadas = [], 0, []
        for l in linhas:
            k = (l["data"], round(l["valor"], 2))
            if existentes.get(k, 0) > 0:
                existentes[k] -= 1
                rep += 1
                continue
            esp = _espelho_para(espelhos, l)
            if esp:
                espelhos.remove(esp)
                adotadas.append((esp["id"], l))
            else:
                novas.append(l)
        iid = None
        if novas or adotadas or registrar_sem_novas:
            cur = con.execute("INSERT INTO extrato_import (conta_id, arquivo, criado_em, lidas, novas, repetidas) VALUES (?,?,?,?,?,?)",
                              (conta_id, origem, agora(), len(linhas), len(novas) + len(adotadas), rep))
            iid = cur.lastrowid
            con.executemany("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, importacao_id, manual, criado_em) "
                            "VALUES (?,?,?,?,0,?,0,?)",
                            [(conta_id, l["data"], l["descricao"], l["valor"], iid, agora()) for l in novas])
            for eid, l in adotadas:              # a linha do banco ocupa o lugar do espelho: a transferência continua ligada
                con.execute("UPDATE extrato_mov SET data=?, descricao=?, valor=?, manual=0, importacao_id=? WHERE id=?",
                            (l["data"], l["descricao"], l["valor"], iid, eid))
        if cfg is not None:
            con.execute("UPDATE contas_fin SET config=? WHERE id=?", (json.dumps(cfg), conta_id))
    return {"importacao_id": iid, "novas": len(novas), "repetidas": rep}


def _espelho_para(espelhos, l, dias=5):
    """Espelho com o mesmo valor e data até `dias` de distância (o mais próximo), para a linha do banco ocupar."""
    d = parse_date(l["data"])
    melhor = None
    for e in espelhos:
        de = parse_date(e["data"])
        if abs(round(e["valor"], 2) - round(l["valor"], 2)) >= 0.005 or not d or not de:
            continue
        gap = abs((de - d).days)
        if gap <= dias and (melhor is None or gap < melhor[0]):
            melhor = (gap, e)
    return melhor[1] if melhor else None


def importacoes(con, conta_id):
    return [dict(r) for r in con.execute("SELECT * FROM extrato_import WHERE conta_id=? ORDER BY id DESC LIMIT 30", (conta_id,))]


def desfazer_importacao(con, iid):
    """Remove as linhas de um envio, desde que nenhuma esteja conciliada."""
    if con.execute("SELECT 1 FROM extrato_mov m JOIN conc_link l ON l.mov_id=m.id WHERE m.importacao_id=? LIMIT 1", (iid,)).fetchone():
        raise ValueError("Há linhas deste envio já conciliadas. Desvincule-as antes de desfazer o envio.")
    from . import trilha
    with db.WRITE_LOCK:
        imp = con.execute("SELECT * FROM extrato_import WHERE id=?", (iid,)).fetchone()
        n = con.execute("DELETE FROM extrato_mov WHERE importacao_id=?", (iid,)).rowcount
        con.execute("DELETE FROM extrato_import WHERE id=?", (iid,))
        trilha.registrar(con, "desfazer envio de extrato", "extrato_import", iid, {**(dict(imp) if imp else {}), "linhas": n}, None)  # A1
        con.commit()
