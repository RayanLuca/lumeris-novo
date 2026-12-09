"""Contas a receber e a pagar.
Receber: saldo aberto dos clientes (projetos, contínua, ISS/IMS), com programação de parcelas e baixa, + lançamentos Receber.
Pagar: nasce do bloco Custos (por empresa), mais lançamentos avulsos. Tudo alimenta o fluxo e a conciliação.

Organização (desde 16/11/2026), sempre usada como contas.<nome> pelo resto do sistema:
  contas_base.py             constantes e ajudantes (formas, origens, categoria -> código da DRE, datas, R$)
  contas_titulos.py          montagem dos títulos, lista das telas (itens) e resumos — só leitura
  contas_ajustes.py          editar parcela e ajustar título, com a trava do valor que a tela mostrava
  contas_forma_pagamento.py  aba "Forma de pagamento" do cadastro do projeto
  contas.py (este)           gravação: programar parcelas, baixar (e em lote), criar conta, contrato contínuo,
                             editar/excluir conta e aplicar a conciliação antiga"""
from __future__ import annotations

import datetime as dt

from . import conciliacao, db, tables
from .util import norm_empresa, num, parse_date
# peças comuns: ficam em contas_base.py; continuam disponíveis como contas.<nome>
from .contas_base import (  # noqa: F401
    BANCOS, CATEGORIA_CODIGO, CODIGOS_RECEITA, FORMAS, FP_ORIGENS, ORIGENS, ORIGENS_PROJETO, _add_meses, _brl_txt, _data_ok,
    _norm, _rotulos, custo_vencimento)
# montagem dos títulos e lista das telas (só leitura): fica em contas_titulos.py
from .contas_titulos import (  # noqa: F401
    _conciliar, _montar, _parcelas, _planos, itens, resumo_projetos, resumo_receber, titulos_conciliados)
# ajustes de valor (editar parcela, ajustar título) com a trava do valor da tela: ficam em contas_ajustes.py
from .contas_ajustes import _ajustar_titulo, _conferir_atual, _titulo, ajustar_titulo, editar_parcela  # noqa: F401
# aba "Forma de pagamento" do cadastro: fica em contas_forma_pagamento.py
from .contas_forma_pagamento import _fp_projeto, forma_pagamento, salvar_forma_pagamento  # noqa: F401


def salvar_plano(con, origem, ref, d: dict):
    """Justificativa/forma/banco/data prevista do item e, se vier `parcelas_lista`, a programação das parcelas
    (as já baixadas são mantidas)."""
    if origem not in ORIGENS or ref in (None, ""):
        raise ValueError("Item inválido.")
    try:
        parcelas = int(d["parcelas"]) if d.get("parcelas") not in (None, "") else None
    except (TypeError, ValueError):
        raise ValueError("Nº de parcelas inválido.")
    if parcelas is not None and parcelas < 1:
        raise ValueError("Nº de parcelas deve ser 1 ou mais.")
    data_prev = _data_ok(d.get("data_prevista"), "Data prevista")
    lista = d.get("parcelas_lista")
    novas = []
    if lista is not None:
        for i, x in enumerate(lista, 1):
            v = num(x.get("valor"))
            if v <= 0:
                raise ValueError(f"Parcela {i}: informe o valor.")
            novas.append((_data_ok(x.get("data_prevista"), f"Data da parcela {i}"), v,
                          (x.get("forma") or "").strip() or None, (x.get("banco") or "").strip() or None,
                          x.get("tipo") if x.get("tipo") in ("entrada", "parcela") else None,
                          1 if x.get("antecipado") else None, int(x["vezes"]) if str(x.get("vezes") or "").isdigit() else None))
    vals = (data_prev, (d.get("forma") or "").strip() or None, parcelas,
            (d.get("banco") or "").strip() or None, (d.get("justificativa") or "").strip() or None)
    with db.WRITE_LOCK:
        if not any(v is not None for v in vals) and not d.get("conta_id"):
            con.execute("DELETE FROM contas_plano WHERE origem=? AND ref=?", (origem, str(ref)))
        else:
            con.execute("INSERT INTO contas_plano (origem, ref, data_prevista, forma, parcelas, banco, justificativa) "
                        "VALUES (?,?,?,?,?,?,?) ON CONFLICT(origem, ref) DO UPDATE SET data_prevista=excluded.data_prevista, "
                        "forma=excluded.forma, parcelas=excluded.parcelas, banco=excluded.banco, "
                        "justificativa=excluded.justificativa", (origem, str(ref)) + vals)
        if "conta_id" in d:
            cid = d.get("conta_id")
            cid = int(cid) if cid not in (None, "") else None
            ex = con.execute("SELECT 1 FROM contas_plano WHERE origem=? AND ref=?", (origem, str(ref))).fetchone()
            if ex:
                con.execute("UPDATE contas_plano SET conta_id=? WHERE origem=? AND ref=?", (cid, origem, str(ref)))
            elif cid is not None:
                con.execute("INSERT INTO contas_plano (origem, ref, conta_id) VALUES (?,?,?)", (origem, str(ref), cid))
        if lista is not None:
            con.execute("DELETE FROM contas_parcelas WHERE origem=? AND ref=? AND baixa_data IS NULL", (origem, str(ref)))
            mx = con.execute("SELECT COALESCE(MAX(n),0) FROM contas_parcelas WHERE origem=? AND ref=?", (origem, str(ref))).fetchone()[0]
            for i, (dp, v, f, b, tp, ant, vz) in enumerate(novas, 1):
                con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, forma, banco, tipo, antecipado, vezes) "
                            "VALUES (?,?,?,?,?,?,?,?,?,?)", (origem, str(ref), mx + i, dp, v, f, b, tp, ant, vz))
        con.commit()


