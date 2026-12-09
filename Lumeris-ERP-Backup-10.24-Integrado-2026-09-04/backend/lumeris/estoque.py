"""Módulo Estoque: itens, compras (entradas) e requisições (saídas).

Regras (combinadas com o financeiro):
- custo médio ponderado = (saldo inicial × custo inicial + compras até a data) ÷ (saldo inicial + qtd comprada até a data);
- cada requisição grava o custo médio DO DIA da retirada (o valor fica fixo);
- requisição com destino = projeto (instalação/manutenção) soma no campo Estoque do projeto (DRE linha 15, na entrega técnica);
- requisição com destino = centro interno (Uniforme, EPI, Ferramentas…) entra na DRE na linha do centro, no mês da retirada;
- requisição sem destino vinculado só baixa o estoque (não entra nas contas);
- compras no estoque NÃO geram conta a pagar (a compra já é lançada em Custos).

Organização (desde 16/11/2026), sempre usada como estoque.<nome> pelo resto do sistema:
  estoque_base.py       peças comuns, custo médio do dia e saldo de cada item (itens)
  estoque_destinos.py   destino das requisições (projeto ou centro), vínculos, centros, soma do material nos projetos
  estoque_relatorios.py reposição automática, saídas internas e requisição por mês (só leitura)
  estoque_planilha.py   importação da planilha de controle (transição)
  estoque.py (este)     cadastro de itens, compras, requisições, devoluções, lotes, contagem, mín/máx, listas e painel
"""
from __future__ import annotations

import datetime as dt

from . import db, trilha
from .util import norm_empresa, num
# peças comuns, custo médio e saldos: ficam em estoque_base.py; continuam disponíveis como estoque.<nome>
from .estoque_base import (  # noqa: F401
    AJUSTE, DIAS_ALERTA, DIAS_CONSUMO, DIAS_MAX, DIAS_MIN, FORA_FORNECEDOR, PERDAS, PROJ_TABS, ROTULO_TAB, TIPOS, _agora, _chave_id,
    _custo_no_dia, _data, _entradas_por_item, _norm, custo_no_dia, de_giro, itens, tipo_de, tipo_padrao)
# destinos das requisições, centros e soma do material nos projetos: ficam em estoque_destinos.py
from .estoque_destinos import (  # noqa: F401
    PALAVRAS_VAZIAS, _centro_ajuste, _centro_perdas, _centro_por_texto, _centros_fora_consumo, _destino, _indice_projetos,
    _palavras, _projetos, _rotulo_destino, destinos, resolver, salvar_centro, sincronizar_projetos, sugerir, vincular_destino)
# relatórios (reposição, saídas internas, requisição por mês): ficam em estoque_relatorios.py
from .estoque_relatorios import reposicao, requisicao_por_mes, saidas_internas  # noqa: F401
# importação da planilha de controle (transição): fica em estoque_planilha.py
from .estoque_planilha import _ws, importar_planilha  # noqa: F401


