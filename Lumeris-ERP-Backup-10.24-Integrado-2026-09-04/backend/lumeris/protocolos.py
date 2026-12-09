"""Central de Protocolos e Concessionárias (8/12/2026), no padrão do ERP oficial.

Toda comunicação com as concessionárias, com ou sem projeto ligado: número interno (PRT-0001), número do protocolo na
concessionária (até 15 caracteres), tipo de atividade, concessionária, cliente, cidade, UC, projeto (opcional), condição,
status, responsável, prioridade, data de abertura, prazo informado pela concessionária, data prevista e observações.

A condição "Em atraso" não se grava: é calculada (aberto com o prazo da concessionária vencido). Status de encerramento
(concluído, cancelado...) fecham a condição sozinhos. Concessionárias e tipos de atividade são listas editáveis.
Tudo o que grava passa pela trilha.
"""
from __future__ import annotations

import datetime as dt

from . import db, trilha
from .util import iso

STATUS = ("Não se aplica", "Novo", "Em preparação", "Protocolado", "Em análise", "Aguardando documentos",
          "Aguardando cliente", "Aguardando concessionária", "Pendência técnica", "Projeto aprovado", "Projeto reprovado",
          "Instalação liberada", "Concluído", "Cancelado", "Medidor substituído", "Indeferido", "Inversão de fluxo",
          "Projeto cancelado", "Ligação concluída", "Cadastro atualizado")
TOM = {"Protocolado": "warn", "Em análise": "warn", "Aguardando documentos": "warn", "Aguardando cliente": "warn",
       "Aguardando concessionária": "warn", "Inversão de fluxo": "warn", "Pendência técnica": "bad",
       "Projeto reprovado": "bad", "Cancelado": "bad", "Indeferido": "bad", "Projeto cancelado": "bad",
       "Projeto aprovado": "ok", "Instalação liberada": "ok", "Concluído": "ok", "Medidor substituído": "ok",
       "Ligação concluída": "ok", "Cadastro atualizado": "ok"}
CANCELADOS = {"Cancelado", "Projeto cancelado", "Indeferido"}
FECHADOS = {"Não se aplica", "Projeto reprovado", "Instalação liberada", "Concluído", "Medidor substituído",
            "Ligação concluída", "Cadastro atualizado"}
CONDICOES = {"aberto": "Aberto", "atrasado": "Em atraso", "cancelado": "Cancelado", "fechado": "Fechado"}
PRIORIDADES = {"baixa": "Baixa", "media": "Média", "alta": "Alta"}
PARADO_DIAS = 15
# os status antigos (versão de 7/12/2026) viram os do oficial
ANTIGOS = {"ABERTO": "Novo", "EM ANÁLISE": "Em análise", "PENDÊNCIA": "Pendência técnica", "APROVADO": "Projeto aprovado",
           "REPROVADO": "Projeto reprovado", "CANCELADO": "Cancelado"}
TIPOS_PADRAO = ("Consulta de viabilidade", "Homologação", "Troca de medidor", "Troca de titularidade", "Ligação nova",
                "Aumento de carga", "Alteração de demanda", "ART", "Prefeitura", "Outro")
CONCESSIONARIAS_PADRAO = ("CPFL Piratininga", "CPFL Paulista", "Elektro (Neoenergia)", "Enel SP")
TABS = ("instalacao", "manutencao", "preventiva", "seguros")

COLUNAS = (("numero_interno", "TEXT"), ("concessionaria", "TEXT"), ("cliente_nome", "TEXT"), ("cliente_id", "INTEGER"),
           ("cidade", "TEXT"), ("uc", "TEXT"), ("condicao", "TEXT"), ("responsavel", "TEXT"), ("prioridade", "TEXT"),
           ("data_prevista", "TEXT"), ("ultima_mov", "TEXT"), ("checklist", "TEXT"))
# checklist de documentos (8/12/2026, do oficial): cada item é também o controle do documento
CHECKLIST_MODELO = {"homolog": ["ART", "Projeto elétrico", "Procuração", "Documento do cliente", "Conta de energia",
                                "Memorial descritivo", "Formulários da concessionária"]}
SITUACOES_DOC = {"pendente": "Pendente", "enviado": "Enviado", "aprovado": "Aprovado", "rejeitado": "Rejeitado"}
CAMPOS = ("numero_interno", "numero", "tipo", "concessionaria", "cliente_nome", "cliente_id", "cidade", "uc", "vinc_tab",
          "vinc_ref", "condicao", "status", "responsavel", "prioridade", "abertura", "prazo", "data_prevista", "conclusao", "obs",
          "checklist")
