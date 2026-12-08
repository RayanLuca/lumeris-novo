"""Cadastro de terceiros (2/12/2026): empresas prestadoras e as pessoas delas, fora da folha (ex.: a equipe de uma
montadora contratada). Os "Terceirizado" de Funcionários e benefícios continuam lá, porque entram na presença e no custo.

  empresa    razão social, CNPJ, contato, telefone, e-mail, situação, observação
  pessoa     nome, CPF, telefone, função, empresa, situação, observação e a validade do ASO, da NR-35 e da NR-10
             (só aviso de vencido / vencendo na lista; não bloqueia nada)

Quem tem a aba RH e Pessoas mexe aqui (rotas /api/pessoas/terceiros e /api/pessoas/prestadoras). As pessoas ativas
aparecem no App de campo para ganhar login."""
from __future__ import annotations

import datetime as dt

from . import db, trilha
from .fiscal_regras import cnpj_ok, cpf_ok
from .util import parse_date

DOCS = (("aso_validade", "ASO"), ("nr35_validade", "NR-35"), ("nr10_validade", "NR-10"))
ALERTA_DIAS = 30
FUNCOES = ("Instalador", "Eletricista", "Ajudante", "Encarregado", "Engenheiro", "Outro")


def _txt(v, n=200):
    return " ".join(str(v or "").split())[:n] or None


def _dig(v):
    return "".join(c for c in str(v or "") if c.isdigit())


def _data(v):
    if v in (None, ""):
        return None
    d = parse_date(v)
    if not d:
        raise ValueError("Data inválida.")
    return d.isoformat()


def _sit_doc(validade, hoje):
    if not validade:
        return "sem"
    d = dt.date.fromisoformat(validade[:10])
    if d < hoje:
        return "vencido"
    return "vencendo" if (d - hoje).days <= ALERTA_DIAS else "ok"


# ------------------------------------------------------------------ empresas prestadoras
def empresas(con) -> list:
    n = {r["empresa_id"]: r["q"] for r in con.execute("SELECT empresa_id, COUNT(*) q FROM terceiros WHERE ativo=1 GROUP BY empresa_id")}
    return [{**dict(r), "pessoas_ativas": n.get(r["id"], 0)}
            for r in con.execute("SELECT * FROM terc_empresas ORDER BY ativo DESC, razao COLLATE NOCASE")]


def salvar_empresa(con, d: dict, eid=None) -> int:
    razao = _txt(d.get("razao"), 160)
    if not razao:
        raise ValueError("Informe a razão social da empresa.")
    cnpj = _dig(d.get("cnpj")) or None
    if cnpj and not cnpj_ok(cnpj):
        raise ValueError("CNPJ inválido.")
    vals = {"razao": razao, "cnpj": cnpj, "contato": _txt(d.get("contato"), 120), "telefone": _txt(d.get("telefone"), 40),
            "email": _txt(d.get("email"), 160), "obs": _txt(d.get("obs"), 1000), "ativo": 1 if d.get("ativo", True) else 0}
    with db.WRITE_LOCK:
        if cnpj and con.execute("SELECT 1 FROM terc_empresas WHERE cnpj=? AND id<>?", (cnpj, eid or 0)).fetchone():
            raise ValueError("Já existe uma empresa com esse CNPJ.")
        if eid:
            antes = con.execute("SELECT * FROM terc_empresas WHERE id=?", (int(eid),)).fetchone()
            if not antes:
                raise ValueError("Empresa não encontrada.")
            con.execute("UPDATE terc_empresas SET " + ", ".join(f"{k}=?" for k in vals) + " WHERE id=?", (*vals.values(), int(eid)))
            trilha.registrar(con, "editar empresa terceira", "terc_empresas", str(eid), dict(antes), vals)
        else:
            eid = con.execute("INSERT INTO terc_empresas (" + ", ".join(vals) + ", criado_em) VALUES (" + ",".join("?" * len(vals)) + ",?)",
                              (*vals.values(), db.agora_txt())).lastrowid
            trilha.registrar(con, "criar empresa terceira", "terc_empresas", str(eid), None, vals)
        con.commit()
    return int(eid)


def excluir_empresa(con, eid):
    with db.WRITE_LOCK:
        if con.execute("SELECT 1 FROM terceiros WHERE empresa_id=?", (int(eid),)).fetchone():
            raise ValueError("A empresa tem pessoas cadastradas. Mude a empresa delas ou marque a empresa como inativa.")
        antes = con.execute("SELECT * FROM terc_empresas WHERE id=?", (int(eid),)).fetchone()
        if not antes:
            raise ValueError("Empresa não encontrada.")
        con.execute("DELETE FROM terc_empresas WHERE id=?", (int(eid),))
        trilha.registrar(con, "excluir empresa terceira", "terc_empresas", str(eid), dict(antes), None)
        con.commit()


