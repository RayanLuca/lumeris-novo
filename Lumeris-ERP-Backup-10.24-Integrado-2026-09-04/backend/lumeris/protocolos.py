"""Protocolos — vinculados a projetos (instalação, manutenção, etc.).

Fluxo real:
  Projeto criado → abre protocolo(s) necessários (homologação, vistoria, ART…)
  Status do protocolo alimenta a execução do projeto e a liberação de material.
"""
from __future__ import annotations

from typing import Any

from . import db
from .db import agora_txt, transacao_imediata


def _con():
    return db.connect()


# ---------- Cadastros auxiliares ----------

def listar_tipos(con=None) -> list[dict]:
    c = con or _con()
    rows = c.execute(
        "SELECT * FROM protocolo_tipos WHERE ativo=1 ORDER BY ordem, nome"
    ).fetchall()
    return [dict(r) for r in rows]


def listar_empresas(con=None) -> list[dict]:
    c = con or _con()
    rows = c.execute(
        "SELECT * FROM protocolo_empresas WHERE ativo=1 ORDER BY nome"
    ).fetchall()
    return [dict(r) for r in rows]


def salvar_empresa(dados: dict) -> dict:
    agora = agora_txt()
    with transacao_imediata(_con()) as c:
        if dados.get("id"):
            c.execute(
                """UPDATE protocolo_empresas
                   SET nome=?, cnpj=?, contato=?, telefone=?, ativo=?
                   WHERE id=?""",
                (
                    dados.get("nome"),
                    dados.get("cnpj"),
                    dados.get("contato"),
                    dados.get("telefone"),
                    int(dados.get("ativo", 1)),
                    dados["id"],
                ),
            )
            eid = dados["id"]
        else:
            cur = c.execute(
                """INSERT INTO protocolo_empresas (nome, cnpj, contato, telefone, ativo)
                   VALUES (?,?,?,?,?)""",
                (
                    dados.get("nome") or "",
                    dados.get("cnpj"),
                    dados.get("contato"),
                    dados.get("telefone"),
                    int(dados.get("ativo", 1)),
                ),
            )
            eid = cur.lastrowid
    return {"id": eid}


# ---------- Protocolos ----------

def listar(filtros: dict | None = None, con=None) -> list[dict]:
    c = con or _con()
    f = filtros or {}
    sql = """
      SELECT p.*,
             t.nome AS tipo_nome,
             e.nome AS empresa_nome
      FROM protocolos p
      LEFT JOIN protocolo_tipos t ON t.id = p.tipo_id
      LEFT JOIN protocolo_empresas e ON e.id = p.empresa_id
      WHERE 1=1
    """
    args: list[Any] = []

    if f.get("status"):
        sql += " AND p.status=?"
        args.append(f["status"])
    if f.get("projeto_tab"):
        sql += " AND p.projeto_tab=?"
        args.append(f["projeto_tab"])
    if f.get("projeto_ref") is not None:
        sql += " AND p.projeto_ref=?"
        args.append(int(f["projeto_ref"]))
    if f.get("tipo_id"):
        sql += " AND p.tipo_id=?"
        args.append(f["tipo_id"])
    if f.get("responsavel"):
        sql += " AND p.responsavel=?"
        args.append(f["responsavel"])
    if f.get("busca"):
        q = f"%{f['busca'].strip()}%"
        sql += " AND (p.codigo LIKE ? OR p.projeto_nome LIKE ? OR p.cliente_nome LIKE ? OR p.protocolo_externo LIKE ?)"
        args.extend([q, q, q, q])
    if f.get("data_inicio"):
        sql += " AND p.data_abertura>=?"
        args.append(f["data_inicio"])
    if f.get("data_fim"):
        sql += " AND p.data_abertura<=?"
        args.append(f["data_fim"])

    sql += " ORDER BY COALESCE(p.data_previsao, p.data_abertura) DESC, p.id DESC"
    return [dict(r) for r in c.execute(sql, args).fetchall()]


def obter(pid: int, con=None) -> dict | None:
    c = con or _con()
    r = c.execute(
        """SELECT p.*, t.nome AS tipo_nome, e.nome AS empresa_nome
           FROM protocolos p
           LEFT JOIN protocolo_tipos t ON t.id = p.tipo_id
           LEFT JOIN protocolo_empresas e ON e.id = p.empresa_id
           WHERE p.id=?""",
        (pid,),
    ).fetchone()
    return dict(r) if r else None


