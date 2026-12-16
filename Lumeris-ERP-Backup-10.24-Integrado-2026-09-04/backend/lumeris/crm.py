"""CRM — oportunidades, pipelines, etapas, interações e tarefas.

Fluxo real:
  Oportunidade (aberta) → etapas → Ganha → cria Projeto (instalacao/manutencao)
  Projeto gerado fica vinculado em projeto_tab + projeto_id.
"""
from __future__ import annotations

import json
from typing import Any

from . import db
from .db import agora_txt, transacao_imediata


def _con():
    return db.connect()


# ---------- Pipelines e etapas ----------

def listar_pipelines(con=None) -> list[dict]:
    c = con or _con()
    rows = c.execute(
        "SELECT id, nome, ativo, ordem FROM crm_pipelines WHERE ativo=1 ORDER BY ordem, nome"
    ).fetchall()
    return [dict(r) for r in rows]


def listar_etapas(pipeline_id: int | None = None, con=None) -> list[dict]:
    c = con or _con()
    if pipeline_id:
        rows = c.execute(
            "SELECT * FROM crm_etapas WHERE pipeline_id=? AND ativo=1 ORDER BY ordem",
            (pipeline_id,),
        ).fetchall()
    else:
        rows = c.execute(
            "SELECT * FROM crm_etapas WHERE ativo=1 ORDER BY pipeline_id, ordem"
        ).fetchall()
    return [dict(r) for r in rows]


# ---------- Oportunidades ----------

def listar_oportunidades(filtros: dict | None = None, con=None) -> list[dict]:
    c = con or _con()
    f = filtros or {}
    sql = "SELECT * FROM crm_oportunidades WHERE 1=1"
    args: list[Any] = []

    if f.get("pipeline_id"):
        sql += " AND pipeline_id=?"
        args.append(f["pipeline_id"])
    if f.get("etapa_id"):
        sql += " AND etapa_id=?"
        args.append(f["etapa_id"])
    if f.get("status"):
        sql += " AND status=?"
        args.append(f["status"])
    if f.get("responsavel"):
        sql += " AND responsavel=?"
        args.append(f["responsavel"])
    if f.get("busca"):
        q = f"%{f['busca'].strip()}%"
        sql += " AND (titulo LIKE ? OR cliente_nome LIKE ? OR telefone LIKE ? OR codigo LIKE ? OR cidade LIKE ?)"
        args.extend([q, q, q, q, q])
    if f.get("data_inicio"):
        campo = "data_fechamento" if f.get("filtro_data") == "fechamento" else "data_criacao"
        sql += f" AND {campo}>=?"
        args.append(f["data_inicio"])
    if f.get("data_fim"):
        campo = "data_fechamento" if f.get("filtro_data") == "fechamento" else "data_criacao"
        sql += f" AND {campo}<=?"
        args.append(f["data_fim"])
    if f.get("valor_min") is not None:
        sql += " AND valor>=?"
        args.append(float(f["valor_min"]))
    if f.get("valor_max") is not None:
        sql += " AND valor<=?"
        args.append(float(f["valor_max"]))

    sql += " ORDER BY COALESCE(data_previsao, data_criacao) DESC, id DESC"
    rows = c.execute(sql, args).fetchall()
    return [dict(r) for r in rows]


def obter_oportunidade(oid: int, con=None) -> dict | None:
    c = con or _con()
    r = c.execute("SELECT * FROM crm_oportunidades WHERE id=?", (oid,)).fetchone()
    return dict(r) if r else None


