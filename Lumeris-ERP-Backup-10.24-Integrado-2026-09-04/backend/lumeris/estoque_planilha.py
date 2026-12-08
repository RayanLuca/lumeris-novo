"""Bloco Estoque – importação da planilha de controle (abas Base_Estoque, Requisicao e Abastecimento), usada na
transição da planilha para o sistema: cria/atualiza itens, traz compras e retiradas com o custo do dia, acha o projeto
ou centro de cada retirada e não conta em dobro o que já foi lançado no sistema. Reimportar não duplica.
Separado do estoque.py em 16/11/2026 sem mudar comportamento; o estoque.py continua oferecendo estes nomes."""
from __future__ import annotations

import datetime as dt
import re

from . import db
from .util import num, parse_date
from .estoque_base import AJUSTE, _agora, _custo_no_dia, _entradas_por_item, _norm
from .estoque_destinos import _indice_projetos, resolver, sincronizar_projetos


# ------------------------------------------------------------------ importação da planilha (transição)
def _ws(wb, *nomes):
    for n in wb.sheetnames:
        if _norm(n) in [_norm(x) for x in nomes]:
            return wb[n]
    raise ValueError(f'A planilha não tem a aba "{nomes[0]}".')


def importar_planilha(con, caminho):
    """Lê a planilha de controle (abas Base_Estoque, Requisicao e Abastecimento) e SUBSTITUI o que veio de importações
    anteriores. Itens são casados pelo nome; o que foi lançado direto no sistema é mantido. Os vínculos de destino
    já feitos continuam valendo."""
    import warnings
    import openpyxl
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        wb = openpyxl.load_workbook(caminho, data_only=True, read_only=True)
    base, req, aba = _ws(wb, "Base_Estoque"), _ws(wb, "Requisicao", "Requisição"), _ws(wb, "Abastecimento")

    def cel(row, i):
        return row[i] if i < len(row) else None

    ignoradas = []

    def data_pl(v):
        """Data da planilha; aceita também digitação sem a 2ª barra (16/062026) ou só números (16062026)."""
        d = parse_date(v)
        if d is None and isinstance(v, str):
            dig = re.sub(r"\D", "", v)
            if len(dig) == 8:
                d = parse_date(f"{dig[:2]}/{dig[2:4]}/{dig[4:]}")
        return d

    def ler(ws, nome_aba, inicio):
        for n, row in enumerate(ws.iter_rows(min_row=inicio, values_only=True), start=inicio):
            item = str(cel(row, 3) or "").strip()
            if not item:
                continue
            d, q = data_pl(cel(row, 0)), num(cel(row, 5))
            if d is None:
                ignoradas.append(f"{nome_aba} linha {n}: data inválida ({cel(row, 0)})")
            elif q <= 0:
                ignoradas.append(f"{nome_aba} linha {n}: quantidade vazia ou zero ({item})")
            else:
                yield d, row, item, q

    itens_pl = []
    for row in base.iter_rows(min_row=2, values_only=True):
        nome = str(cel(row, 3) or "").strip()
        if not nome:
            continue
        itens_pl.append({"codigo": str(cel(row, 2) or "").strip() or None, "nome": nome,
                         "categoria": str(cel(row, 4) or "").strip().upper() or None, "minimo": num(cel(row, 5)),
                         "maximo": num(cel(row, 6)), "saldo_inicial": num(cel(row, 7)), "custo_inicial": num(cel(row, 8))})
    ents, sais = [], []
    for d, row, item, q in ler(aba, "Abastecimento", 3):
        ents.append((d.isoformat(), str(cel(row, 1) or "").strip() or None, str(cel(row, 2) or "").strip() or None, item, q, num(cel(row, 6))))
    for d, row, item, q in ler(req, "Requisicao", 3):
        sais.append((d.isoformat(), str(cel(row, 1) or "").strip() or None, str(cel(row, 2) or "").strip() or None, item, q))
    wb.close()
    if not itens_pl:
        raise ValueError("Nenhum item encontrado na aba Base_Estoque.")

    with db.WRITE_LOCK:
        existentes = {_norm(r["nome"]): r["id"] for r in con.execute("SELECT id, nome FROM estoque_itens")}
        novos = atualizados = 0
        for it in itens_pl:
            iid = existentes.get(_norm(it["nome"]))
            vals = (it["codigo"], it["categoria"], it["minimo"], it["maximo"], it["saldo_inicial"], it["custo_inicial"])
            if iid:
                con.execute("UPDATE estoque_itens SET codigo=?, categoria=?, minimo=?, maximo=?, saldo_inicial=?, custo_inicial=? WHERE id=?", vals + (iid,))
                atualizados += 1
            else:
                existentes[_norm(it["nome"])] = con.execute(
                    "INSERT INTO estoque_itens (codigo, categoria, minimo, maximo, saldo_inicial, custo_inicial, nome, origem) VALUES (?,?,?,?,?,?,?, 'planilha')",
                    vals + (it["nome"],)).lastrowid
                novos += 1
        sem_cadastro = set()

        def item_id(nome):
            k = _norm(nome)
            if k not in existentes:            # item usado nas abas mas fora da Base_Estoque
                existentes[k] = con.execute("INSERT INTO estoque_itens (nome, categoria, origem) VALUES (?, 'SEM CADASTRO', 'planilha')", (nome,)).lastrowid
                sem_cadastro.add(nome)
            return existentes[k]

        # devoluções feitas no sistema sobre requisições da planilha: guardadas pela "assinatura" da linha
        dev_pl = {}
        for r in con.execute("SELECT d.*, s.data sd, s.quem sq, s.destino_texto st, s.item_id si, s.qtd sqtd FROM estoque_devolucoes d "
                             "JOIN estoque_saidas s ON s.id=d.saida_id WHERE s.origem='planilha'"):
            dev_pl.setdefault((r["sd"], r["sq"], r["st"], r["si"], r["sqtd"]), []).append(dict(r))
        con.execute("DELETE FROM estoque_devolucoes WHERE saida_id IN (SELECT id FROM estoque_saidas WHERE origem='planilha')")
        con.execute("DELETE FROM estoque_entradas WHERE origem='planilha'")
        con.execute("DELETE FROM estoque_saidas WHERE origem='planilha'")
        agora = _agora()

        # trava de duplicidade (transição planilha -> sistema): linha da planilha igual a um lançamento feito no sistema
        # (mesma data, item e quantidade) é ignorada. Cada lançamento do sistema "cobre" uma linha só.
        def _livres(sql):
            c = {}
            for r in con.execute(sql):
                k = (r["data"], r["item_id"], round(num(r["qtd"]), 4))
                c[k] = c.get(k, 0) + 1
            return c
        livres_s = _livres("SELECT data, item_id, qtd FROM estoque_saidas WHERE origem IS NOT 'planilha'")
        livres_e = _livres(f"SELECT data, item_id, qtd FROM estoque_entradas WHERE origem IS NOT 'planilha' AND fornecedor IS NOT '{AJUSTE}'")
        duplicadas = []

        def ja_no_sistema(livres, d, iid, q):
            k = (d, iid, round(q, 4))
            if livres.get(k, 0) > 0:
                livres[k] -= 1
                return True
            return False

        for d, forn, nf, item, q, preco in ents:
            if ja_no_sistema(livres_e, d, item_id(item), q):
                duplicadas.append(f"Compra {dt.date.fromisoformat(d):%d/%m/%Y} · {item} · {q:g}")
                continue
            con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, origem, criado_em) VALUES (?,?,?,?,?,?, 'planilha', ?)",
                        (d, forn, nf, item_id(item), q, preco, agora))
        # custo do dia de cada requisição (com todas as compras, da planilha e do sistema)
        ent_idx = _entradas_por_item(con)
        it_rows = {r["id"]: r for r in con.execute("SELECT * FROM estoque_itens")}
        idx, mapa = _indice_projetos(con), {r["chave"]: dict(r) for r in con.execute("SELECT * FROM estoque_destinos")}
        vinc = 0
        for d, quem, dest, item, q in sais:
            iid = item_id(item)
            if ja_no_sistema(livres_s, d, iid, q):
                duplicadas.append(f"Retirada {dt.date.fromisoformat(d):%d/%m/%Y} · {item} · {q:g}")
                continue
            if iid not in it_rows:
                it_rows[iid] = con.execute("SELECT * FROM estoque_itens WHERE id=?", (iid,)).fetchone()
            custo = _custo_no_dia(it_rows[iid], ent_idx.get(iid, []), d)
            vt, vr, cid = resolver(con, dest, idx, mapa)
            vinc += 1 if (vt or cid) else 0
            sid = con.execute("INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor, vinc_tab, vinc_ref, centro_id, origem, criado_em) "
                              "VALUES (?,?,?,?,?,?,?,?,?,?, 'planilha', ?)", (d, quem, dest, iid, q, custo, round(q * custo, 2), vt, vr, cid, agora)).lastrowid
            for x in dev_pl.pop((d, quem, dest, iid, q), []):
                con.execute("INSERT INTO estoque_devolucoes (saida_id, data, qtd, quem, obs, criado_em) VALUES (?,?,?,?,?,?)",
                            (sid, x["data"], x["qtd"], x["quem"], x["obs"], x["criado_em"]))
        con.commit()
    sincronizar_projetos(con)
    n_dup_s = sum(1 for x in duplicadas if x.startswith("Retirada"))
    return {"itens_novos": novos, "itens_atualizados": atualizados, "entradas": len(ents) - (len(duplicadas) - n_dup_s),
            "requisicoes": len(sais) - n_dup_s, "duplicadas_ignoradas": duplicadas,
            "vinculadas": vinc, "sem_vinculo": len(sais) - n_dup_s - vinc, "itens_sem_cadastro": sorted(sem_cadastro),
            "linhas_ignoradas": ignoradas,
            "devolucoes_perdidas": sum(len(v) for v in dev_pl.values())}