def criar(dados: dict, usuario: str = "") -> dict:
    agora = agora_txt()
    with transacao_imediata(_con()) as c:
        cur = c.execute(
            """INSERT INTO protocolos (
                codigo, projeto_tab, projeto_ref, projeto_nome, cliente_nome,
                tipo_id, empresa_id, status, data_abertura, data_previsao,
                responsavel, protocolo_externo, observacao,
                criado_em, atualizado_em, criado_por
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                dados.get("codigo"),
                dados.get("projeto_tab"),
                dados.get("projeto_ref"),
                dados.get("projeto_nome"),
                dados.get("cliente_nome"),
                dados.get("tipo_id"),
                dados.get("empresa_id"),
                dados.get("status") or "aberto",
                dados.get("data_abertura") or agora[:10],
                dados.get("data_previsao"),
                dados.get("responsavel") or usuario,
                dados.get("protocolo_externo"),
                dados.get("observacao"),
                agora,
                agora,
                usuario,
            ),
        )
        pid = cur.lastrowid
        c.execute(
            """INSERT INTO protocolo_historico
               (protocolo_id, data, status_anterior, status_novo, descricao, usuario, criado_em)
               VALUES (?,?,?,?,?,?,?)""",
            (pid, agora[:10], None, dados.get("status") or "aberto", "Protocolo aberto", usuario, agora),
        )
    return obter(pid) or {"id": pid}


def atualizar(pid: int, dados: dict, usuario: str = "") -> dict | None:
    atual = obter(pid)
    if not atual:
        return None
    agora = agora_txt()
    campos = [
        "codigo", "projeto_tab", "projeto_ref", "projeto_nome", "cliente_nome",
        "tipo_id", "empresa_id", "status", "data_previsao", "data_conclusao",
        "responsavel", "protocolo_externo", "observacao",
    ]
    sets = []
    args: list[Any] = []
    for k in campos:
        if k in dados:
            sets.append(f"{k}=?")
            args.append(dados[k])
    if not sets:
        return atual
    sets.append("atualizado_em=?")
    args.append(agora)
    args.append(pid)

    status_mudou = "status" in dados and dados["status"] != atual.get("status")

    with transacao_imediata(_con()) as c:
        c.execute(f"UPDATE protocolos SET {', '.join(sets)} WHERE id=?", args)
        if status_mudou:
            novo = dados["status"]
            if novo in ("aprovado", "rejeitado", "cancelado") and not dados.get("data_conclusao"):
                c.execute(
                    "UPDATE protocolos SET data_conclusao=? WHERE id=? AND data_conclusao IS NULL",
                    (agora[:10], pid),
                )
            c.execute(
                """INSERT INTO protocolo_historico
                   (protocolo_id, data, status_anterior, status_novo, descricao, usuario, criado_em)
                   VALUES (?,?,?,?,?,?,?)""",
                (
                    pid,
                    agora[:10],
                    atual.get("status"),
                    novo,
                    dados.get("descricao_historico") or f"Status: {atual.get('status')} → {novo}",
                    usuario,
                    agora,
                ),
            )
    return obter(pid)


def historico(pid: int, con=None) -> list[dict]:
    c = con or _con()
    rows = c.execute(
        "SELECT * FROM protocolo_historico WHERE protocolo_id=? ORDER BY id DESC",
        (pid,),
    ).fetchall()
    return [dict(r) for r in rows]


def por_projeto(projeto_tab: str, projeto_ref: int, con=None) -> list[dict]:
    return listar({"projeto_tab": projeto_tab, "projeto_ref": projeto_ref}, con)


def resumo_status(con=None) -> list[dict]:
    """KPIs para o painel / kanban de protocolos."""
    c = con or _con()
    rows = c.execute(
        """SELECT status, COUNT(*) AS qtd
           FROM protocolos
           GROUP BY status
           ORDER BY qtd DESC"""
    ).fetchall()
    return [dict(r) for r in rows]


def criar_padrao_para_projeto(
    projeto_tab: str,
    projeto_ref: int,
    projeto_nome: str = "",
    cliente_nome: str = "",
    tipos_ids: list[int] | None = None,
    usuario: str = "",
) -> list[dict]:
    """
    Abre os protocolos padrão de um projeto de instalação.
    Por padrão: Homologação (1) + Vistoria (2) + ART (3).
    """
    ids = tipos_ids or [1, 2, 3]
    criados = []
    for tid in ids:
        criados.append(
            criar(
                {
                    "projeto_tab": projeto_tab,
                    "projeto_ref": projeto_ref,
                    "projeto_nome": projeto_nome,
                    "cliente_nome": cliente_nome,
                    "tipo_id": tid,
                    "status": "aberto",
                },
                usuario=usuario,
            )
        )
    return criados