def baixar(con, origem, ref, n, data, valor=None):
    """Dá baixa (recebimento/pagamento) num item. `data` vazia desfaz a baixa. Fica na trilha de alterações (A1)."""
    from . import trilha
    n_real = _baixar(con, origem, ref, n, data, valor)
    with db.WRITE_LOCK:
        trilha.registrar(con, "baixa" if data else "desfazer baixa", origem, ref, None,
                         {"n": n_real or None, "data": data or None, "valor": valor if valor not in (None, "") else None})
        con.commit()
    return n_real


def travar_valor_pago(con, origem, ref, novos: dict):
    """Conta já paga/recebida ou conciliada: o valor não muda por edição (auditoria 19/11/2026, A1). Para corrigir,
    desfaça a baixa (ou desvincule na Conciliação) e edite; tudo fica na trilha. A conciliação ajusta juros/multa por
    conta própria (banco_conciliacao), sem passar por aqui."""
    tab = {"custo": "custos", "lancamento": "lancamentos"}.get(origem)
    if not tab or "valor" not in novos:
        return
    r = con.execute(f"SELECT * FROM {tab} WHERE id=?", (int(ref),)).fetchone()
    if not r or abs(num(novos.get("valor")) - num(r["valor"])) < 0.005:
        return
    conciliado = con.execute("SELECT 1 FROM conc_link WHERE origem=? AND ref=?", (origem, str(ref))).fetchone()
    pago = (r["status"] or "").upper() == "OK" or bool(r["data_pagamento"]) if tab == "custos" else bool(r["baixa_data"])
    if conciliado:
        raise ValueError("Este lançamento está conciliado com o extrato: o valor não pode ser alterado. "
                         "Desvincule na Conciliação antes de corrigir.")
    if pago:
        raise ValueError("Esta conta já foi paga/recebida: o valor não pode ser alterado. Desfaça a baixa antes de corrigir.")


def _baixar(con, origem, ref, n, data, valor=None):
    if origem not in ORIGENS:
        raise ValueError("Item inválido.")
    d = _data_ok(data, "Data da baixa")
    if origem == "lancamento":
        if not con.execute("SELECT id FROM lancamentos WHERE id=?", (ref,)).fetchone():
            raise ValueError("Lançamento não encontrado.")
        with db.WRITE_LOCK:
            con.execute("UPDATE lancamentos SET baixa_data=? WHERE id=?", (d, ref))
            con.commit()
        return 0
    if origem == "custo":
        if not con.execute("SELECT id FROM custos WHERE id=?", (ref,)).fetchone():
            raise ValueError("Conta a pagar não encontrada.")
        with db.WRITE_LOCK:
            # status OK = pago; baixa marca OK + data; desfazer volta para AGENDADO
            con.execute("UPDATE custos SET data_pagamento=?, status=? WHERE id=?", (d, "OK" if d else "AGENDADO", ref))
            con.commit()
        return 0
    if origem == "continua":
        r = con.execute("SELECT id FROM continua WHERE id=?", (ref,)).fetchone()
        if not r:
            raise ValueError("Parcela não encontrada.")
        with db.WRITE_LOCK:
            con.execute("UPDATE continua SET status=?, data_recebimento=? WHERE id=?", ("PAGO" if d else "", d, ref))
            con.commit()
        return 0
    n = int(n or 0)
    with db.WRITE_LOCK:
        row = con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", (origem, str(ref), n)).fetchone() if n else None
        if row:
            if d:
                extra = num(row["juros"]) + num(row["multa"])
                recebido = num(valor)
                v = row["valor"] if recebido <= 0 else max(round(recebido - extra, 2), 0.01)   # valor do título já inclui juros/multa
                con.execute("UPDATE contas_parcelas SET baixa_data=?, baixa_valor=? WHERE origem=? AND ref=? AND n=?", (d, v, origem, str(ref), n))
            else:
                con.execute("UPDATE contas_parcelas SET baixa_data=NULL, baixa_valor=NULL WHERE origem=? AND ref=? AND n=?", (origem, str(ref), n))
        elif d:
            v = num(valor)
            if v <= 0:
                raise ValueError("Informe o valor recebido.")
            mx = con.execute("SELECT COALESCE(MAX(n),0) FROM contas_parcelas WHERE origem=? AND ref=?", (origem, str(ref))).fetchone()[0]
            con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, baixa_data, baixa_valor) VALUES (?,?,?,?,?,?,?)",
                        (origem, str(ref), mx + 1, d, v, d, v))
            n = mx + 1
        con.commit()
    return n


