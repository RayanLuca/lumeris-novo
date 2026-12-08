"""Controle financeiro do estoque – nota de compra: ler o PDF/XML (com o item do estoque sugerido e as contas a pagar
candidatas), registrar a nota (itens novos, entradas, conta a pagar, liberação acima do teto, tudo numa transação só
que impede lançar a mesma nota duas vezes) e lembrar o item escolhido para cada código do fornecedor.
Separado do estoque_fin.py em 16/11/2026 sem mudar comportamento; o estoque_fin.py continua oferecendo estes nomes."""
from __future__ import annotations

import datetime as dt
import json
import re

from . import db, estoque, nfe
from .util import norm_empresa, num, parse_date
from .estoque_fin_teto import CATEGORIA, MOTIVOS, _agora, config, teto


# ------------------------------------------------------------------ nota de compra
def _custo_ids(nf) -> list:
    try:
        return [int(x) for x in json.loads(nf["custo_ids"] or "[]")]
    except (ValueError, TypeError):
        return []


def _custos_usados(con) -> set:
    return {i for r in con.execute("SELECT custo_ids FROM estoque_nf WHERE custo_ids IS NOT NULL") for i in _custo_ids(r)}


def _data_custo(c):
    d = parse_date(c["vencimento"]) or parse_date(c["data_pagamento"])
    if d:
        return d
    try:
        return dt.date(int(c["ano"]), int(c["mes"]), 1)
    except (TypeError, ValueError):
        return None


def contas_candidatas(con, fornecedor, numero, total, data, limite=5) -> list:
    """Contas a pagar (Custos) que podem ser desta nota: nº da NF no texto, mesmo valor, mesmo fornecedor."""
    base = parse_date(data) or dt.date.today()
    fk = nfe._forn_chave(fornecedor)
    nf = re.sub(r"\D", "", str(numero or "")).lstrip("0")
    usados = _custos_usados(con)
    out = []
    for c in con.execute("SELECT * FROM custos WHERE valor > 0"):
        if c["id"] in usados or (c["codigo"] in (1, 2, 3, 4, 5, 6, 64, 49, 52, 53, 54, 55, 68)):
            continue
        d = _data_custo(c)
        if not d or not (-45 <= (d - base).days <= 150):
            continue
        txt = estoque._norm(f'{c["descricao"] or ""} {c["observacao"] or ""} {c["fornecedor"] or ""}')
        pts = 0
        if nf and len(nf) >= 3 and re.search(rf"(?<!\d)0*{nf}(?!\d)", txt):
            pts += 3
        if total and abs(num(c["valor"]) - total) <= 0.05:
            pts += 2
        if fk and fk in txt:
            pts += 1
        if pts >= 2:
            out.append({"id": c["id"], "descricao": c["descricao"], "fornecedor": c["fornecedor"], "valor": round(num(c["valor"]), 2),
                        "vencimento": d.isoformat(), "status": c["status"], "so_pagamento": c["so_pagamento"], "pontos": pts, "forte": pts >= 3})
    out.sort(key=lambda x: (-x["pontos"], x["vencimento"]))
    return out[:limite]


def _nome_fornecedor(con, nota) -> str | None:
    """Nome já usado no sistema para este fornecedor (pelo CNPJ das notas anteriores ou pela primeira palavra do nome)."""
    cnpj = re.sub(r"\D", "", nota.get("cnpj") or "")
    if cnpj:
        r = con.execute("SELECT fornecedor FROM estoque_nf WHERE cnpj=? AND fornecedor IS NOT NULL ORDER BY id DESC LIMIT 1", (cnpj,)).fetchone()
        if r:
            return r["fornecedor"]
    fk = nfe._forn_chave(nota.get("fornecedor"))
    if fk:
        cont = {}
        for r in con.execute("SELECT fornecedor, COUNT(*) n FROM estoque_entradas WHERE fornecedor IS NOT NULL GROUP BY fornecedor"):
            if nfe._forn_chave(r["fornecedor"]) == fk:
                cont[r["fornecedor"]] = r["n"]
        if cont:
            return max(cont, key=cont.get)
    return None


def _ja_lancada(con, nota):
    cnpj, numero = re.sub(r"\D", "", nota.get("cnpj") or ""), str(nota.get("numero") or "").lstrip("0")
    r = None
    if nota.get("chave"):
        r = con.execute("SELECT * FROM estoque_nf WHERE chave=?", (nota["chave"],)).fetchone()
    if not r and cnpj and numero:
        r = con.execute("SELECT * FROM estoque_nf WHERE cnpj=? AND ltrim(numero,'0')=?", (cnpj, numero)).fetchone()
    return dict(r) if r else None