# ------------------------------------------------------------------ cadastros
def salvar_item(con, d, iid=None):
    nome = (d.get("nome") or "").strip()
    if not nome:
        raise ValueError("Informe o nome do item.")
    dup = con.execute("SELECT id FROM estoque_itens WHERE UPPER(TRIM(nome))=UPPER(TRIM(?)) AND id<>?", (nome, iid or 0)).fetchone()
    if dup:
        raise ValueError("Já existe um item com esse nome.")
    categoria = (d.get("categoria") or "").strip().upper() or None
    # Produtos (4/12/2026): tipo, unidade e fornecedor preferido; quem não manda o campo mantém o que está gravado
    atual = con.execute("SELECT tipo, unidade, fornecedor_id, vida_util_meses, aquisicao FROM estoque_itens WHERE id=?", (iid,)).fetchone() if iid else None
    tipo = d.get("tipo") if "tipo" in d else (atual["tipo"] if atual else None)
    tipo = (tipo or "").strip().upper() or None          # vazio = pelo tipo da categoria (estoque_base.tipo_de)
    tipo = "PATRIMONIO" if tipo == "FERRAMENTA" else tipo
    if tipo and tipo not in TIPOS:
        raise ValueError("Tipo do produto inválido.")
    unidade = ((d.get("unidade") or "").strip().upper() or None) if "unidade" in d else (atual["unidade"] if atual else None)
    forn = d.get("fornecedor_id") if "fornecedor_id" in d else (atual["fornecedor_id"] if atual else None)
    forn = int(num(forn)) or None
    if forn and not con.execute("SELECT 1 FROM estoque_fornecedores WHERE id=?", (forn,)).fetchone():
        raise ValueError("Fornecedor não encontrado.")
    vida = d.get("vida_util_meses") if "vida_util_meses" in d else (atual["vida_util_meses"] if atual else None)
    vida = int(num(vida)) or None
    if vida is not None and not 1 <= vida <= 600:
        raise ValueError("Vida útil inválida (em meses).")
    aquis = d.get("aquisicao") if "aquisicao" in d else (atual["aquisicao"] if atual else None)
    aquis = _data(aquis, "Data de aquisição") if aquis else None
    vals = ((d.get("codigo") or "").strip() or None, nome, categoria,
            num(d.get("minimo")), num(d.get("maximo")), num(d.get("saldo_inicial")), num(d.get("custo_inicial")),
            0 if d.get("ativo") in (0, False, "0") else 1, tipo, unidade, forn, vida, aquis)
    try:
        with db.WRITE_LOCK:
            if iid:
                con.execute("UPDATE estoque_itens SET codigo=?, nome=?, categoria=?, minimo=?, maximo=?, saldo_inicial=?, "
                            "custo_inicial=?, ativo=?, tipo=?, unidade=?, fornecedor_id=?, vida_util_meses=?, aquisicao=? WHERE id=?", vals + (iid,))
            else:
                iid = con.execute("INSERT INTO estoque_itens (codigo, nome, categoria, minimo, maximo, saldo_inicial, custo_inicial, ativo, "
                                  "tipo, unidade, fornecedor_id, vida_util_meses, aquisicao) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", vals).lastrowid
            con.commit()
    except db.IntegrityError:               # outro cadastro com o mesmo nome chegou junto (índice ux_estoque_itens_nome)
        con.rollback()
        raise ValueError("Já existe um item com esse nome.")
    return iid


def excluir_item(con, iid):
    if con.execute("SELECT 1 FROM estoque_entradas WHERE item_id=? UNION SELECT 1 FROM estoque_saidas WHERE item_id=?", (iid, iid)).fetchone():
        raise ValueError("Item com movimentação não pode ser excluído: desative-o.")
    with db.WRITE_LOCK:
        con.execute("DELETE FROM estoque_itens WHERE id=?", (iid,))
        con.commit()


def salvar_entrada(con, d, eid=None):
    item_id = int(d.get("item_id") or 0)
    if not con.execute("SELECT 1 FROM estoque_itens WHERE id=?", (item_id,)).fetchone():
        raise ValueError("Escolha o item.")
    qtd, preco = num(d.get("qtd")), num(d.get("preco_unit"))
    if qtd <= 0:
        raise ValueError("Informe a quantidade comprada.")
    if preco < 0:
        raise ValueError("Preço inválido.")
    vals = (_data(d.get("data")), (d.get("fornecedor") or "").strip() or None, (str(d.get("nf") or "")).strip() or None, item_id, qtd, preco)
    with db.WRITE_LOCK:
        if eid:
            con.execute("UPDATE estoque_entradas SET data=?, fornecedor=?, nf=?, item_id=?, qtd=?, preco_unit=? WHERE id=?", vals + (eid,))
        else:
            eid = con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, criado_em) VALUES (?,?,?,?,?,?,?)",
                              vals + (_agora(),)).lastrowid
        con.commit()
    return eid