def criar_conta(con, d: dict):
    """Cria contas a pagar (a partir de Custos, por empresa) ou contas a receber avulsas (lançamentos).
    A conta a pagar é uma linha de Custos: o mesmo cadastro alimenta a DRE (competência), o contas a pagar,
    o fluxo de caixa e a conciliação."""
    tipo = d.get("tipo")
    if tipo not in ("Pagar", "Receber"):
        raise ValueError("Tipo inválido.")
    primeira = parse_date(d.get("vencimento"))
    valor = num(d.get("valor"))
    nome = (d.get("fornecedor_cliente") or "").strip()
    if primeira is None or valor <= 0 or not nome:
        raise ValueError("Informe fornecedor/cliente, valor e vencimento.")
    n = int(d.get("parcelas") or 1)
    if not 1 <= n <= 120:
        raise ValueError("Nº de parcelas deve ficar entre 1 e 120.")
    p = db.get_params(con)
    empresa = norm_empresa(d.get("empresa"), norm_empresa(p.get("empresa_conta_azul")))
    total = d.get("valor_e_total")
    cada = round(valor / n, 2) if total else valor
    ids = []
    for i in range(n):
        v = cada if not total or i < n - 1 else round(valor - cada * (n - 1), 2)
        venc = _add_meses(primeira, i)
        obs = (d.get("observacao") or "").strip()
        pago = bool(d.get("pago")) and i == 0
        data_pg = _data_ok(d.get("data_pagamento"), "Data do pagamento") or venc.isoformat() if pago else None
        cid = int(d["conta_id"]) if d.get("conta_id") not in (None, "") else None
        if tipo == "Receber":
            if n > 1:
                obs = (obs + " " if obs else "") + f"({i + 1}/{n})"
            lid = conciliacao.cadastrar_lancamento(con, {
                "tipo": tipo, "vencimento": venc.isoformat(), "valor": v, "fornecedor_cliente": nome,
                "categoria": d.get("categoria"), "centro_custos": d.get("centro_custos"),
                "observacao": obs or None, "empresa": empresa})
            with db.WRITE_LOCK:
                con.execute("UPDATE lancamentos SET conta_id=?, baixa_data=? WHERE id=?", (cid, data_pg, lid))
                con.commit()
            ids.append(lid)
            continue
        codigo = d.get("codigo")
        codigo = int(codigo) if codigo not in (None, "") else CATEGORIA_CODIGO.get(d.get("categoria") or "")
        sp = d.get("so_pagamento")
        ids.append(tables.insert(con, "custos", {
            "ano": venc.year, "mes": venc.month, "codigo": codigo,
            "descricao": (d.get("descricao") or "").strip() or nome, "empresa": empresa, "valor": v,
            "status": "OK" if pago else (d.get("status") or "AGENDADO").upper(), "observacao": obs or None, "fornecedor": nome,
            "categoria": d.get("categoria"), "forma": d.get("forma"), "vencimento": venc.isoformat(),
            "centro_custos": (d.get("centro_custos") or "").strip() or None, "conta_id": cid, "data_pagamento": data_pg,
            "parcela": f"{i + 1}/{n}" if n > 1 else None,
            "so_pagamento": None if sp in (None, "") else int(sp)}))
    return ids