def ler_nota(con, d, hoje=None) -> dict:
    """Interpreta o PDF (texto em linhas) ou o XML e devolve a nota pronta para conferência: itens com o item do estoque
    sugerido, contas a pagar que podem ser dela, situação do teto e aviso se já foi lançada."""
    if d.get("xml"):
        nota = nfe.ler_xml(d["xml"])
    elif d.get("paginas"):
        nota = nfe.ler_texto(d["paginas"])
        nota["origem"] = "ocr" if d.get("ocr") else "pdf"
        if d.get("ocr"):
            nota["avisos"].insert(0, "Esta nota é uma imagem: o texto foi reconhecido automaticamente. Confira quantidades e valores antes de lançar.")
    else:
        raise ValueError("Envie o PDF ou o XML da nota.")
    nota["arquivo"] = (d.get("arquivo") or "")[:200] or None
    nota["fornecedor_nota"] = nota.get("fornecedor")
    nota["fornecedor"] = _nome_fornecedor(con, nota) or (nota.get("fornecedor") or "").title() or None
    its = estoque.itens(con)
    sug = {s["n"]: s for s in nfe.sugerir(con, nota, its)}
    for ln in nota["itens"]:
        ln.update({k: v for k, v in sug[ln["n"]].items() if k != "n"})
    ja = _ja_lancada(con, nota)
    nota["ja_lancada"] = {"id": ja["id"], "data": ja["data"], "criado_em": ja["criado_em"]} if ja else None
    num_nf, fk = str(nota.get("numero") or "").lstrip("0"), nfe._forn_chave(nota["fornecedor"])
    if not ja and num_nf:                                  # entradas antigas (planilha/digitadas) com o mesmo nº de NF
        ant = [r for r in con.execute("SELECT fornecedor, data, COUNT(*) n FROM estoque_entradas WHERE ltrim(trim(nf),'0')=? GROUP BY fornecedor, data", (num_nf,))
               if not fk or nfe._forn_chave(r["fornecedor"]) == fk]
        if ant:
            nota["avisos"].insert(0, f'Atenção: já existem {sum(r["n"] for r in ant)} entrada(s) no estoque com a NF {num_nf} de {ant[0]["fornecedor"] or "fornecedor não informado"} '
                                     f'(em {dt.date.fromisoformat(ant[0]["data"]):%d/%m/%Y}). Se for a mesma nota, não lance de novo.')
            nota["entradas_existentes"] = sum(r["n"] for r in ant)
    nota["contas"] = contas_candidatas(con, nota.get("fornecedor_nota") or nota["fornecedor"], nota.get("numero"), nota.get("total_nota"), nota.get("emissao"))
    if nota["fornecedor"] and nota["fornecedor"] != nota.get("fornecedor_nota"):
        vistos = {c["id"] for c in nota["contas"]}
        nota["contas"] += [c for c in contas_candidatas(con, nota["fornecedor"], nota.get("numero"), nota.get("total_nota"), nota.get("emissao")) if c["id"] not in vistos]
        nota["contas"].sort(key=lambda x: -x["pontos"])
    nota["teto"] = teto(con, (hoje or dt.date.today()).strftime("%Y-%m"), hoje=hoje)
    nota["motivos"] = MOTIVOS
    return nota


def _recebida(con, rid):
    r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ValueError("Nota recebida não encontrada.")
    return r


def _conta_auto(con, r, nota) -> dict:
    """Regra combinada (18/11/2026) para nota que veio de Notas recebidas: se as contas a pagar já foram geradas lá, a
    entrada LIGA a elas; se não, a entrada CRIA as contas pelas parcelas (duplicatas) do XML. Nunca as duas."""
    ids = [int(x) for x in str(r["custo_ids"] or "").split(",") if x.strip().isdigit()]
    ids = [i for i in ids if con.execute("SELECT 1 FROM custos WHERE id=?", (i,)).fetchone()]
    if ids:
        return {"modo": "vincular", "custo_ids": ids,
                "texto": f"Liga à(s) {len(ids)} conta(s) a pagar já gerada(s) em Notas recebidas."}
    dups = [{"vencimento": x.get("vencimento"), "valor": x.get("valor")} for x in (nota.get("duplicatas") or []) if num(x.get("valor")) > 0]
    if not dups:
        dups = [{"vencimento": nota.get("emissao") or dt.date.today().isoformat(), "valor": nota.get("total_nota")}]
    return {"modo": "criar", "parcelas": dups,
            "texto": f"Cria a conta a pagar pelas {len(dups)} parcela(s) da nota." if len(dups) > 1 else "Cria a conta a pagar pela parcela da nota."}