def excluir_entrada(con, eid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM estoque_entradas WHERE id=?", (eid,))
        con.commit()


def _regra_tipo(con, item, vt, cid, cod, sid):
    """4/12/2026: material de obra vai para projeto/centro; uso interno vai para centro de custo + linha da DRE (nunca
    para obra); patrimônio não sai por requisição (só deprecia). Correção de retirada antiga não é barrada."""
    tipo = tipo_de(item)
    if sid:
        return
    if tipo == "PATRIMONIO":
        raise ValueError(f'"{item["nome"]}" é patrimônio: não sai por requisição (fica em Patrimônio e só deprecia).')
    if tipo == "USO_INTERNO" and vt:
        raise ValueError(f'"{item["nome"]}" é de uso interno: retire pela aba Uso interno, com centro de custo e linha da DRE.')
    if tipo == "USO_INTERNO" and not cid and not cod:
        raise ValueError(f'"{item["nome"]}" é de uso interno: escolha o centro de custo e a linha da DRE.')


def _linha_dre(con, d):
    cod = d.get("codigo_dre")
    cod = int(cod) if str(cod or "").strip().isdigit() else None
    if cod is not None and not con.execute("SELECT 1 FROM plano_contas WHERE codigo=?", (cod,)).fetchone():
        raise ValueError("Linha da DRE inválida.")
    return cod


def salvar_saida(con, d, sid=None):
    item_id = int(d.get("item_id") or 0)
    item = con.execute("SELECT * FROM estoque_itens WHERE id=?", (item_id,)).fetchone()
    if not item:
        raise ValueError("Escolha o item.")
    qtd = num(d.get("qtd"))
    if qtd <= 0:
        raise ValueError("Informe a quantidade retirada.")
    data = _data(d.get("data"))
    vt, vr, cid = _destino(con, d.get("destino"))
    cod = _linha_dre(con, d) if not (vt or cid) else None
    cc = ((d.get("centro_custos") or "").strip() or None) if cod else None
    emp = norm_empresa(d.get("empresa"), "ILUMINAR") if cod else None
    if cod and not cc:
        raise ValueError("Escolha o centro de custo.")
    _regra_tipo(con, item, vt, cid, cod, sid)
    texto = (d.get("destino_texto") or "").strip() or _rotulo_destino(con, vt, vr, cid) or cc
    custo = custo_no_dia(con, item_id, data)
    if sid:
        ant = con.execute("SELECT * FROM estoque_saidas WHERE id=?", (sid,)).fetchone()
        if not ant:
            raise ValueError("Requisição não encontrada.")
        dev = num(con.execute("SELECT SUM(qtd) FROM estoque_devolucoes WHERE saida_id=?", (sid,)).fetchone()[0])
        if qtd < dev - 1e-9:
            raise ValueError(f"Já foram devolvidas {dev:g} unidades desta requisição: a quantidade não pode ficar menor.")
        if ant["item_id"] == item_id and ant["data"] == data and ant["custo_unit"] is not None:
            custo = ant["custo_unit"]          # o custo do dia fica fixo ao corrigir destino/quantidade
    vals = (data, (d.get("quem") or "").strip() or None, texto, item_id, qtd, custo, round(qtd * custo, 2), vt, vr, cid,
            (d.get("obs") or "").strip() or None, cod, cc, emp)
    with db.WRITE_LOCK:
        if sid:
            con.execute("UPDATE estoque_saidas SET data=?, quem=?, destino_texto=?, item_id=?, qtd=?, custo_unit=?, valor=?, "
                        "vinc_tab=?, vinc_ref=?, centro_id=?, obs=?, codigo_dre=?, centro_custos=?, empresa=? WHERE id=?", vals + (sid,))
        else:
            sid = con.execute("INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor, vinc_tab, "
                              "vinc_ref, centro_id, obs, codigo_dre, centro_custos, empresa, criado_em, lancado_por) "
                              "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", vals + (_agora(), trilha.lancador())).lastrowid
        con.commit()
    sincronizar_projetos(con)
    return sid


def devolver(con, d):
    """Devolução completa ou parcial de uma requisição: o material volta ao estoque pelo mesmo custo da retirada
    e o valor sai do projeto/centro de custo (na DRE dos centros internos, no mês da devolução)."""
    s = con.execute("SELECT * FROM estoque_saidas WHERE id=?", (int(d.get("saida_id") or 0),)).fetchone()
    if not s:
        raise ValueError("Requisição não encontrada.")
    qtd = num(d.get("qtd"))
    ja = num(con.execute("SELECT SUM(qtd) FROM estoque_devolucoes WHERE saida_id=?", (s["id"],)).fetchone()[0])
    resta = round(num(s["qtd"]) - ja, 4)
    if qtd <= 0:
        raise ValueError("Informe a quantidade devolvida.")
    if qtd > resta + 1e-9:
        raise ValueError(f"Só restam {resta:g} unidades desta requisição para devolver.")
    data = _data(d.get("data") or dt.date.today().isoformat(), "Data da devolução")
    if data < s["data"]:
        raise ValueError("A devolução não pode ser antes da retirada.")
    # a conferência acima é só para a mensagem; a garantia está no próprio comando: só grava se o já devolvido + esta
    # devolução couber na retirada (duas devoluções ao mesmo tempo não passam do que foi retirado)
    with db.WRITE_LOCK:
        cur = con.execute(
            "INSERT INTO estoque_devolucoes (saida_id, data, qtd, quem, obs, criado_em, lancado_por) SELECT ?,?,?,?,?,?,? "
            "WHERE (SELECT COALESCE(SUM(qtd), 0) FROM estoque_devolucoes WHERE saida_id=?) + ? <= (SELECT qtd FROM estoque_saidas WHERE id=?) + 1e-9",
            (s["id"], data, qtd, (d.get("quem") or "").strip() or None, (d.get("obs") or "").strip() or None, _agora(),
             trilha.lancador(), s["id"], qtd, s["id"]))
        con.commit()
    if cur.rowcount != 1:
        ja = num(con.execute("SELECT SUM(qtd) FROM estoque_devolucoes WHERE saida_id=?", (s["id"],)).fetchone()[0])
        raise ValueError(f"Só restam {round(num(s['qtd']) - ja, 4):g} unidades desta requisição para devolver.")
    sincronizar_projetos(con)
    return cur.lastrowid


def excluir_devolucao(con, did):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM estoque_devolucoes WHERE id=?", (did,))
        con.commit()
    sincronizar_projetos(con)


def excluir_saida(con, sid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM estoque_devolucoes WHERE saida_id=?", (sid,))
        con.execute("DELETE FROM estoque_saidas WHERE id=?", (sid,))
        con.commit()
    sincronizar_projetos(con)


# ------------------------------------------------------------------ consultas
def saidas(con, filtros=None):
    f = filtros or {}
    sql = ("SELECT s.*, i.nome item, i.codigo item_codigo, c.nome centro FROM estoque_saidas s "
           "JOIN estoque_itens i ON i.id=s.item_id LEFT JOIN estoque_centros c ON c.id=s.centro_id WHERE 1=1")
    args = []
    if f.get("projeto"):
        t, _, r = str(f["projeto"]).partition(":")
        sql += " AND s.vinc_tab=? AND s.vinc_ref=?"
        args += [t, int(r or 0)]
    sql += " ORDER BY s.data DESC, s.id DESC"
    rot = {}
    out = []
    devs = {}
    for r in con.execute("SELECT * FROM estoque_devolucoes ORDER BY data, id"):
        devs.setdefault(r["saida_id"], []).append(dict(r))
    for s in con.execute(sql, args):
        d = dict(s)
        k = (d["vinc_tab"], d["vinc_ref"], d["centro_id"])
        if k not in rot:
            rot[k] = _rotulo_destino(con, *k)
        d["destino_rotulo"] = rot[k]
        d["destino"] = f'{d["vinc_tab"]}:{d["vinc_ref"]}' if d["vinc_tab"] else (f'centro:{d["centro_id"]}' if d["centro_id"] else "")
        d["interno"] = bool(d.get("codigo_dre"))                 # uso interno: centro de custo + linha da DRE
        if d["interno"] and not d["destino_rotulo"]:
            d["destino_rotulo"] = d["centro_custos"]
        d["devolucoes"] = devs.get(d["id"], [])
        d["devolvido"] = round(sum(num(x["qtd"]) for x in d["devolucoes"]), 4)
        d["valor_liquido"] = round(num(d["valor"]) - d["devolvido"] * num(d["custo_unit"]), 2)
        out.append(d)
    return out


def saidas_nfe(con) -> set:
    """Saídas que são a baixa de uma NF-e de venda (Fiscal › Registrar emitida): só o financeiro altera."""
    import json
    ids = set()
    for (srv,) in con.execute("SELECT servico FROM fiscal_notas WHERE servico LIKE '%saidas_estoque%'"):
        try:
            ids.update(int(x) for x in (json.loads(srv or "{}").get("saidas_estoque") or []))
        except (ValueError, TypeError):
            pass
    return ids


def entradas(con):
    return [dict(r) for r in con.execute("SELECT e.*, i.nome item, i.codigo item_codigo, ROUND(e.qtd*e.preco_unit, 2) valor "
                                         "FROM estoque_entradas e JOIN estoque_itens i ON i.id=e.item_id ORDER BY e.data DESC, e.id DESC")]


def opcoes(con):
    proj = []
    for t in PROJ_TABS:
        for r in con.execute(f"SELECT id, id_projeto, cliente, status_{'projeto' if t == 'instalacao' else 'fin'} st FROM {t} ORDER BY id DESC"):
            proj.append({"valor": f"{t}:{r['id']}", "rotulo": f'{r["id_projeto"] or ""} {r["cliente"] or ""}'.strip(),
                         "tipo": ROTULO_TAB[t], "status": r["st"]})
    centros = [dict(r) for r in con.execute("SELECT c.*, p.nome linha_dre FROM estoque_centros c LEFT JOIN plano_contas p ON p.codigo=c.codigo_dre ORDER BY c.nome")]
    cats = sorted({r[0] for r in con.execute("SELECT DISTINCT categoria FROM estoque_itens WHERE categoria IS NOT NULL")})
    cc = sorted({r[0] for r in con.execute("SELECT nome FROM centros_custo")} | {r[0] for r in con.execute(
        "SELECT DISTINCT centro_custos FROM estoque_saidas WHERE centro_custos IS NOT NULL")}, key=_norm)
    return {"projetos": proj, "centros": centros, "categorias": cats, "centros_custo": cc,
            "plano": [dict(r) for r in con.execute("SELECT codigo, grupo, nome FROM plano_contas ORDER BY codigo")]}


def painel(con, hoje=None):
    hoje = hoje or dt.date.today()
    its = itens(con)
    mes = hoje.strftime("%Y-%m")
    s_mes = con.execute("SELECT COALESCE(SUM(valor),0) FROM estoque_saidas WHERE substr(data,1,7)=?", (mes,)).fetchone()[0]
    s_mes -= con.execute("SELECT COALESCE(SUM(d.qtd * COALESCE(s.custo_unit,0)),0) FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id "
                         "WHERE substr(d.data,1,7)=?", (mes,)).fetchone()[0]
    e_mes = con.execute("SELECT COALESCE(SUM(qtd*preco_unit),0) FROM estoque_entradas WHERE substr(data,1,7)=?", (mes,)).fetchone()[0]
    cat = {}
    for i in its:
        c = cat.setdefault(i["categoria"] or "SEM CATEGORIA", {"categoria": i["categoria"] or "SEM CATEGORIA", "itens": 0, "valor": 0.0})
        c["itens"] += 1
        c["valor"] = round(c["valor"] + i["valor"], 2)
    proj = {}
    for s in saidas(con):
        k = s["destino_rotulo"] or f'(sem vínculo) {s["destino_texto"] or ""}'.strip()
        x = proj.setdefault(k, {"destino": k, "vinculado": bool(s["destino"]), "valor": 0.0, "qtd": 0})
        x["valor"] = round(x["valor"] + num(s["valor_liquido"]), 2)
        x["qtd"] += 1
    sem = [x for x in destinos(con) if not x["vinculado"]]
    por_tipo = {t: round(sum(i["valor"] for i in its if i["tipo"] == t), 2) for t in TIPOS}
    # 4/12/2026: o valor do estoque é só o material de obra; uso interno e patrimônio ficam em contas à parte
    return {"valor_total": por_tipo["MATERIAL"], "valor_uso_interno": por_tipo["USO_INTERNO"], "valor_patrimonio": por_tipo["PATRIMONIO"],
            "itens": sum(1 for i in its if i["tipo"] == "MATERIAL"),
            "comprar": sum(1 for i in its if i["abaixo_min"]), "zerados": sum(1 for i in its if i["zerado"]),
            "excesso": sum(1 for i in its if i["acima_max"]), "saidas_mes": round(s_mes, 2), "entradas_mes": round(e_mes, 2),
            "categorias": sorted(cat.values(), key=lambda x: -x["valor"]),
            "por_destino": sorted(proj.values(), key=lambda x: -x["valor"])[:25],
            "sem_vinculo": {"destinos": len(sem), "valor": round(sum(x["valor"] for x in sem), 2)},
            "a_comprar": [i for i in its if i["abaixo_min"]][:60]}


# ------------------------------------------------------------------ lançamentos em lote (requisição rápida e compra por nota)
def _itens_lote(con, itens, com_preco=False):
    """Valida a lista inteira antes de gravar qualquer linha (ou tudo entra, ou nada entra)."""
    out = []
    for i, x in enumerate(itens or [], 1):
        iid, qtd = int(x.get("item_id") or 0), num(x.get("qtd"))
        it = con.execute("SELECT nome FROM estoque_itens WHERE id=?", (iid,)).fetchone()
        if not it:
            raise ValueError(f"Item {i}: escolha o item.")
        if qtd <= 0:
            raise ValueError(f'"{it["nome"]}": informe a quantidade.')
        preco = num(x.get("preco_unit")) if com_preco else None
        if com_preco and (x.get("preco_unit") in (None, "") or preco < 0):
            raise ValueError(f'"{it["nome"]}": informe o preço unitário.')
        out.append((iid, qtd, preco))
    if not out:
        raise ValueError("Adicione pelo menos um item.")
    return out


def lote_saidas(con, d):
    """Requisição rápida: uma retirada com vários itens para o mesmo destino e pessoa."""
    itens = _itens_lote(con, d.get("itens"))
    data = _data(d.get("data") or dt.date.today().isoformat())
    vt, _, cid = _destino(con, d.get("destino"))         # valida o destino antes de gravar
    cod = _linha_dre(con, d) if not (vt or cid) else None
    for iid, _, _ in itens:                              # confere o tipo de todos antes de gravar o primeiro
        _regra_tipo(con, con.execute("SELECT * FROM estoque_itens WHERE id=?", (iid,)).fetchone(), vt, cid, cod, None)
    extra = {k: d.get(k) for k in ("codigo_dre", "centro_custos", "empresa")}
    ids = [salvar_saida(con, {"data": data, "quem": d.get("quem"), "destino": d.get("destino"), "obs": d.get("obs"),
                              "item_id": iid, "qtd": qtd, **extra}) for iid, qtd, _ in itens]
    total = con.execute(f"SELECT COALESCE(SUM(valor),0) FROM estoque_saidas WHERE id IN ({','.join('?' * len(ids))})", ids).fetchone()[0]
    return {"lancadas": len(ids), "total": round(num(total), 2), "ids": ids}


def lote_entradas(con, d):
    """Compra por nota digitada: fornecedor e NF uma vez, vários itens. Opcionalmente cria a conta a pagar em Custos como
    'só pagamento' (o custo do material entra na DRE pelas requisições, não pela compra). Passa pelo mesmo registro da
    nota lida do PDF (estoque_fin.registrar_nf): fica ligada à conta a pagar e respeita o teto de compras."""
    itens = _itens_lote(con, d.get("itens"), com_preco=True)
    from . import estoque_fin
    conta = {"modo": "criar", "vencimento": d.get("vencimento")} if d.get("conta_pagar") else {"modo": d.get("conta_modo") or "nenhuma"}
    r = estoque_fin.registrar_nf(con, {
        "data": d.get("data"), "fornecedor": d.get("fornecedor"), "numero": d.get("nf"), "empresa": d.get("empresa"), "origem": "manual",
        "linhas": [{"acao": "item", "item_id": iid, "qtd": qtd, "preco_unit": preco, "tipo": (x or {}).get("tipo")}
                   for (iid, qtd, preco), x in zip(itens, d.get("itens") or [])],
        "conta": conta, "liberacao": d.get("liberacao")})
    if d.get("pedido_id"):                 # entrada feita a partir de um pedido de compra (4/12/2026): o pedido fica recebido
        from . import estoque_fornecedores, estoque_pedidos
        pid = int(num(d.get("pedido_id")))
        try:
            estoque_pedidos.mudar(con, pid, "receber", nf_id=r["nf_id"])
        except ValueError:
            pass                           # pedido já recebido, cancelado ou excluído: a entrada vale do mesmo jeito
        p = con.execute("SELECT fornecedor_id FROM estoque_pedidos WHERE id=?", (pid,)).fetchone()
        nome = (d.get("fornecedor") or "").strip()
        if p and p["fornecedor_id"] and nome and not estoque_fornecedores.fornecedor_do_nome(con, nome):
            estoque_fornecedores.ligar(con, [{"nome": nome, "fornecedor_id": p["fornecedor_id"]}])   # o nome digitado fica ligado ao cadastro
    return {"lancadas": r["lancadas"], "total": r["total"], "conta_id": r["conta_id"], "nf_id": r["nf_id"], "liberacao_id": r["liberacao_id"]}


def aplicar_minmax(con, lista):
    """Grava mínimo e máximo em vários itens de uma vez: [{id, minimo, maximo}]."""
    n = 0
    with db.WRITE_LOCK:
        for x in lista or []:
            mn, mx = num(x.get("minimo")), num(x.get("maximo"))
            if mn < 0 or mx < 0 or (mx and mn > mx):
                raise ValueError("Mínimo e máximo inválidos.")
            n += con.execute("UPDATE estoque_itens SET minimo=?, maximo=? WHERE id=?", (mn, mx, int(x.get("id") or 0))).rowcount
        con.commit()
    return {"alterados": n}


def contagem(con, d):
    """Inventário: [{item_id, contado}]. A diferença para o saldo do sistema vira um ajuste datado: sobra entra como
    entrada pelo custo médio (não muda o custo médio); falta sai para o centro interno 'Ajuste de inventário',
    que fica fora da DRE. Nada do histórico é apagado."""
    data = _data(d.get("data") or dt.date.today().isoformat())
    quem = (d.get("quem") or "").strip() or None
    # ler os saldos e lançar os ajustes numa transação só: a mesma contagem enviada 2 vezes ao mesmo tempo ajusta uma
    # vez (a segunda espera, já lê o saldo corrigido e não encontra diferença)
    with db.transacao_imediata(con):
        saldos = {i["id"]: i for i in itens(con)}
        ajustes = []
        for x in d.get("itens") or []:
            if x.get("contado") in (None, ""):
                continue
            it = saldos.get(int(x.get("item_id") or 0))
            if not it:
                raise ValueError("Item não encontrado.")
            contado = num(x.get("contado"))
            if contado < 0:
                raise ValueError(f'"{it["nome"]}": a quantidade contada não pode ser negativa.')
            dif = round(contado - it["saldo"], 4)
            if abs(dif) > 1e-6:
                ajustes.append((it, dif))
        if not ajustes:
            return {"ajustados": 0, "sobras": 0, "faltas": 0, "valor": 0.0}
        r = con.execute("SELECT id FROM estoque_centros WHERE nome=?", (AJUSTE,)).fetchone()
        cid = r["id"] if r else con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", (AJUSTE, None, "ILUMINAR")).lastrowid
        valor = 0.0
        for it, dif in ajustes:
            obs = f"Contagem de {dt.date.fromisoformat(data):%d/%m/%Y}: sistema {it['saldo']:g}, contado {it['saldo'] + dif:g}"
            if dif > 0:      # sobra: entra pelo custo médio (não muda o custo médio)
                con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, criado_em) VALUES (?,?,?,?,?,?,?)",
                            (data, AJUSTE, None, it["id"], dif, it["custo_medio"], _agora()))
            else:            # falta: sai para o centro "Ajuste de inventário" pelo custo do dia
                custo = custo_no_dia(con, it["id"], data)
                con.execute("INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor, vinc_tab, vinc_ref, centro_id, obs, criado_em) "
                            "VALUES (?,?,?,?,?,?,?,NULL,NULL,?,?,?)", (data, quem, AJUSTE, it["id"], -dif, custo, round(-dif * custo, 2), cid, obs, _agora()))
            valor += dif * num(it["custo_medio"])
    return {"ajustados": len(ajustes), "sobras": sum(1 for _, x in ajustes if x > 0), "faltas": sum(1 for _, x in ajustes if x < 0),
            "valor": round(valor, 2)}


