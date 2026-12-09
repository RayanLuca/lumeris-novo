"""Manutenção Preventiva por contrato (23/11/2026).

O contrato (tabela `preventiva`) é o cartão do kanban: valor total, vigência, custos. As parcelas continuam sendo as
linhas de `continua` (um boleto por linha, com o nº da NF), ligadas pelo `contrato_id`. Assim DRE, Contas a receber,
Fiscal e Conciliação seguem lendo os boletos exatamente como antes:
  - receita: cada boleto recebido, no mês do vencimento;
  - custos do contrato (instalação, estoque, material externo, ART): divididos em partes iguais entre os boletos e
    entrando junto com cada boleto recebido;
  - boleto com nº de NF = NF emitida.
"""
from __future__ import annotations

from . import db, projetos
from .util import num, parse_date

CUSTOS = ("instalacao", "material", "material_externo", "art")
COMUNS = ("id_contrato", "cliente", "empresa", "equipe", "mod_pagto")   # repetidos em cada boleto


def boletos(con, cid) -> list[dict]:
    return [dict(r) for r in con.execute("SELECT * FROM continua WHERE contrato_id=? ORDER BY vencimento, id", (cid,))]


def _dividir(total: float, n: int) -> list[float]:
    if n <= 0:
        return []
    cada = round(total / n, 2)
    return [cada] * (n - 1) + [round(total - cada * (n - 1), 2)]


def gerar_boletos(con, cid: int) -> int:
    """Primeira vez: divide o valor total em N boletos mensais a partir do 1º vencimento (só se ainda não há boletos)."""
    from . import tables
    c = con.execute("SELECT * FROM preventiva WHERE id=?", (cid,)).fetchone()
    if not c or boletos(con, cid):
        return 0
    c = dict(c)
    n, total = int(num(c.get("parcelas"))), num(c.get("venda_valor"))
    primeiro = parse_date(c.get("primeiro_vencimento"))
    if n <= 0 or total <= 0 or primeiro is None:
        return 0
    if n > 120:
        raise ValueError("Nº de parcelas deve ficar entre 1 e 120.")
    from .vigencia import mais_meses
    custos = {k: _dividir(num(c.get(k)), n) for k in CUSTOS}
    for i, v in enumerate(_dividir(total, n)):
        tables.insert(con, "continua", {
            **{k: c.get(k) for k in COMUNS}, "contrato_id": cid, "venda_valor": v, "_gerado": True,
            "vencimento": mais_meses(primeiro, i).isoformat(), "observacao": f"Parcela {i + 1}/{n}",
            **{k: (custos[k][i] or None) for k in CUSTOS}})
    return n


def depois_de_salvar(con, cid: int, antes: dict | None, d: dict) -> None:
    """Contrato salvo: repete cliente/empresa/equipe nos boletos e, se os custos mudaram, divide de novo em partes iguais."""
    bs = boletos(con, cid)
    if not bs:
        gerar_boletos(con, cid)
        return
    c = dict(con.execute("SELECT * FROM preventiva WHERE id=?", (cid,)).fetchone())
    upd = {k: c.get(k) for k in COMUNS if k in d}
    mudou = [k for k in CUSTOS if k in d and round(num(d.get(k)), 2) != round(sum(num(b.get(k)) for b in bs), 2)]
    with db.WRITE_LOCK:
        if upd:
            con.execute(f"UPDATE continua SET {','.join(k + '=?' for k in upd)} WHERE contrato_id=?", [*upd.values(), cid])
        for k in mudou:
            for b, v in zip(bs, _dividir(num(c.get(k)), len(bs))):
                con.execute(f"UPDATE continua SET {k}=? WHERE id=?", (v or None, b["id"]))
        con.commit()


def redistribuir_custos(con, cid: int) -> None:
    """Boleto incluído ou excluído: os custos do contrato voltam a ficar em partes iguais entre os boletos."""
    c = con.execute("SELECT * FROM preventiva WHERE id=?", (cid,)).fetchone()
    bs = boletos(con, cid)
    if not c or not bs:
        return
    with db.WRITE_LOCK:
        for k in CUSTOS:
            for b, v in zip(bs, _dividir(num(c[k]), len(bs))):
                con.execute(f"UPDATE continua SET {k}=? WHERE id=?", (v or None, b["id"]))
        con.commit()


def pode_excluir(con, cid: int) -> None:
    bs = boletos(con, cid)
    if any(str(b.get("status") or "").upper() == "PAGO" for b in bs):
        raise ValueError("Este contrato tem boletos já recebidos. Encerre o contrato (Finalizado) em vez de excluir.")
    ids = [str(b["id"]) for b in bs]
    if ids and con.execute(f"SELECT 1 FROM conc_link WHERE origem='continua' AND ref IN ({','.join('?' * len(ids))})", ids).fetchone():
        raise ValueError("Há boleto deste contrato conciliado com o extrato. Desvincule na Conciliação antes de excluir.")