SCHEMA_LISTAS = """CREATE TABLE IF NOT EXISTS protocolo_listas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, lista TEXT NOT NULL, nome TEXT NOT NULL, UNIQUE (lista, nome));"""


def garantir(con) -> None:
    """Colunas novas na tabela protocolos (criada em vendas_crm), listas e a troca dos status antigos."""
    cols = {r[1] for r in con.execute("PRAGMA table_info(protocolos)")}
    for c, tipo in COLUNAS:
        if c not in cols:
            con.execute(f"ALTER TABLE protocolos ADD COLUMN {c} {tipo}")
    con.executescript(SCHEMA_LISTAS)
    if not con.execute("SELECT 1 FROM protocolo_listas LIMIT 1").fetchone():
        tipos = list(TIPOS_PADRAO) + [r[0] for r in con.execute("SELECT DISTINCT tipo FROM protocolos WHERE tipo<>''")]
        con.executemany("INSERT INTO protocolo_listas (lista, nome) VALUES ('tipo', ?) ON CONFLICT DO NOTHING",
                        [(t,) for t in tipos])
        con.executemany("INSERT INTO protocolo_listas (lista, nome) VALUES ('concessionaria', ?) ON CONFLICT DO NOTHING",
                        [(c,) for c in CONCESSIONARIAS_PADRAO])
    for velho, novo in ANTIGOS.items():
        con.execute("UPDATE protocolos SET status=? WHERE status=?", (novo, velho))
    con.execute("UPDATE protocolos SET numero_interno='PRT-' || substr('0000' || id, -4) WHERE numero_interno IS NULL")
    con.execute("UPDATE protocolos SET orgao=NULL, concessionaria=orgao WHERE concessionaria IS NULL AND orgao IS NOT NULL")


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _txt(v, limite=200):
    s = " ".join(str(v).split()) if v is not None else ""
    return s[:limite] or None


def listas(con) -> dict:
    out = {"tipo": [], "concessionaria": []}
    for r in con.execute("SELECT id, lista, nome FROM protocolo_listas ORDER BY nome COLLATE NOCASE"):
        out.setdefault(r["lista"], []).append({"id": r["id"], "nome": r["nome"]})
    return out


def salvar_lista(con, d: dict) -> dict:
    lista, nome = d.get("lista"), _txt(d.get("nome"), 80)
    if lista not in ("tipo", "concessionaria") or not nome:
        raise ValueError("Informe o nome.")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO protocolo_listas (lista, nome) VALUES (?,?) ON CONFLICT DO NOTHING", (lista, nome))
        trilha.registrar(con, "criar", "protocolo_listas", f"{lista}:{nome}", None, {"lista": lista, "nome": nome})
        con.commit()
    return listas(con)


def excluir_lista(con, lid: int) -> dict:
    with db.WRITE_LOCK:
        antes = con.execute("SELECT * FROM protocolo_listas WHERE id=?", (int(lid),)).fetchone()
        if antes:
            con.execute("DELETE FROM protocolo_listas WHERE id=?", (int(lid),))
            trilha.registrar(con, "excluir", "protocolo_listas", lid, dict(antes), None)
        con.commit()
    return listas(con)


def _status(v):
    s = str(v or "").strip()
    if s.upper() in ANTIGOS:
        return ANTIGOS[s.upper()]
    for st in STATUS:
        if st.casefold() == s.casefold():
            return st
    raise ValueError("Status inválido.")


def _limpa(d: dict, parcial=False) -> dict:
    out = {}
    for k in CAMPOS:
        if k not in d:
            continue
        v = d[k]
        if k in ("vinc_ref", "cliente_id"):
            out[k] = int(v) if str(v or "").strip().isdigit() else None
        elif k in ("abertura", "prazo", "data_prevista", "conclusao"):
            out[k] = iso(v)
        elif k == "numero":
            out[k] = _txt(v, 15)
        elif k == "obs":
            out[k] = (str(v or "").strip()[:2000]) or None
        elif k == "checklist":
            out[k] = _checklist(v)
        else:
            out[k] = _txt(v)
    if out.get("vinc_tab") not in (None, *TABS):
        raise ValueError("Projeto inválido.")
    if "vinc_tab" in out and not out.get("vinc_ref"):
        out["vinc_tab"] = None
    if "status" in out:
        out["status"] = _status(out["status"] or "Novo")
    if "condicao" in out:
        out["condicao"] = (out["condicao"] or "aberto").lower()
        if out["condicao"] == "atrasado":        # atraso é calculado; quem escolhe "Em atraso" grava aberto
            out["condicao"] = "aberto"
        if out["condicao"] not in CONDICOES:
            raise ValueError("Condição inválida.")
    if "prioridade" in out:
        out["prioridade"] = (out["prioridade"] or "media").lower()
        if out["prioridade"] not in PRIORIDADES:
            raise ValueError("Prioridade inválida.")
    if not parcial and not out.get("tipo"):
        raise ValueError("Informe o tipo de atividade.")
    return out


