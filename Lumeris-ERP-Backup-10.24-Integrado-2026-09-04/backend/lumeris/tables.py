"""Definição das tabelas editáveis (CRUD genérico) e dos cálculos de cada uma."""
from __future__ import annotations

from . import db, projetos
from .util import iso, norm_empresa, num_or_none

TABLES = {
    "instalacao": {
        "text": ["id_projeto", "cliente", "mod_pagto", "status_projeto", "status_nf", "nf_repasse", "equipe",
                 "empresa", "observacao", "vendedor", "homologado"],
        "num": ["venda_valor", "valor_nf", "entrada", "final", "repasse_valor", "compra_kit", "instalacao",
                "material", "material_externo", "art", "comissao", "modulos", "total_recebido_planilha"],
        "date": ["inicio", "data_conclusao", "data_entrada", "data_final", "repasse_data", "data_homologacao"],
        "int": ["estoque_manual", "simular_impostos", "cliente_id"], "calc": projetos.calc_instalacao,
    },
    "manutencao": {
        "text": ["id_projeto", "cliente", "mod_pagto", "status_fin", "status_nf", "equipe", "empresa", "observacao", "vendedor"],
        "num": ["venda_valor", "valor_nf", "entrada", "final", "instalacao", "material", "material_externo", "art"],
        "date": ["data", "data_conclusao", "data_entrada", "data_final"],
        "int": ["estoque_manual", "simular_impostos", "cliente_id"], "calc": projetos.calc_manutencao,
    },
    "continua": {
        "text": ["id_contrato", "cliente", "mod_pagto", "nf", "status_nf", "status", "equipe", "empresa", "observacao"],
        "num": ["venda_valor", "instalacao", "material", "material_externo", "art"],
        "date": ["vencimento", "data_recebimento"],
        "int": ["contrato_id", "cliente_id"], "calc": projetos.calc_continua,
    },
    "preventiva": {                       # contrato da Manutenção Preventiva; os boletos são as linhas de "continua"
        "text": ["id_contrato", "cliente", "mod_pagto", "status_fin", "equipe", "empresa", "observacao", "vendedor"],
        "num": ["venda_valor", "instalacao", "material", "material_externo", "art"],
        "date": ["primeiro_vencimento", "vig_inicio", "vig_fim"],
        "int": ["parcelas", "renovado_de", "cliente_id"], "calc": None,
    },
    "seguros": {
        "text": ["numero", "cliente", "mod_pagto", "status_fin", "status_nf", "empresa", "observacao", "vendedor"],
        "num": ["valor", "recebido", "seguradora"],
        "date": ["data", "data_recebimento", "vig_inicio", "vig_fim"],
        "int": ["renovado_de", "cliente_id"], "calc": projetos.calc_seguros,
    },
    "custos": {
        "text": ["descricao", "empresa", "dia", "status", "observacao", "fornecedor", "categoria", "forma", "parcela", "centro_custos"],
        "num": ["valor"], "date": ["vencimento", "data_pagamento"],
        "int": ["ano", "mes", "codigo", "so_pagamento", "conciliar_manual", "conta_id"], "calc": None,
    },
    "custos_modelo": {                     # lista fixa que abre cada mês em Custos fixos / variáveis
        "text": ["descricao", "empresa", "dia", "fornecedor", "parcela", "parcela_ref", "observacao"],
        "num": [], "date": [], "int": ["ordem", "codigo", "conta_id", "ativo"], "calc": None,
    },
    "operacional": {
        "text": [], "num": ["leads", "propostas", "estoque_entradas", "estoque_saidas"],
        "date": [], "int": ["ano", "mes"], "calc": None,
    },
    "lancamentos": {
        "text": ["tipo", "fornecedor_cliente", "categoria", "centro_custos", "observacao", "empresa"],
        "num": ["valor"], "date": ["vencimento", "baixa_data"], "int": ["conciliar_manual", "conta_id"], "calc": None,
    },
}


def columns(name: str) -> list[str]:
    s = TABLES[name]
    return s["text"] + s["num"] + s["date"] + s["int"]


def clean(name: str, payload: dict) -> dict:
    s = TABLES[name]
    out = {}
    for k in s["text"]:
        if k in payload:
            v = payload[k]
            v = None if v is None else str(v).strip()
            out[k] = v or None
    for k in s["num"]:
        if k in payload:
            out[k] = num_or_none(payload[k])
    for k in s["date"]:
        if k in payload:
            out[k] = iso(payload[k])
    for k in s["int"]:
        if k in payload:
            v = payload[k]
            try:
                out[k] = None if v in (None, "") else int(float(v))
            except (TypeError, ValueError, OverflowError):        # "inf" não é número (M1)
                out[k] = None
    if "empresa" in out and out["empresa"]:
        out["empresa"] = norm_empresa(out["empresa"], out["empresa"].upper())
    if name == "lancamentos":
        t = (out.get("tipo") or "").lower()
        if "tipo" in out:
            out["tipo"] = "Receber" if t.startswith("rec") else ("Pagar" if t.startswith("pag") else out["tipo"])
        if out.get("valor") is not None:
            out["valor"] = abs(out["valor"])
    if name == "custos" and "status" in out and out["status"]:
        out["status"] = out["status"].upper()
    if name in ("continua",) and out.get("status"):
        out["status"] = out["status"].upper()
    if name == "continua" and out.get("nf"):
        out["status_nf"] = "EMITIDA"              # boleto com nº de NF = nota emitida (23/11/2026)
    if name in ("seguros", "preventiva"):
        if "status_fin" in out and out["status_fin"]:
            out["status_fin"] = out["status_fin"].upper()
        if out.get("vig_inicio") and "vig_fim" in out and not out["vig_fim"]:
            from .vigencia import fim_padrao
            out["vig_fim"] = fim_padrao(out["vig_inicio"])      # fim vazio = início + 12 meses − 1 dia
    return out