def ler_recebida(con, rid, hoje=None) -> dict:
    """Nota da fila "Aguardando conferência": lida do XML guardado em Notas recebidas (exata, sem OCR)."""
    from pathlib import Path
    r = _recebida(con, rid)
    if r["estoque_status"] != "aguardando":
        raise ValueError("Esta nota não está aguardando conferência no estoque.")
    if not r["xml_path"] or not Path(r["xml_path"]).exists():
        raise ValueError("XML da nota não encontrado.")
    nota = ler_nota(con, {"xml": Path(r["xml_path"]).read_text(encoding="utf-8"), "arquivo": f"NF {r['numero'] or ''} (Notas recebidas)"}, hoje)
    nota["recebida_id"] = r["id"]
    nota["empresa"] = r["empresa"] or nota.get("empresa")
    nota["conta_auto"] = _conta_auto(con, r, nota)
    return nota


def _divergencias(d) -> list:
    """Linhas em que chegou quantidade diferente da nota (falta, avaria). Exige o motivo."""
    out = []
    for ln in d.get("linhas") or []:
        if ln.get("qtd_recebida") in (None, "") or ln.get("qtd_nf") in (None, ""):
            continue
        rec, nf = num(ln.get("qtd_recebida")), num(ln.get("qtd_nf"))
        if abs(rec - nf) > 1e-6:
            out.append({"descricao": (ln.get("descricao") or "")[:120], "qtd_nf": nf, "qtd_recebida": rec})
    if out and not (d.get("motivo_divergencia") or "").strip():
        raise ValueError("Chegou quantidade diferente da nota: escreva o motivo (falta, avaria, troca…) para o financeiro cobrar o fornecedor.")
    return out


