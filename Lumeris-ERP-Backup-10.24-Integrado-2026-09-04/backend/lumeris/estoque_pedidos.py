"""Bloco Estoque – Pedido de compra (4/12/2026).

Fluxo: a lista de compras (ou a escolha à mão) vira um pedido com o custo médio do estoque como preço estimado.
  AGUARDANDO (aprovação) -> APROVADO -> ENVIADO (ao fornecedor) -> RECEBIDO; ou CANCELADO.
- o PDF sai em qualquer situação: para aprovação (aguardando) e para mandar ao fornecedor (aprovado/enviado);
- aprovar é de quem não é operador (master, administrador ou funcionário com Contas a pagar);
- só o pedido aguardando aprovação pode ter itens, quantidades e preços alterados;
- o pedido NÃO gera conta a pagar: a conta nasce da nota de compra, como antes. Ao dar entrada da mercadoria a partir do
  pedido, ele fica RECEBIDO e guarda a nota lançada.
"""
from __future__ import annotations

import datetime as dt

from . import db
from .estoque_base import _agora, _data, itens
from .util import num

STATUS = ("AGUARDANDO", "APROVADO", "ENVIADO", "RECEBIDO", "CANCELADO")
ROTULO = {"AGUARDANDO": "Aguardando aprovação", "APROVADO": "Aprovado", "ENVIADO": "Enviado ao fornecedor",
          "RECEBIDO": "Recebido", "CANCELADO": "Cancelado"}
PASSOS = {"aprovar": ("AGUARDANDO",), "enviar": ("APROVADO",), "receber": ("APROVADO", "ENVIADO"),
          "cancelar": ("AGUARDANDO", "APROVADO", "ENVIADO"), "reabrir": ("APROVADO", "CANCELADO")}
NOVO = {"aprovar": "APROVADO", "enviar": "ENVIADO", "receber": "RECEBIDO", "cancelar": "CANCELADO", "reabrir": "AGUARDANDO"}
CAMPO_DATA = {"APROVADO": "aprovado_em", "ENVIADO": "enviado_em", "RECEBIDO": "recebido_em", "CANCELADO": "cancelado_em"}


def _linhas(con, lista):
    cm = {i["id"]: i for i in itens(con)}
    out, vistos = [], set()
    for k, x in enumerate(lista or [], 1):
        iid, qtd = int(num(x.get("item_id"))), num(x.get("qtd"))
        it = cm.get(iid)
        if not it:
            raise ValueError(f"Item {k}: escolha o produto.")
        if iid in vistos:
            raise ValueError(f'"{it["nome"]}" aparece duas vezes no pedido.')
        if qtd <= 0:
            raise ValueError(f'"{it["nome"]}": informe a quantidade.')
        preco = num(x.get("preco_unit")) if x.get("preco_unit") not in (None, "") else num(it["custo_medio"])
        if preco < 0:
            raise ValueError(f'"{it["nome"]}": preço inválido.')
        vistos.add(iid)
        out.append((iid, qtd, round(preco, 2)))
    if not out:
        raise ValueError("Inclua pelo menos um produto no pedido.")
    return out


def _forn(con, v):
    fid = int(num(v)) or None
    if fid and not con.execute("SELECT 1 FROM estoque_fornecedores WHERE id=?", (fid,)).fetchone():
        raise ValueError("Fornecedor não encontrado.")
    return fid


def criar(con, d, quem=None):
    linhas = _linhas(con, d.get("itens"))
    fid = _forn(con, d.get("fornecedor_id"))
    data = _data(d.get("data") or dt.date.today().isoformat())
    empresa = d.get("empresa") if d.get("empresa") in ("ILUMINAR", "LUMERIS") else "ILUMINAR"
    with db.WRITE_LOCK:
        pid = con.execute("INSERT INTO estoque_pedidos (data, fornecedor_id, empresa, status, obs, criado_por, criado_em) VALUES (?,?,?,?,?,?,?)",
                          (data, fid, empresa, "AGUARDANDO", (d.get("obs") or "").strip() or None, quem, _agora())).lastrowid
        con.executemany("INSERT INTO estoque_pedido_itens (pedido_id, item_id, qtd, preco_unit) VALUES (?,?,?,?)",
                        [(pid, i, q, p) for i, q, p in linhas])
        con.commit()
    return pid


def alterar(con, pid, d):
    p = con.execute("SELECT status FROM estoque_pedidos WHERE id=?", (pid,)).fetchone()
    if not p:
        raise ValueError("Pedido não encontrado.")
    if p["status"] != "AGUARDANDO":
        raise ValueError("Só o pedido aguardando aprovação pode ser alterado. Reabra o pedido para mudar.")
    linhas = _linhas(con, d.get("itens"))
    fid = _forn(con, d.get("fornecedor_id"))
    empresa = d.get("empresa") if d.get("empresa") in ("ILUMINAR", "LUMERIS") else "ILUMINAR"
    with db.WRITE_LOCK:
        con.execute("UPDATE estoque_pedidos SET data=?, fornecedor_id=?, empresa=?, obs=? WHERE id=?",
                    (_data(d.get("data") or dt.date.today().isoformat()), fid, empresa, (d.get("obs") or "").strip() or None, pid))
        con.execute("DELETE FROM estoque_pedido_itens WHERE pedido_id=?", (pid,))
        con.executemany("INSERT INTO estoque_pedido_itens (pedido_id, item_id, qtd, preco_unit) VALUES (?,?,?,?)",
                        [(pid, i, q, pr) for i, q, pr in linhas])
        con.commit()


