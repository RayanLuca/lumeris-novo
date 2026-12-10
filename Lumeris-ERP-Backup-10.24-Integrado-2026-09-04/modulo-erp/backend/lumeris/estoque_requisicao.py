"""Bloco Estoque – Requisições Obras (4/12/2026): quem pode retirar, devolução de vários produtos de um projeto de uma
vez e o PDF da retirada para imprimir e assinar.

- Pessoas: funcionários ativos sem desligamento até hoje, terceiros ativos (RH › Terceiros) e os terceiros da
  bonificação operacional. Mostra o primeiro nome; dois com o mesmo primeiro nome aparecem com o segundo também.
- Devolução em lote: para cada produto, a quantidade sai das retiradas daquele projeto, das mais recentes para as
  mais antigas, cada uma pelo seu próprio custo (estoque.devolver). Tudo é conferido antes de gravar.
"""
from __future__ import annotations

import datetime as dt

from . import estoque
from .estoque_base import _data
from .util import num


def _titulo(s):
    return " ".join(p.capitalize() for p in str(s or "").split())


def pessoas_ativas(con, hoje=None) -> list:
    hoje = (hoje or dt.date.today()).isoformat()
    nomes = []
    for r in con.execute("SELECT nome, desligamento FROM funcionarios WHERE COALESCE(ativo, 1)<>0"):
        if not r["desligamento"] or str(r["desligamento"]) > hoje:
            nomes.append(r["nome"])
    for t, cond in (("terceiros", "COALESCE(ativo, 1)<>0"), ("bonus_participantes", "COALESCE(ativo, 1)<>0 AND papel='terceiro'")):
        try:
            nomes += [r["nome"] for r in con.execute(f"SELECT nome FROM {t} WHERE {cond}")]
        except Exception:                       # banco antigo sem a tabela
            pass
    partes = {}
    for n in nomes:
        p = _titulo(n).split()
        if p:
            partes.setdefault(estoque._norm(" ".join(p)), p)
    contagem = {}
    for p in partes.values():
        contagem[estoque._norm(p[0])] = contagem.get(estoque._norm(p[0]), 0) + 1
    out = set()
    for p in partes.values():
        out.add(p[0] if contagem[estoque._norm(p[0])] == 1 or len(p) == 1 else f"{p[0]} {p[1]}")
    return sorted(out, key=estoque._norm)


def devolver_lote(con, d) -> dict:
    destino = str(d.get("destino") or "")
    t, _, ref = destino.partition(":")
    if not ref:
        raise ValueError("Escolha o projeto.")
    data = _data(d.get("data") or dt.date.today().isoformat(), "Data da devolução")
    nfe = estoque.saidas_nfe(con)
    todas = sorted((s for s in estoque.saidas(con) if s["destino"] == destino and s["id"] not in nfe),
                   key=lambda s: (s["data"], s["id"]), reverse=True)      # mais recentes primeiro, sem depender da consulta
    plano = []
    for x in d.get("itens") or []:
        iid, qtd = int(num(x.get("item_id"))), round(num(x.get("qtd")), 4)
        if qtd <= 0:
            continue
        lst = [s for s in todas if s["item_id"] == iid and s["data"] <= data and s["qtd"] - s["devolvido"] > 1e-9]   # mais recentes primeiro
        disp = round(sum(s["qtd"] - s["devolvido"] for s in lst), 4)
        if not lst or qtd > disp + 1e-9:
            nome = lst[0]["item"] if lst else next((s["item"] for s in todas if s["item_id"] == iid), "produto")
            raise ValueError(f'"{nome}": só {disp:g} podem voltar deste projeto até {dt.date.fromisoformat(data):%d/%m/%Y}.')
        falta = qtd
        for s in lst:
            q = round(min(falta, s["qtd"] - s["devolvido"]), 4)
            if q > 0:
                plano.append((s["id"], q))
                falta = round(falta - q, 4)
            if falta <= 1e-9:
                break
    if not plano:
        raise ValueError("Informe a quantidade de pelo menos um produto.")
    feitos = []
    try:
        for sid, q in plano:
            feitos.append(estoque.devolver(con, {"saida_id": sid, "qtd": q, "data": data, "quem": d.get("quem"), "obs": d.get("obs")}))
    except ValueError:
        for did in feitos:                     # outra devolução chegou junto: desfaz o que já tinha entrado
            estoque.excluir_devolucao(con, did)
        raise
    valor = sum(q * num(next(s["custo_unit"] for s in todas if s["id"] == sid)) for sid, q in plano)
    return {"devolucoes": len(feitos), "valor": round(valor, 2)}