def gerar_contrato_continuo(con, d: dict):
    """Um cadastro gera todas as parcelas mensais da manutenção contínua (uma linha por parcela)."""
    cliente = (d.get("cliente") or "").strip()
    primeira = parse_date(d.get("primeiro_vencimento"))
    valor = num(d.get("valor"))
    n = int(d.get("parcelas") or 12)
    if not cliente or primeira is None or valor <= 0:
        raise ValueError("Informe cliente, valor da parcela e primeiro vencimento.")
    if not 1 <= n <= 120:
        raise ValueError("Nº de parcelas deve ficar entre 1 e 120.")
    ids = []
    for i in range(n):
        ids.append(tables.insert(con, "continua", {
            "id_contrato": (d.get("id_contrato") or "").strip() or None, "cliente": cliente,
            "mod_pagto": (d.get("mod_pagto") or "").strip() or f"{n} parcelas",
            "venda_valor": valor, "vencimento": _add_meses(primeira, i).isoformat(),
            "empresa": d.get("empresa") or None, "equipe": d.get("equipe") or None,
            "observacao": f"Parcela {i + 1}/{n}"}))
    return ids


def aplicar_conciliacao(con, hoje=None):
    """Grava a baixa dos recebimentos de clientes que bateram sem ambiguidade com o extrato
    (parcela do projeto, boleto da contínua, ISS/IMS). Pagamentos de Custos não gravam nada: o status vem do cruzamento."""
    hoje = hoje or dt.date.today()
    tits = titulos_conciliados(con, hoje=hoje)
    feitos, ambiguos = 0, 0
    for t in tits:
        if t["tipo"] != "receber" or t["origem"] not in ORIGENS_PROJETO or not t["conciliado"] or t["baixado_manual"]:
            continue
        if t["ambiguo"] or not t.get("data_baixa"):
            ambiguos += 1
            continue
        baixar(con, t["origem"], t["ref"], t["n"], t["data_baixa"], t["valor"])
        feitos += 1
    return {"baixados": feitos, "ambiguos": ambiguos}


def editar_conta(con, origem, ref, d: dict):
    """Edita um lançamento a pagar (linha de Custos) ou um lançamento avulso. Saldos de projetos usam salvar_plano."""
    tab = {"custo": "custos", "lancamento": "lancamentos"}.get(origem)
    if not tab:
        raise ValueError("Este item vem de um cadastro de projeto: edite lá ou use a programação de parcelas.")
    campos = {}
    if tab == "custos":
        mapa = {"descricao": "descricao", "fornecedor": "fornecedor", "categoria": "categoria", "forma": "forma",
                "centro_custos": "centro_custos", "empresa": "empresa", "observacao": "observacao", "codigo": "codigo",
                "conta_id": "conta_id", "valor": "valor", "vencimento": "vencimento", "so_pagamento": "so_pagamento"}
    else:
        mapa = {"fornecedor_cliente": "fornecedor_cliente", "categoria": "categoria", "centro_custos": "centro_custos",
                "empresa": "empresa", "observacao": "observacao", "conta_id": "conta_id", "valor": "valor", "vencimento": "vencimento"}
    for dest, src in mapa.items():
        if src in d:
            campos[dest] = d[src]
    if tab == "custos" and "fornecedor_cliente" in d and "fornecedor" not in campos:
        campos["fornecedor"] = d["fornecedor_cliente"]
    if "vencimento" in campos and tab == "custos":
        v = parse_date(campos["vencimento"])
        if v:
            campos["ano"], campos["mes"] = v.year, v.month      # a competência acompanha o vencimento
    travar_valor_pago(con, origem, ref, campos)
    tables.update(con, tab, int(ref), campos)


def excluir_conta(con, origem, ref):
    tab = {"custo": "custos", "lancamento": "lancamentos"}.get(origem)
    if not tab:
        raise ValueError("Só lançamentos a pagar (Custos) e avulsos podem ser excluídos aqui.")
    if con.execute("SELECT 1 FROM conc_link WHERE origem=? AND ref=?", (origem, str(ref))).fetchone():
        raise ValueError("Este lançamento está conciliado com o extrato. Desvincule na Conciliação antes de excluir.")
    tables.delete(con, tab, int(ref))


def baixar_lote(con, itens_lista, data):
    feitos = 0
    for it in itens_lista:
        baixar(con, it["origem"], it["ref"], it.get("n"), data, it.get("valor"))
        feitos += 1
    return feitos


