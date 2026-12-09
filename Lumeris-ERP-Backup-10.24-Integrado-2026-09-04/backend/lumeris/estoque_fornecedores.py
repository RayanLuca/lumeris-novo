"""Bloco Estoque – Fornecedores (4/12/2026).

- O cadastro é pelo CNPJ: cada CNPJ que aparece nas notas recebidas (Fiscal › Notas recebidas, NF-e e NFS-e) vira um
  fornecedor na primeira vez que a lista é aberta. Também dá para cadastrar à mão (com ou sem CNPJ).
- As compras lançadas no estoque têm só o nome digitado. Cada nome é ligado uma vez a um cadastro (estoque_forn_nomes,
  pelo nome normalizado) e todas as compras com esse nome passam a contar para ele.
- Soma de compras = notas recebidas pelo CNPJ (mercadoria e serviço separados; nota cancelada não entra). As entradas
  no estoque aparecem ao lado só como informação (a maioria é a mesma nota, contar de novo duplicaria).
"""
from __future__ import annotations

import re

from . import db
from .estoque_base import FORA_FORNECEDOR, _agora, _norm
from .util import num

CAMPOS = ("nome", "fantasia", "telefone", "email", "contato", "cidade", "obs")


def _cnpj(v):
    d = re.sub(r"\D", "", str(v or ""))
    if d and len(d) not in (11, 14):
        raise ValueError("CNPJ (ou CPF) inválido: use 14 dígitos (ou 11 para CPF).")
    return d or None


def _nome_fora(nome) -> bool:
    """Entradas que não são compra de fornecedor: ajuste de inventário, retorno de obra."""
    n = _norm(nome)
    return not n or n in FORA_FORNECEDOR or n.startswith(("AJUSTE", "RETORNO"))


def sincronizar(con) -> int:
    """Cria o cadastro de cada CNPJ das notas recebidas que ainda não tem (nome = o da nota mais recente)."""
    novos = [r for r in con.execute(
        "SELECT r.emitente_cnpj cnpj, (SELECT r2.emitente FROM fiscal_recebidas r2 WHERE r2.emitente_cnpj=r.emitente_cnpj "
        "ORDER BY r2.emissao DESC, r2.id DESC LIMIT 1) nome FROM fiscal_recebidas r "
        "WHERE COALESCE(r.emitente_cnpj,'')<>'' AND NOT EXISTS (SELECT 1 FROM estoque_fornecedores f WHERE f.cnpj=r.emitente_cnpj) "
        "GROUP BY r.emitente_cnpj")]
    if not novos:
        return 0
    with db.WRITE_LOCK:
        for r in novos:
            con.execute("INSERT INTO estoque_fornecedores (cnpj, nome, origem, criado_em) VALUES (?,?,?,?) ON CONFLICT(cnpj) DO NOTHING",
                        (r["cnpj"], (r["nome"] or r["cnpj"]).strip(), "notas", _agora()))
        con.commit()
    return len(novos)


def _ligados(con):
    """{fornecedor_id: [nomes normalizados ligados]}"""
    out = {}
    for r in con.execute("SELECT nome, fornecedor_id FROM estoque_forn_nomes WHERE fornecedor_id IS NOT NULL"):
        out.setdefault(r["fornecedor_id"], []).append(r["nome"])
    return out