def retirada_pdf(con, ids) -> tuple[bytes, str]:
    """Requisição de material para imprimir e assinar: as retiradas escolhidas (mesmo projeto, data e pessoa)."""
    import json
    from .danfe import A4
    from .pdfdoc import PaginaRica, montar
    ids = {int(x) for x in ids if str(x).strip().isdigit()}
    linhas = [s for s in estoque.saidas(con) if s["id"] in ids]
    if not linhas:
        raise ValueError("Retirada não encontrada.")
    linhas.sort(key=lambda s: (s["item"] or "").upper())
    un = {r["id"]: r["unidade"] for r in con.execute("SELECT id, unidade FROM estoque_itens")}
    emp = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa='ILUMINAR'").fetchone()
    e = json.loads(emp["dados"]) if emp and emp["dados"] else {}
    s0 = linhas[0]
    datas = sorted({s["data"] for s in linhas})
    quem = ", ".join(sorted({s["quem"] for s in linhas if s["quem"]})) or ""
    destino = s0["destino_rotulo"] or s0["destino_texto"] or "sem projeto"
    W, H = A4
    M = 40
    paginas, pg, y = [], None, 0

    def qtd(v):
        v = num(v)
        return (f"{v:,.0f}" if abs(v - round(v)) < 1e-9 else f"{v:,.3f}".rstrip("0")).replace(",", "X").replace(".", ",").replace("X", ".")

    def nova():
        nonlocal pg, y
        pg = PaginaRica(tamanho=A4)
        paginas.append(pg)
        y = M

    def cab():
        nonlocal y
        pg.caixa(M, y, W - 2 * M, 18, "#1E1E1E")
        for x, txt, al in ((M + 6, "Código", "e"), (M + 80, "Produto", "e"), (W - M - 120, "Un.", "e"), (W - M - 60, "Qtd", "d"), (W - M - 6, "Conferido", "d")):
            pg.escrever(x, y + 12.5, txt, 8.5, True, "#FFFFFF", al)
        y += 22

    nova()
    pg.caixa(M, y, W - 2 * M, 4, "#F2B705")
    y += 18
    pg.escrever(M, y + 12, e.get("razao") or "ILUMINAR", 13, True)
    pg.escrever(W - M, y + 12, "REQUISIÇÃO DE MATERIAL", 13, True, alinhar="d")
    y += 20
    pg.escrever(M, y + 9, "Almoxarifado · saída de material para obra", 8.5, cor="#444444")
    pg.escrever(W - M, y + 9, "Data " + " a ".join(f"{dt.date.fromisoformat(x):%d/%m/%Y}" for x in (datas[0], datas[-1]) if x)
                if len(datas) > 1 else f"Data {dt.date.fromisoformat(datas[0]):%d/%m/%Y}", 8.5, cor="#444444", alinhar="d")
    y += 22
    pg.caixa(M, y, W - 2 * M, 50, "#F5F5F5", "#DDDDDD")
    pg.escrever(M + 10, y + 15, "PROJETO / CENTRO DE CUSTO", 7.5, True, "#777777")
    pg.escrever(M + 10, y + 32, destino, 11, True, maxw=W - 2 * M - 180)
    pg.escrever(W - M - 160, y + 15, "RETIRADO POR", 7.5, True, "#777777")
    pg.escrever(W - M - 160, y + 32, quem or "—", 11, True, maxw=150)
    y += 64
    cab()
    for k, s in enumerate(linhas):
        if y > H - 130:
            nova()
            cab()
        if k % 2:
            pg.caixa(M, y - 4, W - 2 * M, 16, "#FAFAFA")
        pg.escrever(M + 6, y + 8, s["item_codigo"] or "", 8.5, maxw=70)
        pg.escrever(M + 80, y + 8, s["item"], 8.5, maxw=W - 2 * M - 220)
        pg.escrever(W - M - 120, y + 8, un.get(s["item_id"]) or "UN", 8.5)
        pg.escrever(W - M - 60, y + 8, qtd(s["qtd"]), 8.5, alinhar="d")
        pg.caixa(W - M - 20, y - 1, 10, 10, "#FFFFFF", "#888888")
        y += 16
    pg.traco(M, y, W - M, y, "#1E1E1E", 0.8)
    y += 16
    pg.escrever(M, y, f"{len(linhas)} produto(s). Confira o material na entrega; o que voltar da obra é lançado como devolução.", 8, cor="#666666")
    obs = "; ".join(sorted({s["obs"] for s in linhas if s.get("obs")}))
    if obs:
        y = pg.paragrafo(M, y + 6, "Observação: " + obs, 9, W - 2 * M)
    yb = H - 90
    for x0, rot in ((M, f"Retirado por{(': ' + quem) if quem else ''}"), (W / 2 + 10, "Entregue por (almoxarifado)")):
        pg.traco(x0, yb, x0 + (W / 2 - M - 10), yb, "#999999", 0.6)
        pg.escrever(x0, yb + 12, rot, 8.5, cor="#444444", maxw=W / 2 - M - 10)
    return montar(paginas, "Requisição de material"), f"requisicao_{datas[0]}_{(s0['destino_rotulo'] or 'material')[:20].strip().replace(' ', '_').replace('/', '-')}.pdf"