def resumo(con, p: dict) -> dict:
    """Totais de cada contrato a partir dos boletos (mesmas contas da tela antiga, boleto a boleto)."""
    out = {}
    for b in con.execute("SELECT * FROM continua WHERE contrato_id IS NOT NULL"):
        b = dict(b)
        s = out.setdefault(b["contrato_id"], {"n_boletos": 0, "n_pagos": 0, "total_boletos": 0.0, "total_recebido": 0.0,
                                              "resultado": 0.0, "venda_paga": 0.0, "custo_total": 0.0, "nf_faltando": 0,
                                              "proximo_vencimento": None})
        v = num(b.get("venda_valor"))
        cb = projetos.calc_continua(b, p)
        s["n_boletos"] += 1
        s["total_boletos"] += v
        s["custo_total"] += num(cb.get("custo_total"))
        if str(b.get("status") or "").upper() == "PAGO":
            s["n_pagos"] += 1
            s["total_recebido"] += v
            s["venda_paga"] += v
            s["resultado"] += num(cb.get("resultado"))
            if not str(b.get("nf") or "").strip():
                s["nf_faltando"] += 1
        else:
            d = b.get("vencimento")
            if d and (s["proximo_vencimento"] is None or d < s["proximo_vencimento"]):
                s["proximo_vencimento"] = d
    return out


def calc_contrato(r: dict, s: dict | None, p: dict) -> dict:
    s = s or {}
    venda = num(r.get("venda_valor"))
    recebido = round(s.get("total_recebido", 0.0), 2)
    vp = s.get("venda_paga", 0.0)
    margem = (s.get("resultado", 0.0) / vp) if vp else None
    return {"n_boletos": s.get("n_boletos", 0), "n_pagos": s.get("n_pagos", 0),
            "parcelas_txt": f'{s.get("n_pagos", 0)}/{s.get("n_boletos", 0)} pagas',
            "total_boletos": round(s.get("total_boletos", 0.0), 2), "total_recebido": recebido,
            "a_receber": round(s.get("total_boletos", 0.0) - recebido, 2),
            "diferenca_boletos": round(venda - s.get("total_boletos", 0.0), 2),
            "custo_total": round(s.get("custo_total", 0.0), 2), "resultado": round(s.get("resultado", 0.0), 2),
            "margem": margem, "proximo_vencimento": s.get("proximo_vencimento"), "nf_faltando": s.get("nf_faltando", 0),
            "alerta": "" if margem is None else ("NEGATIVO" if round(margem, 6) < round(num(p.get("margem_minima")), 6) else "OK")}


def migrar(con) -> int:
    """Uma única vez por banco: junta os boletos da Preventiva em contratos (um por cliente) e põe vigência no Seguro e
    no Monitoramento. Nada muda na DRE: os boletos continuam os mesmos. Faz backup antes."""
    if con.execute("SELECT 1 FROM params WHERE chave='schema_v5_vigencia'").fetchone():
        return 0
    from .vigencia import fim_padrao
    soltos = [dict(r) for r in con.execute("SELECT * FROM continua WHERE contrato_id IS NULL ORDER BY vencimento, id")]
    segs = [dict(r) for r in con.execute("SELECT id, data, status_fin FROM seguros")]
    if soltos or segs:
        con.commit()
        db.make_backup(con, "antes_contratos_vigencia")
    grupos: dict[str, list[dict]] = {}
    for b in soltos:
        chave = str(b.get("cliente") or "").strip().upper() or f'#{b["id"]}'
        grupos.setdefault(chave, []).append(b)
    with db.WRITE_LOCK:
        for bs in grupos.values():
            b0 = bs[0]
            vencs = sorted(x["vencimento"] for x in bs if x.get("vencimento"))
            total = round(sum(num(x.get("venda_valor")) for x in bs), 2)
            cur = con.execute(
                "INSERT INTO preventiva (id_contrato, cliente, mod_pagto, status_fin, equipe, empresa, venda_valor, parcelas, "
                "primeiro_vencimento, vig_inicio, vig_fim, instalacao, material, material_externo, art, observacao) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (b0.get("id_contrato"), b0.get("cliente"), b0.get("mod_pagto"), "VIGENTE", b0.get("equipe"), b0.get("empresa"),
                 total, len(bs), vencs[0] if vencs else None, vencs[0] if vencs else None, vencs[-1] if vencs else None,
                 *[round(sum(num(x.get(k)) for x in bs), 2) or None for k in CUSTOS],
                 "Contrato montado a partir dos boletos em 23/11/2026"))
            cid = cur.lastrowid
            ids = [x["id"] for x in bs]
            con.execute(f"UPDATE continua SET contrato_id=?, id_contrato=? WHERE id IN ({','.join('?' * len(ids))})",
                        (cid, b0.get("id_contrato"), *ids))
        for s in segs:
            ini = parse_date(s.get("data"))
            con.execute("UPDATE seguros SET status_fin='VIGENTE', vig_inicio=?, vig_fim=? WHERE id=?",
                        (ini.isoformat() if ini else None, fim_padrao(ini) if ini else None, s["id"]))
        con.execute("INSERT INTO params (chave, valor) VALUES ('schema_v5_vigencia','1')")
        con.commit()
    return len(grupos)