def mudar(con, pid, acao, papel="admin", quem=None, nf_id=None):
    if acao not in PASSOS:
        raise ValueError("Ação inválida.")
    if acao == "aprovar" and papel == "operador":
        raise PermissionError("Aprovar o pedido é com o financeiro (master ou quem tem Contas a pagar).")
    with db.WRITE_LOCK:
        p = con.execute("SELECT status FROM estoque_pedidos WHERE id=?", (pid,)).fetchone()
        if not p:
            raise ValueError("Pedido não encontrado.")
        if p["status"] not in PASSOS[acao]:
            raise ValueError(f"O pedido está {ROTULO[p['status']].lower()}: não dá para {acao}.")
        novo = NOVO[acao]
        sets, args = ["status=?"], [novo]
        if novo in CAMPO_DATA:
            sets.append(f"{CAMPO_DATA[novo]}=?")
            args.append(_agora())
        if novo == "APROVADO":
            sets.append("aprovado_por=?")
            args.append(quem)
        if novo == "AGUARDANDO":
            sets += ["aprovado_em=NULL", "aprovado_por=NULL", "enviado_em=NULL", "cancelado_em=NULL"]
        if nf_id:
            sets.append("nf_id=?")
            args.append(nf_id)
        con.execute(f"UPDATE estoque_pedidos SET {', '.join(sets)} WHERE id=?", args + [pid])
        con.commit()
    return novo


def excluir(con, pid):
    p = con.execute("SELECT status FROM estoque_pedidos WHERE id=?", (pid,)).fetchone()
    if not p:
        raise ValueError("Pedido não encontrado.")
    if p["status"] not in ("AGUARDANDO", "CANCELADO"):
        raise ValueError("Só dá para excluir pedido aguardando aprovação ou cancelado.")
    with db.WRITE_LOCK:
        con.execute("DELETE FROM estoque_pedido_itens WHERE pedido_id=?", (pid,))
        con.execute("DELETE FROM estoque_pedidos WHERE id=?", (pid,))
        con.commit()


def listar(con, pid=None):
    nomes = {r["id"]: r for r in con.execute("SELECT id, nome, codigo, unidade FROM estoque_itens")}
    linhas = {}
    for r in con.execute("SELECT * FROM estoque_pedido_itens" + (" WHERE pedido_id=?" if pid else ""), (pid,) if pid else ()):
        it = nomes.get(r["item_id"])
        linhas.setdefault(r["pedido_id"], []).append({"item_id": r["item_id"], "nome": it["nome"] if it else "(produto excluído)",
                                                      "codigo": it["codigo"] if it else None, "unidade": it["unidade"] if it else None,
                                                      "qtd": r["qtd"], "preco_unit": r["preco_unit"],
                                                      "total": round(num(r["qtd"]) * num(r["preco_unit"]), 2)})
    out = []
    for p in con.execute("SELECT p.*, f.nome fornecedor, f.cnpj fornecedor_cnpj FROM estoque_pedidos p "
                         "LEFT JOIN estoque_fornecedores f ON f.id=p.fornecedor_id" + (" WHERE p.id=?" if pid else "") +
                         " ORDER BY p.id DESC", (pid,) if pid else ()):
        l = sorted(linhas.get(p["id"], []), key=lambda x: x["nome"].upper())
        out.append({**dict(p), "rotulo": ROTULO.get(p["status"], p["status"]), "itens": l, "total": round(sum(x["total"] for x in l), 2)})
    return out


def obter(con, pid):
    r = listar(con, pid)
    if not r:
        raise ValueError("Pedido não encontrado.")
    return r[0]