# ------------------------------------------------------------------ pessoas
def pessoas(con, hoje=None) -> list:
    hoje = hoje or dt.date.today()
    out = []
    for r in con.execute("SELECT t.*, e.razao AS empresa, e.ativo AS empresa_ativa FROM terceiros t "
                         "LEFT JOIN terc_empresas e ON e.id=t.empresa_id ORDER BY t.ativo DESC, t.nome COLLATE NOCASE"):
        x = dict(r)
        x["docs"] = {rot: _sit_doc(x.get(k), hoje) for k, rot in DOCS}
        x["alerta"] = "vencido" if "vencido" in x["docs"].values() else "vencendo" if "vencendo" in x["docs"].values() else None
        out.append(x)
    return out


def salvar_pessoa(con, d: dict, tid=None) -> int:
    nome = _txt(d.get("nome"), 120)
    if not nome:
        raise ValueError("Informe o nome.")
    cpf = _dig(d.get("cpf")) or None
    if cpf and not cpf_ok(cpf):
        raise ValueError("CPF inválido.")
    emp = d.get("empresa_id")
    emp = int(emp) if emp not in (None, "") else None
    if emp and not con.execute("SELECT 1 FROM terc_empresas WHERE id=?", (emp,)).fetchone():
        raise ValueError("Empresa não encontrada.")
    vals = {"nome": nome, "cpf": cpf, "telefone": _txt(d.get("telefone"), 40), "funcao": _txt(d.get("funcao"), 60),
            "empresa_id": emp, "obs": _txt(d.get("obs"), 1000), "ativo": 1 if d.get("ativo", True) else 0,
            **{k: _data(d.get(k)) for k, _ in DOCS}}
    with db.WRITE_LOCK:
        if cpf and con.execute("SELECT 1 FROM terceiros WHERE cpf=? AND id<>?", (cpf, tid or 0)).fetchone():
            raise ValueError("Já existe uma pessoa com esse CPF.")
        if tid:
            antes = con.execute("SELECT * FROM terceiros WHERE id=?", (int(tid),)).fetchone()
            if not antes:
                raise ValueError("Pessoa não encontrada.")
            con.execute("UPDATE terceiros SET " + ", ".join(f"{k}=?" for k in vals) + ", atualizado_em=? WHERE id=?",
                        (*vals.values(), db.agora_txt(), int(tid)))
            trilha.registrar(con, "editar terceiro", "terceiros", str(tid), dict(antes), vals)
            if not vals["ativo"]:                               # inativou: sai do app de campo na hora
                from . import campo_app
                campo_app._ACORDAR.set()
        else:
            tid = con.execute("INSERT INTO terceiros (" + ", ".join(vals) + ", criado_em) VALUES (" + ",".join("?" * len(vals)) + ",?)",
                              (*vals.values(), db.agora_txt())).lastrowid
            trilha.registrar(con, "criar terceiro", "terceiros", str(tid), None, vals)
        if tid:                                                 # nome e empresa também no login do app, se houver
            r = con.execute("SELECT razao FROM terc_empresas WHERE id=?", (emp,)).fetchone() if emp else None
            con.execute("UPDATE campo_pessoas SET nome=?, empresa=? WHERE terc_id=?", (nome, r["razao"] if r else None, int(tid)))
        con.commit()
    return int(tid)


def excluir_pessoa(con, tid):
    with db.WRITE_LOCK:
        if con.execute("SELECT 1 FROM campo_pessoas WHERE terc_id=?", (int(tid),)).fetchone():
            raise ValueError("Esta pessoa tem login no App de campo. Marque como inativa em vez de excluir.")
        antes = con.execute("SELECT * FROM terceiros WHERE id=?", (int(tid),)).fetchone()
        if not antes:
            raise ValueError("Pessoa não encontrada.")
        con.execute("DELETE FROM terceiros WHERE id=?", (int(tid),))
        trilha.registrar(con, "excluir terceiro", "terceiros", str(tid), dict(antes), None)
        con.commit()


def rota(method, parts, body, con):
    """/api/pessoas/terceiros[/id] e /api/pessoas/prestadoras[/id]."""
    sub = parts[1]
    rid = parts[2] if len(parts) > 2 else None
    if rid is not None and not rid.isdigit():
        raise ValueError("Registro não encontrado.")
    if sub == "prestadoras":
        if method == "POST":
            salvar_empresa(con, body or {})
        elif method == "PUT" and rid:
            salvar_empresa(con, body or {}, int(rid))
        elif method == "DELETE" and rid:
            excluir_empresa(con, int(rid))
        return empresas(con)
    if method == "POST":
        salvar_pessoa(con, body or {})
    elif method == "PUT" and rid:
        salvar_pessoa(con, body or {}, int(rid))
    elif method == "DELETE" and rid:
        excluir_pessoa(con, int(rid))
    return {"pessoas": pessoas(con), "empresas": empresas(con), "funcoes": list(FUNCOES)}