def listar(con, de=None, ate=None):
    """Fornecedores com a soma das compras no período (vazio = tudo)."""
    sincronizar(con)
    filtro, args = "", []
    if de:
        filtro += " AND emissao>=?"
        args.append(de)
    if ate:
        filtro += " AND emissao<=?"
        args.append(ate)
    notas = {}
    for r in con.execute("SELECT emitente_cnpj cnpj, tipo, COUNT(*) n, SUM(valor) v, MAX(emissao) ult FROM fiscal_recebidas "
                         "WHERE COALESCE(situacao,'')<>'cancelada' AND COALESCE(emitente_cnpj,'')<>''" + filtro +
                         " GROUP BY emitente_cnpj, tipo", args):
        x = notas.setdefault(r["cnpj"], {"mercadoria": 0.0, "servico": 0.0, "notas": 0, "ultima": ""})
        x["servico" if r["tipo"] == "NFSE" else "mercadoria"] += num(r["v"])
        x["notas"] += r["n"]
        x["ultima"] = max(x["ultima"], r["ult"] or "")
    ent = {}
    fe, ae = filtro.replace("emissao", "data"), args
    for r in con.execute("SELECT fornecedor, COUNT(*) n, SUM(qtd*preco_unit) v, MAX(data) ult FROM estoque_entradas "
                         "WHERE fornecedor IS NOT NULL" + fe + " GROUP BY fornecedor", ae):
        k = _norm(r["fornecedor"])
        x = ent.setdefault(k, [0, 0.0, ""])
        x[0] += r["n"]
        x[1] += num(r["v"])
        x[2] = max(x[2], r["ult"] or "")
    lig = _ligados(con)
    out = []
    for f in con.execute("SELECT * FROM estoque_fornecedores ORDER BY nome COLLATE NOCASE"):
        n = notas.get(f["cnpj"], {"mercadoria": 0.0, "servico": 0.0, "notas": 0, "ultima": ""})
        e_n, e_v, e_u = 0, 0.0, ""
        for nome in lig.get(f["id"], []):
            x = ent.get(nome)
            if x:
                e_n, e_v, e_u = e_n + x[0], e_v + x[1], max(e_u, x[2])
        out.append({**dict(f), "mercadoria": round(n["mercadoria"], 2), "servico": round(n["servico"], 2),
                    "total": round(n["mercadoria"] + n["servico"], 2), "notas": n["notas"],
                    "entradas_estoque": round(e_v, 2), "entradas_n": e_n, "nomes": lig.get(f["id"], []),
                    "ultima_compra": max(n["ultima"], e_u) or None})
    out.sort(key=lambda x: (-x["total"], -x["entradas_estoque"], x["nome"].upper()))
    return out


def salvar(con, d, fid=None):
    nome = (d.get("nome") or "").strip()
    if not nome:
        raise ValueError("Informe o nome do fornecedor.")
    cnpj = _cnpj(d.get("cnpj"))
    if cnpj and con.execute("SELECT 1 FROM estoque_fornecedores WHERE cnpj=? AND id<>?", (cnpj, fid or 0)).fetchone():
        raise ValueError("Já existe um fornecedor com esse CNPJ.")
    vals = [nome] + [(str(d.get(k) or "").strip() or None) for k in CAMPOS[1:]] + [0 if d.get("ativo") in (0, False, "0") else 1, cnpj]
    with db.WRITE_LOCK:
        if fid:
            if not con.execute("SELECT 1 FROM estoque_fornecedores WHERE id=?", (fid,)).fetchone():
                raise ValueError("Fornecedor não encontrado.")
            con.execute("UPDATE estoque_fornecedores SET " + ", ".join(f"{k}=?" for k in CAMPOS) + ", ativo=?, cnpj=? WHERE id=?", vals + [fid])
        else:
            fid = con.execute("INSERT INTO estoque_fornecedores (" + ", ".join(CAMPOS) + ", ativo, cnpj, origem, criado_em) VALUES ("
                              + ",".join("?" * (len(CAMPOS) + 2)) + ",?,?)", vals + ["manual", _agora()]).lastrowid
        con.commit()
    return fid


def excluir(con, fid):
    f = con.execute("SELECT cnpj FROM estoque_fornecedores WHERE id=?", (fid,)).fetchone()
    if not f:
        raise ValueError("Fornecedor não encontrado.")
    if (f["cnpj"] and con.execute("SELECT 1 FROM fiscal_recebidas WHERE emitente_cnpj=?", (f["cnpj"],)).fetchone()) \
            or con.execute("SELECT 1 FROM estoque_pedidos WHERE fornecedor_id=?", (fid,)).fetchone():
        raise ValueError("Fornecedor com notas ou pedidos não pode ser excluído: desative-o.")
    with db.WRITE_LOCK:
        con.execute("DELETE FROM estoque_forn_nomes WHERE fornecedor_id=?", (fid,))
        con.execute("UPDATE estoque_itens SET fornecedor_id=NULL WHERE fornecedor_id=?", (fid,))
        con.execute("DELETE FROM estoque_fornecedores WHERE id=?", (fid,))
        con.commit()