# ------------------------------------------------------------------ PDF (A4 retrato)
def pdf(con, pid) -> tuple[bytes, str]:
    import json
    from .pdfdoc import PaginaRica, montar
    from .danfe import A4
    p = obter(con, pid)
    emp = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", (p["empresa"] or "ILUMINAR",)).fetchone()
    e = json.loads(emp["dados"]) if emp and emp["dados"] else {}
    f = con.execute("SELECT * FROM estoque_fornecedores WHERE id=?", (p["fornecedor_id"],)).fetchone() if p["fornecedor_id"] else None
    W, H = A4
    M = 40
    paginas, pg, y = [], None, 0

    def doc(v):
        d = "".join(ch for ch in str(v or "") if ch.isdigit())
        if len(d) == 14:
            return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}"
        if len(d) == 11:
            return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}"
        return v or ""

    def brl(v):
        return "R$ " + f"{num(v):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")

    def qtd(v):
        v = num(v)
        return (f"{v:,.0f}" if abs(v - round(v)) < 1e-9 else f"{v:,.3f}".rstrip("0")).replace(",", "X").replace(".", ",").replace("X", ".")

    def nova():
        nonlocal pg, y
        pg = PaginaRica(tamanho=A4)
        paginas.append(pg)
        y = M

    def cabecalho_tabela():
        nonlocal y
        pg.caixa(M, y, W - 2 * M, 18, "#1E1E1E")
        for x, t, al in ((M + 6, "Código", "e"), (M + 70, "Produto", "e"), (W - M - 200, "Un.", "e"), (W - M - 150, "Qtd", "d"),
                         (W - M - 80, "Preço un.", "d"), (W - M - 6, "Total", "d")):
            pg.escrever(x, y + 12.5, t, 8.5, True, "#FFFFFF", al)
        y += 22

    nova()
    pg.caixa(M, y, W - 2 * M, 4, "#F2B705")
    y += 18
    pg.escrever(M, y + 12, e.get("razao") or p["empresa"], 13, True)
    pg.escrever(W - M, y + 12, f"PEDIDO DE COMPRA Nº {p['id']:04d}", 13, True, alinhar="d")
    y += 20
    ender = ", ".join(x for x in (e.get("logradouro"), e.get("numero"), e.get("bairro"), e.get("municipio"), e.get("uf")) if x)
    pg.escrever(M, y + 9, f"CNPJ {doc(e.get('cnpj'))}" + (f" · IE {e['ie']}" if e.get("ie") else ""), 8.5, cor="#444444")
    pg.escrever(W - M, y + 9, f"Data {dt.date.fromisoformat(p['data']):%d/%m/%Y} · {ROTULO[p['status']]}", 8.5, cor="#444444", alinhar="d")
    y += 13
    if ender:
        pg.escrever(M, y + 9, ender + (f" · CEP {e['cep']}" if e.get("cep") else ""), 8.5, cor="#444444", maxw=W - 2 * M)
        y += 13
    y += 10
    pg.caixa(M, y, W - 2 * M, 58, "#F5F5F5", "#DDDDDD")
    pg.escrever(M + 10, y + 15, "FORNECEDOR", 7.5, True, "#777777")
    if f:
        pg.escrever(M + 10, y + 30, f["nome"], 11, True, maxw=W - 2 * M - 20)
        linha = " · ".join(x for x in (f"CNPJ {doc(f['cnpj'])}" if f["cnpj"] else "", f["contato"] or "", f["telefone"] or "", f["email"] or "") if x)
        pg.escrever(M + 10, y + 45, linha, 8.5, cor="#444444", maxw=W - 2 * M - 20)
    else:
        pg.escrever(M + 10, y + 32, "A definir (cotação)", 11, True, "#777777")
    y += 72
    cabecalho_tabela()
    for k, it in enumerate(p["itens"]):
        if y > H - 120:
            nova()
            cabecalho_tabela()
        if k % 2:
            pg.caixa(M, y - 4, W - 2 * M, 16, "#FAFAFA")
        pg.escrever(M + 6, y + 8, it["codigo"] or "", 8.5, maxw=60)
        pg.escrever(M + 70, y + 8, it["nome"], 8.5, maxw=W - 2 * M - 280)
        pg.escrever(W - M - 200, y + 8, it["unidade"] or "UN", 8.5)
        pg.escrever(W - M - 150, y + 8, qtd(it["qtd"]), 8.5, alinhar="d")
        pg.escrever(W - M - 80, y + 8, brl(it["preco_unit"]), 8.5, alinhar="d")
        pg.escrever(W - M - 6, y + 8, brl(it["total"]), 8.5, alinhar="d")
        y += 16
    pg.traco(M, y, W - M, y, "#1E1E1E", 0.8)
    y += 6
    pg.escrever(W - M - 80, y + 11, f"{len(p['itens'])} produto(s) · Total estimado", 9, True, alinhar="d")
    pg.escrever(W - M - 6, y + 11, brl(p["total"]), 10, True, alinhar="d")
    y += 26
    pg.escrever(M, y + 8, "Preços estimados pelo custo médio do nosso estoque; o fornecedor confirma o valor e o prazo de entrega.", 8, cor="#666666")
    y += 14
    if p["obs"]:
        y = pg.paragrafo(M, y, "Observações: " + p["obs"], 9, W - 2 * M, "#333333") + 6
    if y > H - 110:
        nova()
    yb = H - 90
    for x0, rot in ((M, "Solicitado por"), (W / 2 + 10, "Aprovado por")):
        pg.traco(x0, yb, x0 + (W / 2 - M - 10), yb, "#999999", 0.6)
        nome = (p.get("criado_por") if rot == "Solicitado por" else p.get("aprovado_por")) or ""
        pg.escrever(x0, yb + 12, f"{rot}{(': ' + nome) if nome else ''}", 8.5, cor="#444444")
    if p.get("aprovado_em"):
        pg.escrever(W / 2 + 10, yb + 24, f"em {p['aprovado_em'][8:10]}/{p['aprovado_em'][5:7]}/{p['aprovado_em'][:4]}", 8, cor="#666666")
    return montar(paginas, f"Pedido de compra {p['id']:04d}"), f"pedido_compra_{p['id']:04d}.pdf"