def registrar_nf(con, d, hoje=None) -> dict:
    """Lança a nota: cria os itens novos, dá entrada no estoque, liga (ou cria) a conta a pagar, guarda o que foi
    escolhido para cada código do fornecedor e, se passar do teto, abre o pedido de liberação.
    Valida tudo antes de gravar a primeira linha."""
    hoje = hoje or dt.date.today()
    receb, diverg = None, []
    if d.get("recebida_id"):                     # veio da fila: chave e conta a pagar decididas aqui (regra combinada)
        receb = _recebida(con, int(num(d["recebida_id"])))
        if receb["estoque_status"] != "aguardando":
            raise ValueError("Esta nota não está aguardando conferência no estoque.")
        from pathlib import Path
        nota_xml = nfe.ler_xml(Path(receb["xml_path"]).read_text(encoding="utf-8")) if receb["xml_path"] else {}
        auto = _conta_auto(con, receb, nota_xml)
        # valores vêm do XML guardado, não da tela: quem confere a nota decide item e quantidade, não o preço
        # (auditoria 19/11/2026, M2). As linhas chegam na mesma ordem dos itens do XML.
        itens_xml = nota_xml.get("itens") or []
        linhas = list(d.get("linhas") or [])
        if itens_xml:
            if len(linhas) != len(itens_xml):
                raise ValueError("As linhas não batem com os itens da nota. Abra a nota de novo pela fila.")
            linhas = [{**{k: v for k, v in ln.items() if k != "preco_unit"}, "custo_total": it.get("custo_total"),
                       "qtd_nf": it.get("qtd")} for ln, it in zip(linhas, itens_xml)]
        d = {**d, "linhas": linhas, "total_nota": nota_xml.get("total_nota") or d.get("total_nota"),
             "chave": receb["chave"], "cnpj": receb["emitente_cnpj"], "numero": d.get("numero") or receb["numero"],
             "origem": "xml", "conta": {k: v for k, v in auto.items() if k != "texto"}}
        diverg = _divergencias(d)                # com a quantidade da nota tirada do XML
    data = estoque._data(d.get("data") or hoje.isoformat())
    forn = (d.get("fornecedor") or "").strip()
    numero = str(d.get("numero") or d.get("nf") or "").strip()
    cnpj = re.sub(r"\D", "", d.get("cnpj") or "")
    por_id = {i["id"]: i for i in estoque.itens(con)}
    por_nome = {estoque._norm(i["nome"]): i["id"] for i in por_id.values()}
    entram, fora, novos = [], [], {}
    for k, ln in enumerate(d.get("linhas") or [], 1):
        acao = ln.get("acao")
        rot = (ln.get("descricao") or f"Linha {k}")[:60]
        if acao == "fora":
            fora.append(ln)
            continue
        if acao not in ("item", "novo"):
            raise ValueError(f'"{rot}": escolha o item do estoque, crie um novo ou marque como fora do estoque.')
        qtd = num(ln.get("qtd"))
        if qtd <= 0:
            raise ValueError(f'"{rot}": informe a quantidade.')
        if ln.get("preco_unit") not in (None, ""):
            preco = num(ln.get("preco_unit"))
            ct = round(qtd * preco, 2)
        else:
            ct = round(num(ln.get("custo_total")), 2)
            preco = round(ct / qtd, 6)
        if preco < 0 or (ln.get("preco_unit") in (None, "") and ln.get("custo_total") in (None, "")):
            raise ValueError(f'"{rot}": informe o valor.')
        if acao == "item":
            iid = int(ln.get("item_id") or 0)
            if iid not in por_id:
                raise ValueError(f'"{rot}": escolha o item do estoque.')
        else:
            nome = ((ln.get("novo") or {}).get("nome") or "").strip()
            if not nome:
                raise ValueError(f'"{rot}": informe o nome do item novo.')
            iid = por_nome.get(estoque._norm(nome))             # já existe com esse nome: usa o existente
            if not iid:
                novos.setdefault(estoque._norm(nome), {"nome": nome, "categoria": (ln.get("novo") or {}).get("categoria") or "SEM CADASTRO"})
                iid = ("novo", estoque._norm(nome))
        entram.append({"ln": ln, "item": iid, "qtd": qtd, "preco": preco, "ct": ct})
    if not entram:
        raise ValueError("Nenhuma linha entra no estoque: escolha o item de pelo menos uma." if fora else "Adicione pelo menos um item.")
    total_est = round(sum(e["ct"] for e in entram), 2)
    total_fora = round(sum(num(x.get("custo_total")) for x in fora), 2)
    total_nota = round(num(d.get("total_nota")), 2) or round(total_est + total_fora, 2)

    if d.get("chave") or (cnpj and numero):
        ja = _ja_lancada(con, {"chave": d.get("chave"), "cnpj": cnpj, "numero": numero})
        if ja:
            raise ValueError(f'Esta nota já foi lançada em {dt.date.fromisoformat(ja["data"]):%d/%m/%Y}. Para lançar de novo, exclua as entradas dela antes.')

    conta = d.get("conta") or {}
    modo = conta.get("modo") or "nenhuma"
    if modo not in ("vincular", "criar", "nenhuma", "sem_conta"):
        raise ValueError("Opção de conta a pagar inválida.")
    ligar, parcelas = [], []
    if modo == "vincular":
        ligar = [int(x) for x in conta.get("custo_ids") or []]
        if not ligar or any(not con.execute("SELECT 1 FROM custos WHERE id=?", (i,)).fetchone() for i in ligar):
            raise ValueError("Escolha a conta a pagar já lançada para vincular.")
    elif modo == "criar":
        if not forn:
            raise ValueError("Informe o fornecedor para criar a conta a pagar.")
        parcelas = [(estoque._data(p.get("vencimento"), "Vencimento"), round(num(p.get("valor")), 2)) for p in conta.get("parcelas") or []]
        if not parcelas:
            parcelas = [(estoque._data(conta.get("vencimento") or data, "Vencimento"), total_nota)]
        if any(v <= 0 for _, v in parcelas):
            raise ValueError("Parcela da conta a pagar com valor inválido.")

    mes = data[:7]
    config(con, hoje)                    # grava o início do controle, se faltar, antes da transação (set_params faz commit)
    empresa = norm_empresa(d.get("empresa"), "ILUMINAR")
    resumo_fora = "; ".join(f'{(x.get("descricao") or "")[:50]} ({num(x.get("custo_total")):.2f})' for x in fora)[:900] or None
    lib = d.get("liberacao") or {}
    ids_novos, eids, lid = {}, [], None
    # ---- grava. Tudo o que conta para "nota repetida" e para o teto do mês fica numa transação só: conferir a nota,
    # calcular o teto, gravar a nota, os itens novos, as entradas e o pedido de liberação. Duas compras ao mesmo tempo
    # não passam do teto sem pedido (a segunda já vê as entradas da primeira) e a mesma nota não entra 2 vezes.
    try:
        with db.transacao_imediata(con):
            if (d.get("chave") or (cnpj and numero)) and _ja_lancada(con, {"chave": d.get("chave"), "cnpj": cnpj, "numero": numero}):
                raise _NotaRepetida()
            sit = teto(con, mes, extra=total_est, hoje=hoje)
            if sit["precisa"] > 0.005 and not (lib.get("motivo") or "").strip():
                raise ValueError(f'Esta compra passa do teto de compras do mês em R$ {sit["precisa"]:,.2f}'.replace(",", "X").replace(".", ",").replace("X", ".")
                                 + ". Informe o motivo para abrir o pedido de liberação.")
            nid = con.execute(
                "INSERT INTO estoque_nf (chave, numero, serie, cnpj, fornecedor, emissao, data, total_produtos, total_nota, total_estoque, empresa, origem, "
                "arquivo, custo_ids, sem_conta, fora, criado_em, recebida_id, divergencia) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (d.get("chave") or None, numero or None, str(d.get("serie") or "") or None, cnpj or None, forn or None,
                 (parse_date(d.get("emissao")) or dt.date.fromisoformat(data)).isoformat(), data, num(d.get("total_produtos")) or None, total_nota, total_est,
                 empresa, d.get("origem") or "manual", (d.get("arquivo") or None), json.dumps(ligar) if ligar else None,
                 1 if modo == "sem_conta" else 0, resumo_fora, _agora(), receb["id"] if receb else None,
                 json.dumps({"linhas": diverg, "motivo": (d.get("motivo_divergencia") or "").strip(), "por": (d.get("conferido_por") or "").strip()},
                            ensure_ascii=False) if diverg else None)).lastrowid
            if receb:                            # a nota sai da fila na mesma transação: duas conferências ao mesmo tempo não entram 2 vezes
                if con.execute("UPDATE fiscal_recebidas SET estoque_status='lancada', estoque_nf_id=?, estoque_divergencia=? "
                               "WHERE id=? AND estoque_status='aguardando'",
                               (nid, json.dumps({"linhas": diverg, "motivo": (d.get("motivo_divergencia") or "").strip(),
                                                 "por": (d.get("conferido_por") or "").strip(), "data": data}, ensure_ascii=False) if diverg else None,
                                receb["id"])).rowcount != 1:
                    raise _NotaRepetida()
            for k, nv in novos.items():
                ex = con.execute("SELECT id FROM estoque_itens WHERE UPPER(TRIM(nome))=UPPER(TRIM(?))", (nv["nome"],)).fetchone()
                ids_novos[k] = ex["id"] if ex else con.execute(
                    "INSERT INTO estoque_itens (codigo, nome, categoria, minimo, maximo, saldo_inicial, custo_inicial, ativo) VALUES (NULL,?,?,0,0,0,0,1)",
                    (nv["nome"].strip(), (nv["categoria"] or "").strip().upper() or None)).lastrowid
            for e in entram:
                iid = ids_novos[e["item"][1]] if isinstance(e["item"], tuple) else e["item"]
                e["item"] = iid
                tp = str(e["ln"].get("tipo") or "").strip().upper()      # 4/12/2026: a entrada já diz se é estoque, uso interno ou patrimônio
                if tp in estoque.TIPOS:
                    con.execute("UPDATE estoque_itens SET tipo=? WHERE id=?", (tp, iid))
                eids.append(con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, criado_em, nf_id) VALUES (?,?,?,?,?,?,?,?)",
                                        (data, forn or None, numero or None, iid, e["qtd"], e["preco"], _agora(), nid)).lastrowid)
            if cnpj:
                for e in entram:
                    _lembrar(con, cnpj, e["ln"], e["item"], e["qtd"])
                for x in fora:
                    _lembrar(con, cnpj, x, None, None)
            if sit["precisa"] > 0.005:
                lid = con.execute("INSERT INTO estoque_liberacoes (mes, valor, origem, fornecedor, nf_id, motivo, pedido_por, pedido_em) VALUES (?,?,?,?,?,?,?,?)",
                                  (mes, round(sit["precisa"], 2), "nota", forn or None, nid, lib.get("motivo").strip(),
                                   (lib.get("por") or "").strip() or None, _agora())).lastrowid
    except _NotaRepetida:
        raise ValueError(_msg_repetida(con, d, cnpj, numero))
    except db.IntegrityError as e:
        if "estoque_nf" in str(e):
            raise ValueError(_msg_repetida(con, d, cnpj, numero))
        raise ValueError("Já existe um item do estoque com esse nome: escolha o item existente na linha da nota.")

    conta_ids = []
    if modo == "criar":
        from . import contas
        part_est = total_est / (total_est + total_fora) if (total_est + total_fora) > 0 else 1.0
        n = len(parcelas)
        for k, (venc, valor) in enumerate(parcelas, 1):
            v_est = round(valor * part_est, 2)
            partes = [(v_est, 1, "Compra de estoque")]
            if round(valor - v_est, 2) > 0.004:
                partes.append((round(valor - v_est, 2), None, "Material fora do estoque"))
            for v, sp, rot in partes:
                if v <= 0:
                    continue
                conta_ids += contas.criar_conta(con, {
                    "tipo": "Pagar", "vencimento": venc, "valor": v, "fornecedor_cliente": forn, "categoria": CATEGORIA, "codigo": 15,
                    "so_pagamento": sp, "empresa": empresa, "parcelas": 1,
                    "descricao": f"{rot}{' · NF ' + numero if numero else ''} · {forn}" + (f" ({k}/{n})" if n > 1 else ""),
                    "observacao": f"Gerada pela entrada de estoque de {dt.date.fromisoformat(data):%d/%m/%Y} ({len(entram)} itens)"
                                  + (f". Fora do estoque: {resumo_fora}" if sp is None and resumo_fora else "")})
        with db.WRITE_LOCK:
            con.execute("UPDATE estoque_nf SET custo_ids=? WHERE id=?", (json.dumps(conta_ids), nid))
            if receb:                            # Notas recebidas mostra "conta gerada" e não deixa gerar de novo
                con.execute("UPDATE fiscal_recebidas SET custo_ids=? WHERE id=? AND COALESCE(custo_ids, '')=''",
                            (",".join(map(str, conta_ids)), receb["id"]))
            con.commit()
    if receb:
        from .fiscal_cadastros import evento
        evento(con, None, receb["id"], "estoque", f"Entrada no estoque: {len(eids)} item(ns), {total_est:.2f}".replace(".", ",")
               + (f". DIVERGÊNCIA: {len(diverg)} linha(s) chegaram diferente da nota — {(d.get('motivo_divergencia') or '').strip()}" if diverg else "."))
    return {"nf_id": nid, "lancadas": len(eids), "total": total_est, "fora": len(fora), "novos": len(ids_novos),
            "conta_ids": conta_ids or ligar, "conta_id": conta_ids[0] if conta_ids else None, "liberacao_id": lid}