def _checklist(v) -> str | None:
    import json
    itens = v if isinstance(v, list) else json.loads(v or "[]") if isinstance(v, str) else []
    out = []
    for it in itens[:40]:
        nome = " ".join(str((it or {}).get("nome") or "").split())[:80]
        sit = str((it or {}).get("situacao") or "pendente")
        if nome:
            out.append({"nome": nome, "situacao": sit if sit in SITUACOES_DOC else "pendente"})
    return json.dumps(out, ensure_ascii=False) if out else None


def modelo_checklist(tipo) -> list[dict]:
    t = str(tipo or "").lower()
    for chave, itens in CHECKLIST_MODELO.items():
        if chave in t:
            return [{"nome": n, "situacao": "pendente"} for n in itens]
    return []


def condicao(r: dict, hoje: str | None = None) -> str:
    hoje = hoje or dt.date.today().isoformat()
    c = (r.get("condicao") or "aberto").lower()
    if c in ("cancelado", "fechado"):
        return c
    if r.get("status") in CANCELADOS:
        return "cancelado"
    if r.get("status") in FECHADOS:
        return "fechado"
    return "atrasado" if r.get("prazo") and r["prazo"] < hoje else "aberto"


def _projeto(con, tab, ref):
    if tab not in TABS or not ref:
        return None
    campo = "id_contrato" if tab == "preventiva" else "numero" if tab == "seguros" else "id_projeto"
    r = con.execute(f"SELECT {campo} AS cod, cliente FROM {tab} WHERE id=?", (ref,)).fetchone()
    return dict(r) if r else None


def listar(con) -> list[dict]:
    hoje = dt.date.today()
    import json
    rows = [dict(r) for r in con.execute("SELECT * FROM protocolos ORDER BY id DESC")]
    for r in rows:
        r["checklist"] = json.loads(r.get("checklist") or "[]")
        r["docs_pendentes"] = sum(1 for c in r["checklist"] if c["situacao"] in ("pendente", "rejeitado"))
        r["condicao_atual"] = condicao(r, hoje.isoformat())
        r["atrasado"] = r["condicao_atual"] == "atrasado"
        r["coluna"] = r["status"]
        r["tom"] = TOM.get(r["status"], "")
        p = _projeto(con, r.get("vinc_tab"), r.get("vinc_ref"))
        r["projeto"] = p["cod"] if p else None
        r["cliente"] = r.get("cliente_nome") or (p["cliente"] if p else None)
        r["dias_prazo"] = (dt.date.fromisoformat(r["prazo"]) - hoje).days if r.get("prazo") else None
        mov = (r.get("ultima_mov") or r.get("atualizado_em") or r.get("criado_em") or "")[:10]
        r["ultima_mov"] = mov or None
        r["parado"] = bool(mov) and r["condicao_atual"] in ("aberto", "atrasado") and (hoje - dt.date.fromisoformat(mov)).days > PARADO_DIAS
    return rows


def _proximo_interno(con) -> str:
    n = 0
    for (v,) in con.execute("SELECT numero_interno FROM protocolos WHERE numero_interno LIKE 'PRT-%'"):
        tail = str(v)[4:]
        if tail.isdigit():
            n = max(n, int(tail))
    return f"PRT-{n + 1:04d}"


