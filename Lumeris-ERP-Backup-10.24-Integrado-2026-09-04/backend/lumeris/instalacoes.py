"""Instalações (8/12/2026), no padrão do ERP oficial, melhorada: agenda e desempenho dos serviços de campo.

Serviço = instalação de projeto, ampliação, manutenção preventiva/corretiva, retrabalho, pós-venda, modificação de
sistema ou projeto; ligado (ou não) a um projeto do Financeiro. Prazos padrão do oficial: 15 dias úteis da entrada até a
execução e 2 dias úteis depois da conclusão para o contato de pós-venda.

O custo da equipe própria vem do Controle de presença (dias lançados no projeto); o custo de referência da terceirizada
é digitado. A diferença é a "eficiência da mão de obra".

Serviço "Instalação de projeto" programado / em andamento / concluído avança o Status dos projetos (projeto_status).
"""
from __future__ import annotations

import datetime as dt

from . import db, trilha
from .util import iso, num

TIPOS = {"instalacao_projeto": "Instalação de projeto", "ampliacao": "Ampliação", "manutencao_preventiva": "Manutenção preventiva",
         "manutencao_corretiva": "Manutenção corretiva", "retrabalho": "Retrabalho", "pos_venda": "Pós venda",
         "modificacao_sistema": "Modificação de sistema", "projeto": "Projeto"}
STATUS = {"sem_programacao": "Sem programação", "aguardando_projeto": "Aguardando projeto", "aguardando_material": "Aguardando material",
          "aguardando_cliente": "Aguardando cliente", "aguardando_concessionaria": "Aguardando concessionária",
          "aguardando_fabricante": "Aguardando fabricante", "aguardando_instalacao": "Aguardando instalação",
          "aguardando_entrega_tecnica": "Aguardando entrega técnica", "programada": "Programada", "em_andamento": "Em andamento",
          "concluida": "Concluída", "pendente": "Pendente", "cancelada": "Cancelada"}
FECHADOS = {"concluida", "cancelada"}
EQUIPES = {"propria": "Equipe própria", "terceirizada": "Terceirizada", "mista": "Mista"}
PRAZO_DIAS_UTEIS, POSVENDA_DIAS_UTEIS = 15, 2
TABS = ("instalacao", "manutencao")

SCHEMA = """CREATE TABLE IF NOT EXISTS servicos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, vinc_tab TEXT, vinc_ref INTEGER, cliente TEXT, tipo TEXT NOT NULL,
    equipe_tipo TEXT, responsavel TEXT, status TEXT NOT NULL DEFAULT 'sem_programacao', data_entrada TEXT, prazo_limite TEXT,
    data_prevista TEXT, data_certa INTEGER DEFAULT 0, data_conclusao TEXT, placas REAL, custo_terceiro REAL,
    posvenda_prazo TEXT, posvenda_feito TEXT, obs TEXT, conclusao TEXT, criado_por TEXT, criado_em TEXT, atualizado_em TEXT);"""
CAMPOS = ("vinc_tab", "vinc_ref", "cliente", "tipo", "equipe_tipo", "responsavel", "status", "data_entrada", "prazo_limite",
          "data_prevista", "data_certa", "data_conclusao", "placas", "custo_terceiro", "posvenda_prazo", "posvenda_feito", "obs",
          "conclusao")
DATAS = {"data_entrada", "prazo_limite", "data_prevista", "data_conclusao", "posvenda_prazo", "posvenda_feito"}


def garantir(con) -> None:
    con.executescript(SCHEMA)


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def mais_dias_uteis(data: str, n: int) -> str:
    d = dt.date.fromisoformat(data[:10])
    while n > 0:
        d += dt.timedelta(days=1)
        if d.weekday() < 5:
            n -= 1
    return d.isoformat()


def _projeto(con, tab, ref):
    if tab not in TABS or not ref:
        return None
    r = con.execute(f"SELECT id_projeto, cliente, modulos FROM {tab} WHERE id=?" if tab == "instalacao"
                    else f"SELECT id_projeto, cliente, NULL AS modulos FROM {tab} WHERE id=?", (ref,)).fetchone()
    return dict(r) if r else None