class _NotaRepetida(Exception):
    pass


def _msg_repetida(con, d, cnpj, numero):
    ja = _ja_lancada(con, {"chave": d.get("chave"), "cnpj": cnpj, "numero": numero})
    quando = f' em {dt.date.fromisoformat(ja["data"]):%d/%m/%Y}' if ja else ""
    return f"Esta nota já foi lançada{quando}. Para lançar de novo, exclua as entradas dela antes."


def _lembrar(con, cnpj, ln, item_id, qtd):
    """Guarda a escolha feita para o código do fornecedor (item do estoque ou 'fora') para a próxima nota. Sem commit."""
    if ln.get("lembrar") is False:
        return
    desc = estoque._norm(ln.get("descricao"))
    cod = (ln.get("codigo") or "").strip() or ("~" + desc[:80] if desc else "")
    if not cod:
        return
    qn = num(ln.get("qtd_nf"))
    fator = round(qtd / qn, 6) if (qtd and qn > 0) else 1.0
    con.execute("INSERT INTO estoque_nf_mapa (cnpj, cod_forn, descricao, item_id, fator, atualizado_em) VALUES (?,?,?,?,?,?) "
                "ON CONFLICT(cnpj, cod_forn) DO UPDATE SET descricao=excluded.descricao, item_id=excluded.item_id, fator=excluded.fator, "
                "atualizado_em=excluded.atualizado_em", (cnpj, cod, desc[:200], item_id, fator, _agora()))