def list_rows(con, name: str) -> list[dict]:
    p = db.get_params(con)
    calc = TABLES[name]["calc"]
    rows = []
    extra = {}
    mao_obra, bonus = {}, {}
    if name in ("instalacao", "manutencao"):
        from . import pessoas
        mao_obra = pessoas.mao_obra_projetos(con)       # custo da equipe própria pela presença (rateio por dia)
    if name == "instalacao":
        from . import bonus_operacional               # bonificação da equipe própria (4/12/2026)
        bonus = bonus_operacional.por_obra(con)
    if name in ("instalacao", "manutencao", "seguros"):
        from . import contas
        extra = contas.resumo_projetos(con, name)
    ordem = "ordem, id" if name == "custos_modelo" else "id"
    prev = None
    if name == "preventiva":
        from . import preventiva
        prev = preventiva.resumo(con, p)
    from . import vigencia
    for r in con.execute(f"SELECT * FROM {name} ORDER BY {ordem}"):
        d = dict(r)
        if name in vigencia.TABS:
            d.update(vigencia.calc(d))           # coluna do kanban pelas datas da vigência
        if prev is not None:
            d.update(preventiva.calc_contrato(d, prev.get(d["id"]), p))
        if name in ("instalacao", "manutencao", "seguros"):
            # parcelas recebidas (Forma de pagamento / Contas a receber) entram no total recebido, no saldo e,
            # em manutenção e ISS/IMS, no lucro (que é calculado sobre o recebido)
            e = extra.get(str(d["id"]), {})
            d["desconto_total"] = e.get("desconto", 0.0)
            d["recebido_contas"] = e.get("recebido", 0.0)
        if name in ("instalacao", "manutencao"):
            d["mao_obra"] = mao_obra.get((name, d["id"]), 0.0)
        if name == "instalacao":
            d["bonificacao"] = bonus.get(d["id"], 0.0)
        if calc:
            d.update(calc(d, p))
        rows.append(d)
    return rows


def _centro(con, name, rid):
    """Todo cliente cadastrado (instalação, manutenção, contínua, ISS/IMS) ganha seu centro de custo."""
    if name in ("instalacao", "manutencao", "continua", "seguros"):
        from . import centros
        centros.sincronizar_linha(con, name, rid)


def insert(con, name: str, payload: dict) -> int:
    d = clean(name, payload)
    cols = list(d.keys())
    with db.WRITE_LOCK:
        cur = con.execute(f"INSERT INTO {name} ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                          [d[c] for c in cols])
        con.commit()
        rid = cur.lastrowid
    _centro(con, name, rid)
    if name == "preventiva":
        from . import preventiva                 # contrato novo: já nasce com os boletos (valor total ÷ nº de parcelas)
        preventiva.gerar_boletos(con, rid)
    elif name == "continua" and d.get("contrato_id") and not payload.get("_gerado"):
        from . import preventiva                 # boleto a mais no contrato: custos de novo em partes iguais
        preventiva.redistribuir_custos(con, d["contrato_id"])
    return rid


def update(con, name: str, rid: int, payload: dict) -> None:
    d = clean(name, payload)
    if not d:
        return
    from . import trilha
    with db.WRITE_LOCK:
        antes = trilha.linha(con, name, rid)
        con.execute(f"UPDATE {name} SET {','.join(c + '=?' for c in d)} WHERE id=?", [*d.values(), rid])
        if antes is not None:                    # quem mudou o quê (auditoria 19/11/2026, A1)
            trilha.registrar(con, "alterar", name, rid, antes, trilha.linha(con, name, rid))
        con.commit()
    _centro(con, name, rid)
    if name == "preventiva":
        from . import preventiva                 # repete cliente/empresa nos boletos e divide de novo os custos alterados
        preventiva.depois_de_salvar(con, rid, None, d)
    if d.get("estoque_manual") == 0:
        from . import estoque                     # voltou para automático: refaz a soma das requisições
        estoque.sincronizar_projetos(con)


def delete(con, name: str, rid: int) -> None:
    from . import trilha
    contrato = None
    if name == "preventiva":
        from . import preventiva
        preventiva.pode_excluir(con, rid)        # ValueError: boleto recebido ou conciliado
        for b in preventiva.boletos(con, rid):
            delete(con, "continua", b["id"])
    elif name == "continua":
        r = con.execute("SELECT contrato_id FROM continua WHERE id=?", (rid,)).fetchone()
        contrato = r["contrato_id"] if r else None
    with db.WRITE_LOCK:
        antes = trilha.linha(con, name, rid)
        con.execute(f"DELETE FROM {name} WHERE id=?", (rid,))
        if name in ("seguros", "preventiva"):    # o período anterior deixa de apontar para este
            con.execute(f"UPDATE {name} SET renovado_para=NULL WHERE renovado_para=?", (rid,))
        if antes is not None:
            trilha.registrar(con, "excluir", name, rid, antes, None)
        con.commit()
    if contrato:
        from . import preventiva
        preventiva.redistribuir_custos(con, contrato)
