"""Pessoas – cadastros: funcionários (listar, salvar, excluir) e feriados (listar, salvar, excluir).
Separado do pessoas.py em 16/11/2026 sem mudar comportamento; o pessoas.py continua oferecendo todos estes nomes."""
from __future__ import annotations

from . import db
from .util import norm_empresa, num, parse_date
from .pessoas_base import AREAS, CAMPOS_FUNC, TIPOS


def funcionarios(con):
    return [dict(r) for r in con.execute("SELECT * FROM funcionarios ORDER BY ativo DESC, ordem, nome COLLATE NOCASE")]


def salvar_funcionario(con, d, fid=None):
    vals = {}
    for k, t in CAMPOS_FUNC.items():
        if k not in d:
            continue
        v = d[k]
        if t == "data":
            v = parse_date(v).isoformat() if parse_date(v) else None
        elif t is float:
            v = None if v in (None, "") else num(v)
        elif t is int:
            v = 0 if v in (0, "0", False) else (int(v) if str(v).lstrip("-").isdigit() else 1)
        else:
            v = (str(v).strip() or None) if v is not None else None
        vals[k] = v
    if not fid and not vals.get("nome"):
        raise ValueError("Informe o nome do funcionário.")
    if "nome" in vals and not vals["nome"]:
        raise ValueError("Informe o nome do funcionário.")
    if vals.get("tipo") and vals["tipo"].upper() not in TIPOS:
        raise ValueError("Tipo inválido.")
    if vals.get("area") and vals["area"].upper() not in AREAS:
        raise ValueError("Área inválida.")
    for k in ("tipo", "area"):
        if vals.get(k):
            vals[k] = vals[k].upper()
    if "empresa" in vals:
        vals["empresa"] = norm_empresa(vals["empresa"], "ILUMINAR")
    with db.WRITE_LOCK:
        if fid:
            if vals:
                con.execute(f"UPDATE funcionarios SET {','.join(k + '=?' for k in vals)} WHERE id=?", [*vals.values(), fid])
        else:
            vals.setdefault("empresa", "ILUMINAR")
            fid = con.execute(f"INSERT INTO funcionarios ({','.join(vals)}) VALUES ({','.join('?' * len(vals))})", list(vals.values())).lastrowid
        con.commit()
    return fid


def excluir_funcionario(con, fid):
    if con.execute("SELECT 1 FROM presenca WHERE func_id=? LIMIT 1", (fid,)).fetchone():
        raise ValueError("Funcionário com presença lançada não pode ser excluído: informe a data de desligamento ou desative.")
    with db.WRITE_LOCK:
        con.execute("DELETE FROM funcionarios WHERE id=?", (fid,))
        con.commit()


def feriados(con, ano=None):
    sql, args = "SELECT * FROM feriados", []
    if ano:
        sql += " WHERE substr(data,1,4)=?"
        args.append(str(ano))
    return [dict(r) for r in con.execute(sql + " ORDER BY data", args)]


def salvar_feriado(con, d):
    data = parse_date(d.get("data"))
    if not data:
        raise ValueError("Data inválida.")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO feriados (data, nome) VALUES (?,?) ON CONFLICT(data) DO UPDATE SET nome=excluded.nome",
                    (data.isoformat(), (d.get("nome") or "").strip() or "Feriado"))
        con.commit()


def excluir_feriado(con, data):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM feriados WHERE data=?", (data,))
        con.commit()