def _limpa(d: dict, parcial=False) -> dict:
    out = {}
    for k in CAMPOS:
        if k not in d:
            continue
        v = d[k]
        if k in DATAS:
            out[k] = iso(v)
        elif k == "vinc_ref":
            out[k] = int(v) if str(v or "").isdigit() else None
        elif k in ("placas", "custo_terceiro"):
            out[k] = round(num(v), 2) if str(v if v is not None else "").strip() != "" else None
        elif k == "data_certa":
            out[k] = 1 if v in (1, True, "1", "true") else 0
        elif k in ("obs", "conclusao"):
            out[k] = str(v or "").strip()[:3000] or None
        else:
            out[k] = " ".join(str(v or "").split())[:200] or None
    if out.get("vinc_tab") not in (None, *TABS):
        raise ValueError("Projeto inválido.")
    if "vinc_tab" in out and not out.get("vinc_ref"):
        out["vinc_tab"] = None
    if "tipo" in out and out["tipo"] not in TIPOS:
        raise ValueError("Tipo de serviço inválido.")
    if "status" in out and out["status"] not in STATUS:
        raise ValueError("Status inválido.")
    if "equipe_tipo" in out and out["equipe_tipo"] not in (None, *EQUIPES):
        raise ValueError("Tipo de equipe inválido.")
    if not parcial and not out.get("tipo"):
        raise ValueError("Informe o tipo de serviço.")
    return out


def listar(con) -> dict:
    from .pessoas_folha import mao_obra_projetos
    try:
        mo = mao_obra_projetos(con)
    except Exception:                          # sem presença lançada
        mo = {}
    hoje = dt.date.today().isoformat()
    rows = []
    for r in con.execute("SELECT * FROM servicos ORDER BY COALESCE(data_prevista, data_entrada) DESC, id DESC"):
        x = dict(r)
        p = _projeto(con, x["vinc_tab"], x["vinc_ref"])
        x["projeto"] = p["id_projeto"] if p else None
        x["cliente"] = x["cliente"] or (p["cliente"] if p else None)
        aberto = x["status"] not in FECHADOS
        x["atrasado"] = bool(aberto and x["prazo_limite"] and x["prazo_limite"] < hoje)
        x["posvenda_pendente"] = x["status"] == "concluida" and not x["posvenda_feito"]
        x["posvenda_atrasado"] = bool(x["posvenda_pendente"] and x["posvenda_prazo"] and x["posvenda_prazo"] < hoje)
        x["sem_programacao"] = aberto and not x["data_prevista"] and not x["responsavel"]
        x["custo_proprio"] = round(mo.get((x["vinc_tab"], x["vinc_ref"]), 0.0), 2) if x["vinc_tab"] else 0.0
        rows.append(x)
    com = {(r["vinc_tab"], r["vinc_ref"]) for r in rows if r["vinc_tab"]}
    sem = [{"vinc_tab": "instalacao", "vinc_ref": r["id"], "id_projeto": r["id_projeto"], "cliente": r["cliente"], "inicio": r["inicio"],
            "modulos": r["modulos"]}
           for r in con.execute("SELECT id, id_projeto, cliente, inicio, modulos, status_projeto FROM instalacao ORDER BY id DESC")
           if ("instalacao", r["id"]) not in com and str(r["status_projeto"] or "").upper() not in ("EXECUTADO", "FINALIZADO")]
    return {"servicos": rows, "projetos_sem_servico": sem}


def opcoes(con) -> dict:
    from .agenda import pessoas
    projs = []
    for tab in TABS:
        for r in con.execute(f"SELECT id, id_projeto, cliente FROM {tab} ORDER BY id DESC LIMIT 800"):
            projs.append({"vinc_tab": tab, "vinc_ref": r["id"], "codigo": r["id_projeto"], "cliente": r["cliente"]})
    return {"tipos": TIPOS, "status": STATUS, "equipes": EQUIPES, "projetos": projs, "responsaveis": [p["nome"] for p in pessoas(con)],
            "prazo_dias_uteis": PRAZO_DIAS_UTEIS, "posvenda_dias_uteis": POSVENDA_DIAS_UTEIS}