def salvar(con, d: dict, pid: int | None = None) -> dict:
    p = _limpa(d, parcial=pid is not None)
    if p.get("vinc_tab") and p.get("vinc_ref") and not _projeto(con, p["vinc_tab"], p["vinc_ref"]):
        raise ValueError("Projeto não encontrado.")
    agora = _agora()
    with db.WRITE_LOCK:
        if pid is None:
            p.setdefault("status", "Novo")
            p.setdefault("condicao", "aberto")
            p.setdefault("prioridade", "media")
            p["abertura"] = p.get("abertura") or dt.date.today().isoformat()
            if not p.get("checklist") and modelo_checklist(p.get("tipo")):
                p["checklist"] = _checklist(modelo_checklist(p.get("tipo")))
            p["numero_interno"] = _proximo_interno(con)        # o servidor numera; o da tela é só sugestão
            p.update(criado_por=trilha.lancador(), criado_em=agora, atualizado_em=agora, ultima_mov=agora)
            cols = list(p)
            pid = con.execute(f"INSERT INTO protocolos ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                              [p[c] for c in cols]).lastrowid
            trilha.registrar(con, "criar", "protocolos", pid, None, p)
        else:
            antes = con.execute("SELECT * FROM protocolos WHERE id=?", (int(pid),)).fetchone()
            if not antes:
                raise LookupError("Protocolo não encontrado.")
            p.pop("numero_interno", None)
            if p:
                p["atualizado_em"] = agora
                if any(p.get(k) != antes[k] for k in ("status", "condicao")):
                    p["ultima_mov"] = agora
                con.execute(f"UPDATE protocolos SET {','.join(c + '=?' for c in p)} WHERE id=?", [*p.values(), int(pid)])
                trilha.registrar(con, "alterar", "protocolos", pid, dict(antes),
                                 dict(con.execute("SELECT * FROM protocolos WHERE id=?", (int(pid),)).fetchone()))
        con.commit()
    final = next(r for r in listar(con) if r["id"] == pid)
    from . import projeto_status              # homologação concluída marca o projeto (bonificação) - 8/12/2026
    projeto_status.homologado_pelo_protocolo(con, final)
    return final


def excluir(con, pid: int) -> dict:
    with db.WRITE_LOCK:
        antes = con.execute("SELECT * FROM protocolos WHERE id=?", (int(pid),)).fetchone()
        if not antes:
            raise LookupError("Protocolo não encontrado.")
        con.execute("DELETE FROM protocolos WHERE id=?", (int(pid),))
        trilha.registrar(con, "excluir", "protocolos", pid, dict(antes), None)
        con.commit()
    return {"ok": True}


def historico(con, pid: int) -> list[dict]:
    return [dict(r) for r in con.execute(
        "SELECT quando, papel, acao, antes, depois FROM trilha WHERE tabela='protocolos' AND ref=? ORDER BY id DESC LIMIT 50",
        (str(pid),))]


def projetos(con) -> list[dict]:
    """Projetos para ligar ao protocolo (instalação e manutenção), com o cliente e a cidade para preencher sozinho."""
    out = []
    for tab in ("instalacao", "manutencao"):
        cols = {r[1] for r in con.execute(f"PRAGMA table_info({tab})")}
        cid = "cidade" if "cidade" in cols else "NULL"
        for r in con.execute(f"SELECT id, id_projeto, cliente, cliente_id, {cid} AS cidade FROM {tab} ORDER BY id DESC LIMIT 800"):
            out.append({"vinc_tab": tab, "vinc_ref": r["id"], "codigo": r["id_projeto"], "cliente": r["cliente"],
                        "cliente_id": r["cliente_id"], "cidade": r["cidade"]})
    return out


def opcoes(con) -> dict:
    from .agenda import pessoas
    return {"status": [{"nome": s, "tom": TOM.get(s, "")} for s in STATUS], "condicoes": CONDICOES, "prioridades": PRIORIDADES,
            "situacoes_doc": SITUACOES_DOC, "modelos_checklist": CHECKLIST_MODELO,
            "listas": listas(con), "proximo": _proximo_interno(con), "projetos": projetos(con),
            "responsaveis": [p["nome"] for p in pessoas(con)] if trilha.chefe() or trilha.gestor() else
            ([trilha.usuario()["nome"]] if trilha.usuario() else []),
            "clientes": [{"id": r["id"], "nome": r["nome"]} for r in con.execute(
                "SELECT id, nome FROM fiscal_tomadores ORDER BY nome COLLATE NOCASE LIMIT 3000")]}


def rota(method, parts, q, body, con):
    """/api/obras/protocolos[/id[/historico]] e /api/obras/protocolos-opcoes, /api/obras/protocolos-listas[/id]."""
    sub = parts[1]
    rid = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    if sub == "protocolos-opcoes" and method == "GET":
        return opcoes(con)
    if sub == "protocolos-listas":
        if method == "POST":
            return salvar_lista(con, body)
        if method == "DELETE" and rid is not None:
            return excluir_lista(con, rid)
        return listas(con)
    if rid is None:
        if method == "GET":
            return listar(con)
        if method == "POST":
            return salvar(con, body)
    else:
        if len(parts) == 4 and parts[3] == "historico" and method == "GET":
            return historico(con, rid)
        if method == "PUT":
            return salvar(con, body, rid)
        if method == "DELETE":
            return excluir(con, rid)
    raise LookupError("Rota não encontrada.")