def detalhe(con, fid):
    f = con.execute("SELECT * FROM estoque_fornecedores WHERE id=?", (fid,)).fetchone()
    if not f:
        raise ValueError("Fornecedor não encontrado.")
    notas = [dict(r) for r in con.execute(
        "SELECT id, tipo, numero, emissao, valor, situacao, empresa FROM fiscal_recebidas WHERE emitente_cnpj=? "
        "ORDER BY emissao DESC, id DESC", (f["cnpj"] or "-",))] if f["cnpj"] else []
    nomes = [r["nome"] for r in con.execute("SELECT nome FROM estoque_forn_nomes WHERE fornecedor_id=?", (fid,))]
    itens = {}
    for e in con.execute("SELECT e.data, e.fornecedor, e.nf, e.item_id, e.qtd, e.preco_unit, i.nome, i.codigo FROM estoque_entradas e "
                         "JOIN estoque_itens i ON i.id=e.item_id ORDER BY e.data, e.id"):
        if _norm(e["fornecedor"]) not in nomes:
            continue
        x = itens.setdefault(e["item_id"], {"item_id": e["item_id"], "nome": e["nome"], "codigo": e["codigo"], "qtd": 0.0, "valor": 0.0,
                                            "compras": 0, "ultima": None, "ultimo_preco": None})
        x["qtd"] += num(e["qtd"])
        x["valor"] = round(x["valor"] + num(e["qtd"]) * num(e["preco_unit"]), 2)
        x["compras"] += 1
        x["ultima"], x["ultimo_preco"] = e["data"], num(e["preco_unit"])
    pedidos = [dict(r) for r in con.execute(
        "SELECT p.id, p.data, p.status, (SELECT SUM(qtd*COALESCE(preco_unit,0)) FROM estoque_pedido_itens WHERE pedido_id=p.id) total "
        "FROM estoque_pedidos p WHERE p.fornecedor_id=? ORDER BY p.id DESC", (fid,))]
    return {**dict(f), "notas": notas, "nomes": nomes, "itens": sorted(itens.values(), key=lambda x: -x["valor"]), "pedidos": pedidos,
            "produtos_preferidos": [dict(r) for r in con.execute("SELECT id, nome, codigo FROM estoque_itens WHERE fornecedor_id=? ORDER BY nome", (fid,))]}


def nomes(con):
    """Nomes digitados nas compras do estoque, com o cadastro ligado (ou a sugestão pelo nome)."""
    sincronizar(con)
    forns = [dict(r) for r in con.execute("SELECT id, nome, fantasia, cnpj FROM estoque_fornecedores WHERE ativo<>0")]
    lig = {r["nome"]: r["fornecedor_id"] for r in con.execute("SELECT nome, fornecedor_id FROM estoque_forn_nomes")}
    grupos = {}
    for r in con.execute("SELECT fornecedor, COUNT(*) n, SUM(qtd*preco_unit) v, MAX(data) ult FROM estoque_entradas "
                         "WHERE fornecedor IS NOT NULL GROUP BY fornecedor"):
        if _nome_fora(r["fornecedor"]):
            continue
        k = _norm(r["fornecedor"])
        g = grupos.setdefault(k, {"nome": k, "exemplo": r["fornecedor"], "compras": 0, "valor": 0.0, "ultima": ""})
        g["compras"] += r["n"]
        g["valor"] = round(g["valor"] + num(r["v"]), 2)
        g["ultima"] = max(g["ultima"], r["ult"] or "")
    out = []
    for k, g in grupos.items():
        fid = lig.get(k)
        sug = None
        if not fid:
            palavras = [p for p in re.split(r"[^A-Z0-9]+", k) if len(p) >= 3]
            cand = [f for f in forns if palavras and palavras[0] in _norm(f"{f['nome']} {f['fantasia'] or ''}")]
            if len(cand) == 1:
                sug = {"id": cand[0]["id"], "nome": cand[0]["nome"]}
        out.append({**g, "fornecedor_id": fid, "sugestao": sug})
    out.sort(key=lambda x: (x["fornecedor_id"] is not None, -x["valor"]))
    return out


def ligar(con, lista):
    """[{nome, fornecedor_id}] (fornecedor_id vazio desliga)."""
    with db.WRITE_LOCK:
        for x in lista or []:
            k = _norm(x.get("nome"))
            if not k:
                continue
            fid = int(num(x.get("fornecedor_id"))) or None
            if fid and not con.execute("SELECT 1 FROM estoque_fornecedores WHERE id=?", (fid,)).fetchone():
                raise ValueError("Fornecedor não encontrado.")
            if fid:
                con.execute("INSERT INTO estoque_forn_nomes (nome, fornecedor_id) VALUES (?,?) "
                            "ON CONFLICT(nome) DO UPDATE SET fornecedor_id=excluded.fornecedor_id", (k, fid))
            else:
                con.execute("DELETE FROM estoque_forn_nomes WHERE nome=?", (k,))
        con.commit()
    return nomes(con)


def fornecedor_do_nome(con, nome):
    r = con.execute("SELECT fornecedor_id FROM estoque_forn_nomes WHERE nome=?", (_norm(nome),)).fetchone()
    return r["fornecedor_id"] if r else None