def criar_oportunidade(dados: dict, usuario: str = "") -> dict:
    agora = agora_txt()
    with transacao_imediata(_con()) as c:
        cur = c.execute(
            """INSERT INTO crm_oportunidades (
                codigo, pipeline_id, etapa_id, titulo, cliente_nome, cliente_id,
                telefone, email, cidade, valor, probabilidade, responsavel, origem,
                data_criacao, data_previsao, status, observacao,
                criado_em, atualizado_em, criado_por, atualizado_por
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                dados.get("codigo") or None,
                dados.get("pipeline_id") or 1,
                dados.get("etapa_id"),
                (dados.get("titulo") or "").strip() or "Sem título",
                dados.get("cliente_nome"),
                dados.get("cliente_id"),
                dados.get("telefone"),
                dados.get("email"),
                dados.get("cidade"),
                float(dados.get("valor") or 0),
                int(dados.get("probabilidade") or 0),
                dados.get("responsavel") or usuario,
                dados.get("origem"),
                dados.get("data_criacao") or agora[:10],
                dados.get("data_previsao"),
                dados.get("status") or "aberta",
                dados.get("observacao"),
                agora,
                agora,
                usuario,
                usuario,
            ),
        )
        oid = cur.lastrowid
        # primeira interação automática
        c.execute(
            """INSERT INTO crm_interacoes (oportunidade_id, tipo, data, descricao, usuario, criado_em)
               VALUES (?,?,?,?,?,?)""",
            (oid, "nota", agora[:10], "Oportunidade criada", usuario, agora),
        )
    return obter_oportunidade(oid) or {"id": oid}


def atualizar_oportunidade(oid: int, dados: dict, usuario: str = "") -> dict | None:
    atual = obter_oportunidade(oid)
    if not atual:
        return None
    agora = agora_txt()
    campos = [
        "codigo", "pipeline_id", "etapa_id", "titulo", "cliente_nome", "cliente_id",
        "telefone", "email", "cidade", "valor", "probabilidade", "responsavel", "origem",
        "data_previsao", "status", "motivo_perda", "observacao",
    ]
    sets = []
    args: list[Any] = []
    for k in campos:
        if k in dados:
            sets.append(f"{k}=?")
            val = dados[k]
            if k == "valor":
                val = float(val or 0)
            if k == "probabilidade":
                val = int(val or 0)
            args.append(val)
    if not sets:
        return atual
    sets.append("atualizado_em=?")
    args.append(agora)
    sets.append("atualizado_por=?")
    args.append(usuario)
    args.append(oid)

    etapa_mudou = "etapa_id" in dados and dados["etapa_id"] != atual.get("etapa_id")
    status_mudou = "status" in dados and dados["status"] != atual.get("status")

    with transacao_imediata(_con()) as c:
        c.execute(f"UPDATE crm_oportunidades SET {', '.join(sets)} WHERE id=?", args)
        if etapa_mudou or status_mudou:
            desc = []
            if etapa_mudou:
                desc.append(f"Etapa alterada ({atual.get('etapa_id')} → {dados.get('etapa_id')})")
            if status_mudou:
                desc.append(f"Status: {atual.get('status')} → {dados.get('status')}")
            c.execute(
                """INSERT INTO crm_interacoes (oportunidade_id, tipo, data, descricao, usuario, criado_em)
                   VALUES (?,?,?,?,?,?)""",
                (oid, "mudanca_etapa", agora[:10], "; ".join(desc), usuario, agora),
            )
            # se virou ganha/perdida, grava data_fechamento
            if dados.get("status") in ("ganha", "perdida") and not atual.get("data_fechamento"):
                c.execute(
                    "UPDATE crm_oportunidades SET data_fechamento=? WHERE id=?",
                    (agora[:10], oid),
                )
    return obter_oportunidade(oid)


def mover_etapa(oid: int, etapa_id: int, usuario: str = "") -> dict | None:
    """Atalho para drag-and-drop no kanban. Se a etapa for tipo=ganha/perdida, atualiza status."""
    con = _con()
    etapa = con.execute("SELECT * FROM crm_etapas WHERE id=?", (etapa_id,)).fetchone()
    if not etapa:
        return None
    dados: dict[str, Any] = {"etapa_id": etapa_id, "pipeline_id": etapa["pipeline_id"]}
    if etapa["tipo"] == "ganha":
        dados["status"] = "ganha"
    elif etapa["tipo"] == "perdida":
        dados["status"] = "perdida"
    else:
        dados["status"] = "aberta"
    return atualizar_oportunidade(oid, dados, usuario)


# ---------- Converter oportunidade ganha em Projeto ----------

def converter_em_projeto(
    oid: int,
    tab: str = "instalacao",
    extras: dict | None = None,
    usuario: str = "",
) -> dict:
    """
    Cria um registro na tabela de projetos da App 2 (instalacao/manutencao/...)
    e vincula na oportunidade.

    tab: instalacao | manutencao | continua | preventiva | ...
    """
    op = obter_oportunidade(oid)
    if not op:
        raise ValueError("oportunidade_nao_encontrada")
    if op.get("projeto_id"):
        return {
            "ok": True,
            "ja_vinculado": True,
            "projeto_tab": op["projeto_tab"],
            "projeto_id": op["projeto_id"],
            "oportunidade": op,
        }

    agora = agora_txt()
    ex = extras or {}
    cliente = op.get("cliente_nome") or ex.get("cliente") or ""
    valor = float(ex.get("venda_valor") or op.get("valor") or 0)

    with transacao_imediata(_con()) as c:
        if tab == "instalacao":
            cur = c.execute(
                """INSERT INTO instalacao (
                    id_projeto, cliente, data, venda_valor, status_fin, status_nf,
                    empresa, observacao, equipe
                ) VALUES (?,?,?,?,?,?,?,?,?)""",
                (
                    ex.get("id_projeto") or f"CRM-{oid}",
                    cliente,
                    agora[:10],
                    valor,
                    ex.get("status_fin") or "EM ANDAMENTO",
                    ex.get("status_nf") or "NÃO EMITIDA",
                    ex.get("empresa") or "LUMERIS",
                    f"Origem CRM #{oid}" + (f" — {op.get('observacao')}" if op.get("observacao") else ""),
                    ex.get("equipe") or "Terceirizada",
                ),
            )
        elif tab == "manutencao":
            cur = c.execute(
                """INSERT INTO manutencao (
                    id_projeto, cliente, data, venda_valor, status_fin, status_nf,
                    empresa, observacao, equipe
                ) VALUES (?,?,?,?,?,?,?,?,?)""",
                (
                    ex.get("id_projeto") or f"CRM-{oid}",
                    cliente,
                    agora[:10],
                    valor,
                    ex.get("status_fin") or "EM ANDAMENTO",
                    ex.get("status_nf") or "NÃO EMITIDA",
                    ex.get("empresa") or "LUMERIS",
                    f"Origem CRM #{oid}",
                    ex.get("equipe") or "Terceirizada",
                ),
            )
        else:
            raise ValueError(f"tab_projeto_nao_suportada:{tab}")

        projeto_id = cur.lastrowid
        c.execute(
            """UPDATE crm_oportunidades
               SET projeto_id=?, projeto_tab=?, status='ganha',
                   data_fechamento=COALESCE(data_fechamento, ?),
                   atualizado_em=?, atualizado_por=?
               WHERE id=?""",
            (projeto_id, tab, agora[:10], agora, usuario, oid),
        )
        c.execute(
            """INSERT INTO crm_interacoes (oportunidade_id, tipo, data, descricao, usuario, criado_em)
               VALUES (?,?,?,?,?,?)""",
            (
                oid,
                "nota",
                agora[:10],
                f"Convertida em projeto {tab} #{projeto_id}",
                usuario,
                agora,
            ),
        )

    return {
        "ok": True,
        "projeto_tab": tab,
        "projeto_id": projeto_id,
        "oportunidade": obter_oportunidade(oid),
    }


# ---------- Interações e tarefas ----------

def listar_interacoes(oid: int, con=None) -> list[dict]:
    c = con or _con()
    rows = c.execute(
        "SELECT * FROM crm_interacoes WHERE oportunidade_id=? ORDER BY data DESC, id DESC",
        (oid,),
    ).fetchall()
    return [dict(r) for r in rows]


def adicionar_interacao(oid: int, dados: dict, usuario: str = "") -> dict:
    agora = agora_txt()
    with transacao_imediata(_con()) as c:
        cur = c.execute(
            """INSERT INTO crm_interacoes (oportunidade_id, tipo, data, descricao, usuario, criado_em)
               VALUES (?,?,?,?,?,?)""",
            (
                oid,
                dados.get("tipo") or "nota",
                dados.get("data") or agora[:10],
                dados.get("descricao") or "",
                usuario or dados.get("usuario") or "",
                agora,
            ),
        )
        iid = cur.lastrowid
    return {"id": iid, "oportunidade_id": oid}


def listar_tarefas(oid: int | None = None, so_abertas: bool = False, con=None) -> list[dict]:
    c = con or _con()
    sql = "SELECT * FROM crm_tarefas WHERE 1=1"
    args: list[Any] = []
    if oid is not None:
        sql += " AND oportunidade_id=?"
        args.append(oid)
    if so_abertas:
        sql += " AND concluida=0"
    sql += " ORDER BY vencimento IS NULL, vencimento, id"
    return [dict(r) for r in c.execute(sql, args).fetchall()]


def resumo_kanban(pipeline_id: int = 1, con=None) -> dict:
    """Contagem e valor por etapa — para o cabeçalho do kanban."""
    c = con or _con()
    etapas = listar_etapas(pipeline_id, c)
    out = []
    for e in etapas:
        row = c.execute(
            """SELECT COUNT(*) AS qtd, COALESCE(SUM(valor),0) AS total
               FROM crm_oportunidades
               WHERE pipeline_id=? AND etapa_id=? AND status!='cancelada'""",
            (pipeline_id, e["id"]),
        ).fetchone()
        out.append({
            **e,
            "quantidade": row["qtd"] if row else 0,
            "valor_total": row["total"] if row else 0,
        })
    return {"pipeline_id": pipeline_id, "etapas": out}
