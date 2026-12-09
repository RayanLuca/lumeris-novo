"""Contas a pagar e a receber – montagem dos títulos (só leitura): junta os saldos dos projetos, a contínua, ISS/IMS,
os lançamentos avulsos e os Custos com a programação e as parcelas gravadas; cruza com os extratos; e entrega a lista
das telas (itens) e os resumos (a receber por atraso, recebido e desconto por projeto).
Separado do contas.py em 16/11/2026 sem mudar comportamento; o contas.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt

from . import conciliacao, db, dre as dre_mod, projetos
from .util import EMPRESAS, norm_empresa, num, parse_date
from .contas_base import BANCOS, CODIGOS_RECEITA, FORMAS, ORIGENS_PROJETO, _norm, _rotulos, custo_vencimento


def _planos(con):
    return {(r["origem"], str(r["ref"])): dict(r) for r in con.execute("SELECT * FROM contas_plano")}


def _parcelas(con):
    out = {}
    for r in con.execute("SELECT * FROM contas_parcelas ORDER BY n"):
        out.setdefault((r["origem"], str(r["ref"])), []).append(dict(r))
    return out


def _montar(con, hoje):
    """Lista única de títulos (a receber dos cadastros, a pagar de Custos e lançamentos avulsos), todos por empresa."""
    p, data = dre_mod.load_all(con)
    planos, parcs = _planos(con), _parcelas(con)
    cmap = {r["id"]: r["nome"] for r in con.execute("SELECT id, nome FROM contas_fin")}
    links = {}
    for r in con.execute("SELECT mov_id, origem, ref, n FROM conc_link WHERE origem<>'transferencia'"):
        links[(r["origem"], str(r["ref"]), int(r["n"] or 0))] = r["mov_id"]
    out = []
    from . import centros as centros_mod
    ccmap = {(tab, str(r["id"])): centros_mod.nome_de(tab, r) for tab in centros_mod.FONTES for r in data.get(tab, [])}
    # empresa gravada na linha de origem (sem ela, a empresa do título vem do padrão dos Parâmetros) — filtro "Sem empresa"
    emp_bruta = {(tab if tab != "custos" else "custo", str(r["id"])): r.get("empresa")
                 for tab in ("instalacao", "manutencao", "continua", "seguros", "custos") for r in data.get(tab, [])}
    emp_bruta.update({("lancamento", str(r["id"])): r["empresa"] for r in con.execute("SELECT id, empresa FROM lancamentos")})

    def add(origem, ref, n, tipo, descr, cliente, valor, venc, empresa, contrato=None, forma_ctr=None,
            categoria=None, baixado=False, parc=None, baixa=None, total_parc=None, manual=None, cod=None,
            centro=None, observacao=None, empresa_definida=True, conta_id=None, sem_valor=False):
        pl = planos.get((origem, str(ref)), {})
        centro = centro or ccmap.get((origem, str(ref)))
        data_prev = parse_date(parc["data_prevista"]) if parc else parse_date(pl.get("data_prevista"))
        efetiva = data_prev or venc
        forma = (parc or {}).get("forma") or pl.get("forma")
        if forma and parc and parc.get("antecipado") and int(parc.get("vezes") or 0) > 1:
            forma = f'{forma} {int(parc["vezes"])}x (antecipado)'
        banco = (parc or {}).get("banco") or pl.get("banco")
        cid = conta_id if conta_id not in (None, "") else ((parc or {}).get("conta_id") or pl.get("conta_id"))
        if cid not in (None, "") and int(cid) in cmap:
            cid = int(cid)
            banco = cmap[cid]
        else:
            cid = None
        lk = links.get((origem, str(ref), int(n or 0)))
        manual = lk
        if baixado:
            status = "Baixado"
        elif sem_valor:
            status = "A preencher"
        elif efetiva is None:
            status = "Sem previsão"
        elif efetiva < hoje:
            status = "Vencido"
        else:
            status = "Em aberto"
        out.append({
            "origem": origem, "ref": ref, "n": n, "tipo": tipo, "descricao": descr, "cliente": cliente,
            "valor": round(valor, 2), "valor_contrato": contrato, "vencimento": venc.isoformat() if venc else None,
            "data_prevista": data_prev.isoformat() if data_prev else None,
            "data_efetiva": efetiva.isoformat() if efetiva else None,
            "forma": forma, "forma_contrato": forma_ctr, "parcelas": total_parc or pl.get("parcelas"),
            "valor_parcela": None, "banco": banco, "justificativa": pl.get("justificativa"), "status": status,
            "empresa": empresa, "categoria": categoria, "baixa_data": baixa,
            "baixavel": origem in ORIGENS_PROJETO or origem == "custo",
            "tem_cronograma": bool(total_parc), "editavel_data": origem != "lancamento",
            "cod": cod, "centro_custos": centro, "observacao_original": observacao,
            "conciliar_manual": manual, "baixado_manual": bool(baixado), "empresa_definida": empresa_definida,
            "sem_empresa": str(emp_bruta.get((origem, str(ref))) or "").strip().upper() not in EMPRESAS,
            "conta_id": cid, "sem_valor": sem_valor, "link_mov": lk,
            "valor_principal": round(valor - num((parc or {}).get("juros")) - num((parc or {}).get("multa")), 2) if parc else round(valor, 2),
            "desconto": num((parc or {}).get("desconto")), "juros": num((parc or {}).get("juros")),
            "multa": num((parc or {}).get("multa")), "tarifa": num((parc or {}).get("tarifa")),
            "valor_caixa": round(valor - num((parc or {}).get("tarifa")), 2),
            "obs_parcela": (parc or {}).get("obs"),
            "historico": bool((parc or {}).get("historico")),
            # campos preenchidos pela conciliação
            "status_conciliacao": None, "n_extrato": None, "conciliado": False, "ambiguo": False,
            "chave": f"{origem}:{ref}:{n}"})

    def saldo_com_parcelas(origem, rid, cliente, saldo_base, venc, emp, contrato, forma_ctr, rotulo):
        lista = parcs.get((origem, str(rid)), [])
        baixadas = [x for x in lista if x["baixa_data"]]
        pend = [x for x in lista if not x["baixa_data"]]
        recebido_b = sum(num(x["baixa_valor"] if x["baixa_valor"] is not None else x["valor"]) for x in baixadas)
        aberto = round(saldo_base - recebido_b, 2)
        tot = len(lista) or None
        extra = lambda x: num(x.get("juros")) + num(x.get("multa"))
        nome = {x["n"]: n for x, n in zip(*_rotulos(lista))}
        for x in baixadas:
            add(origem, rid, x["n"], "receber", f'{rotulo} · {nome[x["n"]]}', cliente,
                num(x["baixa_valor"] if x["baixa_valor"] is not None else x["valor"]) + extra(x), None, emp, contrato, forma_ctr,
                baixado=True, parc=x, baixa=x["baixa_data"], total_parc=tot)
        if aberto <= 0.005:
            return
        soma_pend = 0.0
        for x in pend:
            soma_pend += num(x["valor"])
            add(origem, rid, x["n"], "receber", f'{rotulo} · {nome[x["n"]]}', cliente, num(x["valor"]) + extra(x), None,
                emp, contrato, forma_ctr, parc=x, total_parc=tot)
        resto = round(aberto - soma_pend, 2)
        if resto > 0.005:
            add(origem, rid, 0, "receber", f'{rotulo} · ' + ("saldo ainda não programado" if lista else "saldo do contrato"),
                cliente, resto, venc, emp, contrato, forma_ctr, total_parc=tot)

    for tab, rotulo in (("instalacao", "Instalação"), ("manutencao", "Manutenção")):
        for r in data[tab]:
            venda = num(r.get("venda_valor"))
            saldo = venda - projetos.recebido_base(tab, r)
            if venda <= 0 or (saldo <= 0.005 and (tab, str(r["id"])) not in data["contas_baixas"]):
                continue
            saldo_com_parcelas(tab, r["id"], r.get("cliente"), saldo, None, dre_mod.empresa_do(r, p), venda,
                               r.get("mod_pagto"), f'{r.get("id_projeto") or ""} {rotulo}'.strip())
    for r in data["continua"]:
        v = num(r.get("venda_valor"))
        if v <= 0:
            continue
        pago = str(r.get("status") or "").strip().upper() == "PAGO"
        add("continua", r["id"], 0, "receber", f'{r.get("id_contrato") or ""} · manutenção contínua'
            + (f' ({r["observacao"]})' if str(r.get("observacao") or "").startswith("Parcela") else ""),
            r.get("cliente"), v, parse_date(r.get("vencimento")), dre_mod.empresa_do(r, p, "continua"),
            forma_ctr=r.get("mod_pagto"), baixado=pago, baixa=r.get("data_recebimento") if pago else None)
    for r in data["seguros"]:
        valor = num(r.get("valor"))
        saldo = valor - num(r.get("recebido"))
        if valor <= 0 or (saldo <= 0.005 and ("seguros", str(r["id"])) not in data["contas_baixas"]):
            continue
        saldo_com_parcelas("seguros", r["id"], r.get("cliente"), saldo, None,
                           dre_mod.empresa_do(r, p, "seguros"), valor, r.get("mod_pagto"), f'{r.get("numero") or ""} · {"Monitoramento" if str(r.get("numero") or "").strip().upper().startswith("IMS") else "Seguro"}'.strip())

    # contas a pagar: nascem do bloco Custos (PAUSADO fica de fora)
    for r in data["custos"]:
        v = num(r.get("valor"))
        if str(r.get("status") or "").strip().upper() == "PAUSADO" or r.get("codigo") in CODIGOS_RECEITA:
            continue
        # conta fixa do mês atual/futuro ainda sem valor (mês preparado): aparece "A preencher" para ser lançada
        a_preencher = v <= 0 and (int(r.get("ano") or 0), int(r.get("mes") or 0)) >= (hoje.year, hoje.month)
        if v <= 0 and not a_preencher:
            continue
        nome = (r.get("fornecedor") or "").strip() or (r.get("descricao") or "Custo")
        desc = (r.get("descricao") or "Custo") + (f' ({r["parcela"]})' if r.get("parcela") else "")
        add("custo", r["id"], 0, "pagar", desc, nome, v, custo_vencimento(r), dre_mod.empresa_do(r, p),
            categoria=r.get("categoria"), forma_ctr=r.get("forma"),
            baixado=(not a_preencher) and (bool(r.get("data_pagamento")) or str(r.get("status") or "").strip().upper() == "OK"),
            baixa=r.get("data_pagamento") or (custo_vencimento(r).isoformat() if custo_vencimento(r) else None), cod=f'C{int(r["id"]):04d}',
            observacao=r.get("observacao"), conta_id=r.get("conta_id"), centro=r.get("centro_custos"), sem_valor=a_preencher)
        out[-1]["codigo"] = r.get("codigo")              # linha da DRE (a "categoria" da tela)
        out[-1]["so_pagamento"] = r.get("so_pagamento")

    # lançamentos avulsos (a receber sem cadastro de projeto, ou a pagar antigos vindos da planilha)
    for l in con.execute("SELECT * FROM lancamentos ORDER BY id"):
        l = dict(l)
        valor = num(l.get("valor"))
        if l.get("tipo") not in ("Pagar", "Receber") or valor <= 0:
            continue
        add("lancamento", l["id"], 0, "receber" if l["tipo"] == "Receber" else "pagar",
            l.get("observacao") or l.get("categoria") or "Lançamento", l.get("fornecedor_cliente"), valor,
            parse_date(l.get("vencimento")), norm_empresa(l.get("empresa"), norm_empresa(p.get("empresa_conta_azul"))),
            categoria=l.get("categoria"), cod=f'L{int(l["id"]):04d}', baixado=bool(l.get("baixa_data")), baixa=l.get("baixa_data"),
            centro=l.get("centro_custos"), observacao=l.get("observacao"), empresa_definida=bool(l.get("empresa")),
            conta_id=l.get("conta_id"))
    return out, p, data


def _conciliar(con, titulos, ext, hoje):
    """Só os vínculos gravados valem como conciliação (a sugestão automática é feita na tela de conciliação)."""
    tol = int(db.get_params(con).get("tolerancia_dias") or 0)
    conciliacao.conciliar(titulos, ext, hoje, tol, auto=False)


def titulos_conciliados(con, ext=None, hoje=None):
    """Mesma lista de títulos, já cruzada com os extratos (usada por conciliação, fluxo e relatório)."""
    hoje = hoje or dt.date.today()
    ext = conciliacao.extrato_unificado(con) if ext is None else ext
    tits, _, _ = _montar(con, hoje)
    _conciliar(con, tits, ext, hoje)
    return tits


def itens(con, hoje=None):
    hoje = hoje or dt.date.today()
    tits = titulos_conciliados(con, hoje=hoje)
    for t in tits:
        if t["conciliado"] and not t["baixado_manual"] and (t["tipo"] == "pagar" or t["origem"] == "lancamento"):
            t["status"] = "Baixado"
            t["baixa_data"] = t.get("data_baixa")
    # possível duplicidade: lançamento a receber avulso com mesmo cliente e valor de um saldo de projeto em aberto
    chaves = {(_norm(t["cliente"]), t["valor"]) for t in tits
              if t["tipo"] == "receber" and t["origem"] in ORIGENS_PROJETO and t["status"] != "Baixado"}
    for t in tits:
        t["possivel_duplicado"] = (t["origem"] == "lancamento" and t["tipo"] == "receber" and t["status"] != "Baixado"
                                   and (_norm(t["cliente"]), t["valor"]) in chaves)
    tits.sort(key=lambda x: (x["data_efetiva"] or "9999-12-31", x["cliente"] or ""))
    contas_fin = [dict(r) for r in con.execute("SELECT id, nome, tipo, banco, empresa FROM contas_fin WHERE ativa=1 ORDER BY ordem, id")]
    # boleto Itaú com Pix (7/12/2026): o boleto ativo de cada título e as empresas com cobrança pronta
    bols = {f'{r["origem"]}:{r["ref"]}:{r["n"]}': dict(r) for r in con.execute(
        "SELECT id, origem, ref, n, situacao, nosso_numero, vencimento, valor, pago_em FROM banco_boletos "
        "WHERE situacao IN ('emitido','pago') ORDER BY id")}
    for t in tits:
        t["boleto"] = bols.get(t["chave"])
    prontas = sorted({(r["empresa"] or "").upper() for r in con.execute(
        "SELECT c.empresa FROM banco_cobranca b JOIN contas_fin c ON c.id=b.conta_id WHERE c.ativa=1 AND EXISTS "
        "(SELECT 1 FROM banco_cred k WHERE k.conta_id=b.conta_id AND k.servico IN ('cobranca','pix'))")})
    return {"hoje": hoje.isoformat(), "itens": tits, "formas": FORMAS, "bancos": BANCOS, "contas_fin": contas_fin,
            "boleto_empresas": prontas}


def resumo_receber(itens_lista, visao="TOTAL", hoje=None, dias_inad=30, dias_pdd=90):
    """Total a receber em aberto e a classificação por atraso (inadimplência e PDD saem daqui, com a data efetiva)."""
    hoje = hoje or dt.date.today()
    total = vencido = inad = pdd = sem_data = 0.0
    for i in itens_lista:
        if i["tipo"] != "receber" or i["status"] == "Baixado":
            continue
        if visao != "TOTAL" and i.get("empresa") != visao:
            continue
        v = i["valor"]
        total += v
        d = parse_date(i.get("data_efetiva"))
        if d is None:
            sem_data += v
            continue
        atraso = (hoje - d).days
        if atraso > 0:
            vencido += v
        if atraso > dias_inad:
            inad += v
        if atraso > dias_pdd:
            pdd += v
    return {"total": round(total, 2), "vencido": round(vencido, 2), "inadimplencia": round(inad, 2),
            "pdd": round(pdd, 2), "sem_data": round(sem_data, 2), "dias_inad": dias_inad, "dias_pdd": dias_pdd}


def resumo_projetos(con, tab):
    """{id do projeto: {'recebido': baixas feitas em Contas a receber, 'desconto': descontos concedidos}}."""
    out = {}
    for b in con.execute("SELECT ref, SUM(COALESCE(baixa_valor, valor)) s FROM contas_parcelas WHERE origem=? AND baixa_data IS NOT NULL GROUP BY ref", (tab,)):
        out.setdefault(str(b["ref"]), {"recebido": 0.0, "desconto": 0.0})["recebido"] = round(b["s"] or 0.0, 2)
    for b in con.execute("SELECT ref, SUM(desconto) s FROM contas_ajustes WHERE origem=? GROUP BY ref", (tab,)):
        out.setdefault(str(b["ref"]), {"recebido": 0.0, "desconto": 0.0})["desconto"] = round(b["s"] or 0.0, 2)
    return out