def salvar(con, d: dict, sid: int | None = None) -> dict:
    s = _limpa(d, parcial=sid is not None)
    antes = None
    if sid is not None:
        antes = con.execute("SELECT * FROM servicos WHERE id=?", (int(sid),)).fetchone()
        if not antes:
            raise LookupError("Serviço não encontrado.")
        antes = dict(antes)
    novo = {**(antes or {}), **s}
    if novo.get("vinc_tab") and not _projeto(con, novo["vinc_tab"], novo["vinc_ref"]):
        raise ValueError("Projeto não encontrado.")
    hoje = dt.date.today().isoformat()
    if sid is None:
        s["data_entrada"] = s.get("data_entrada") or hoje
        s.setdefault("status", "sem_programacao")
        if novo.get("vinc_tab") == "instalacao" and s.get("placas") is None:
            s["placas"] = (_projeto(con, "instalacao", novo["vinc_ref"]) or {}).get("modulos")
    if not (s.get("prazo_limite") or (antes or {}).get("prazo_limite")) and (s.get("data_entrada") or (antes or {}).get("data_entrada")):
        s["prazo_limite"] = mais_dias_uteis(s.get("data_entrada") or antes["data_entrada"], PRAZO_DIAS_UTEIS)
    st = s.get("status", (antes or {}).get("status"))
    if st == "concluida":
        s["data_conclusao"] = s.get("data_conclusao") or (antes or {}).get("data_conclusao") or hoje
        if not (s.get("posvenda_prazo") or (antes or {}).get("posvenda_prazo")):
            s["posvenda_prazo"] = mais_dias_uteis(s["data_conclusao"], POSVENDA_DIAS_UTEIS)
    with db.WRITE_LOCK:
        if sid is None:
            s.update(criado_por=trilha.lancador(), criado_em=_agora(), atualizado_em=_agora())
            cols = list(s)
            sid = con.execute(f"INSERT INTO servicos ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", list(s.values())).lastrowid
            trilha.registrar(con, "criar", "servicos", sid, None, s)
        elif s:
            s["atualizado_em"] = _agora()
            con.execute(f"UPDATE servicos SET {','.join(c + '=?' for c in s)} WHERE id=?", [*s.values(), int(sid)])
            trilha.registrar(con, "alterar", "servicos", sid, antes, dict(con.execute("SELECT * FROM servicos WHERE id=?", (sid,)).fetchone()))
        con.commit()
    final = dict(con.execute("SELECT * FROM servicos WHERE id=?", (sid,)).fetchone())
    if final["tipo"] == "instalacao_projeto" and final["vinc_tab"] == "instalacao":
        from . import projeto_status
        projeto_status.pelo_servico(con, final["vinc_ref"], final["status"])
    return next(r for r in listar(con)["servicos"] if r["id"] == sid)


def excluir(con, sid: int) -> dict:
    with db.WRITE_LOCK:
        antes = con.execute("SELECT * FROM servicos WHERE id=?", (int(sid),)).fetchone()
        if not antes:
            raise LookupError("Serviço não encontrado.")
        con.execute("DELETE FROM servicos WHERE id=?", (int(sid),))
        trilha.registrar(con, "excluir", "servicos", sid, dict(antes), None)
        con.commit()
    return {"ok": True}


def rota(method, parts, q, body, con):
    """/api/obras/servicos[/id] e /api/obras/servicos-opcoes"""
    if parts[1] == "servicos-opcoes" and method == "GET":
        return opcoes(con)
    sid = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    if sid is None and method == "GET":
        return listar(con)
    if sid is None and method == "POST":
        return salvar(con, body)
    if sid is not None and method == "PUT":
        return salvar(con, body, sid)
    if sid is not None and method == "DELETE":
        return excluir(con, sid)
    raise LookupError("Rota não encontrada.")
