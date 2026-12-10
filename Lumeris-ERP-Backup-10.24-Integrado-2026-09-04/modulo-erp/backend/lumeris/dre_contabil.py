"""DRE Contábil (26/11/2026): direta sobre o faturamento de notas fiscais do mês, pelo regime de cada empresa.

Receita: notas emitidas (no sistema ou "emitida no site"), pela COMPETÊNCIA da nota. Nota cancelada sai do mês dela
(boa prática: o cancelamento anula o documento; não vira devolução). NF-e de remessa, retorno ou devolução não é receita.

Iluminar — Lucro Real:
  ISS: o da nota; se a nota não traz ISS (importadas antigas), estima pela alíquota da Configuração fiscal (5% Sorocaba).
  ICMS: o da NF-e.
  PIS 1,65% + COFINS 7,6% (não cumulativo) sobre a receita do mês, SEM abater créditos das compras: os créditos dependem
  da apuração do contador; o contador confirmou em 26/11/2026 que os créditos não entram na DRE. Receitas financeiras (linhas 53 a 55):
  PIS 0,65% + COFINS 4% (Decreto 8.426/2015), que o modelo do contador não traz. Até 2026; de 2027 em diante a CBS/IBS das
  notas entram no lugar (LC 214/2025).
  IRPJ e CSLL: apuração TRIMESTRAL, na ordem da planilha "DRE Estimada" do contador: resultado do trimestre (já com a
  depreciação mensal de Parâmetros) + adições (multas lançadas em Custos) − compensação de prejuízo de 30% (limitada ao
  saldo, se informado em Parâmetros) = base; IRPJ 15% + adicional de 10% sobre o que passar de R$ 60.000 no trimestre
  (lei 9.249/95, art. 3º §1º; o modelo do contador não traz o adicional, e na dúvida fica a opção que não paga a menos);
  CSLL 9%. O imposto aparece só no último mês do trimestre (março, junho, setembro, dezembro), como na apuração.
Lumeris — Simples Nacional:
  DAS = receita do mês × alíquota efetiva informada (Configuração fiscal ou Parâmetros › Empresas, editável). Sem ISS,
  PIS/COFINS, IRPJ e CSLL à parte (estão dentro do DAS). A tela compara com o DAS lançado em Custos (código 10).
Custos e despesas: os mesmos da DRE Financeiro do mês (CMV, instalação, comerciais, administrativas, outras e
financeiro), para chegar ao lucro.
"""
from __future__ import annotations

import datetime as dt

from . import db, dre, estoque_base, fiscal
from .util import EMPRESAS, num, parse_date

PIS, COFINS = 0.0165, 0.076
PIS_FIN, COFINS_FIN = 0.0065, 0.04  # receitas financeiras na não cumulatividade (Decreto 8.426/2015, art. 1º)
IRPJ, ADICIONAL, LIMITE_ADICIONAL_TRI, CSLL = 0.15, 0.10, 60000.0, 0.09
LIMITE_COMPENSACAO = 0.30          # prejuízo fiscal de anos anteriores: abate até 30% do lucro (Lei 9.065/95, art. 15)


def _aliq_das(con, p, emp) -> float:
    return num((p.get("_pis") or {}).get(emp))          # Simples: _pis guarda a alíquota efetiva do DAS (db.get_params)


def notas_do_ano(con, ano: int) -> tuple[dict, list]:
    """{empresa: [12 x {receita, iss, iss_estimado, icms, cbs, ibs, notas:[…]}]}, lista de canceladas do ano."""
    cfgs = {}
    out = {e: [{"receita": 0.0, "mercadorias": 0.0, "servicos": 0.0, "iss": 0.0, "iss_estimado": 0.0, "icms": 0.0, "cbs": 0.0, "ibs": 0.0, "notas": []} for _ in range(12)]
           for e in EMPRESAS}
    canceladas = []
    for n in fiscal.notas(con):
        d = parse_date(str(n.get("competencia") or n.get("data_emissao") or "")[:10])
        if not d or d.year != ano or n.get("empresa") not in out:
            continue
        v = n.get("valores") or {}
        total = num(v.get("total"))
        resumo = {"id": n["id"], "tipo": n["tipo"], "numero": n.get("numero"), "data": d.isoformat(), "status": n["status"],
                  "cliente": (n.get("tomador") or {}).get("nome"), "total": round(total, 2)}
        if n["status"] == "cancelada":
            canceladas.append({**resumo, "empresa": n["empresa"]})
            continue
        if n["status"] not in fiscal.EMITIDAS:
            continue
        cfg = cfgs.setdefault(n["empresa"], fiscal.empresa_cfg(con, n["empresa"]))
        if n["tipo"] == "NFE":
            op = fiscal.operacao_da_nota(n, cfg)
            if op.get("chave") == "devolucao_venda":
                total = -total                                   # devolução de venda: reduz a receita do mês
            elif not (op.get("receita") and op["tp"] == 1):
                continue                                         # remessa, retorno, compra: não é receita
        x = out[n["empresa"]][d.month - 1]
        x["receita"] += total
        x["servicos" if n["tipo"] == "NFSE" else "mercadorias"] += total
        sinal = -1 if total < 0 else 1
        if n["tipo"] == "NFSE":
            iss = num(v.get("iss"))
            if not iss and total and not db.eh_simples(cfg.get("regime")):
                iss = total * num(cfg.get("nfse_aliq_iss") or 5) / 100      # nota importada sem ISS: estima (não paga a menos)
                x["iss_estimado"] += iss
            x["iss"] += iss
        else:
            x["icms"] += sinal * num(v.get("icms"))
        x["cbs"] += sinal * num(v.get("cbs"))
        x["ibs"] += sinal * num(v.get("ibs"))
        x["notas"].append({**resumo, "total": round(total, 2), "iss": round(num(v.get("iss")), 2)})
    return out, canceladas


def _custos_gerenciais(L: dict, emp: str, mat: dict | None = None) -> dict:
    """Custos e despesas da DRE Financeiro (por empresa), em séries de 12 meses. `mat` (materiais_contabeis) troca o
    CMV gerencial pelas duas linhas contábeis: CMV das NF-e e materiais aplicados nos serviços."""
    lin = {c: list(L[emp][c]) for c in L[emp]}
    S = dre.series_from_lines(lin, [{"codigo": c, "natureza": ""} for c in lin])
    rec_fin = [lin[53][m] + lin[54][m] + lin[55][m] for m in range(12)]     # rendimentos, juros/descontos obtidos, variação ativa
    # 3/12/2026: na DRE Financeiro o repasse do kit (68) abate o CMV; aqui continua como antes (CMV cheio, repasse em outras)
    rep = lin.get(dre.COD_REPASSE, [0.0] * 12)
    outras = [o + r for o, r in zip(S["outras"], rep)]
    cmv, serv = (mat["cmv"][emp], mat["servicos"][emp]) if mat else (S["cmv_bruto"], [0.0] * 12)
    return {"cmv": cmv, "mat_serv": serv, "inst": S["inst"], "com": S["com"], "adm": S["adm"], "outras": outras,
            "fin": S["fin"], "rec_fin": rec_fin}


# ---------------------------------------------------------------- materiais na DRE Contábil (1º/12/2026)
COD_MATERIAIS = range(14, 20)          # kit, estoque, material externo, cabos, BESS, frete (CMV da DRE Financeiro)
COD_MAT_PROJETO = (14, 15, 16)         # os que vêm do cadastro do projeto (kit, estoque, material externo)
TABS_MAT_PROJETO = ("instalacao", "manutencao")


def _data_nota(n):
    return parse_date(str(n.get("competencia") or n.get("data_emissao") or "")[:10])


def _txt(s) -> str:
    return " ".join(_txt_sem_acento(str(s or "")).split())


def materiais_contabeis(con, p, data, ano, L, rastro) -> dict:
    """Divide o custo de material da DRE Financeiro (linhas 14 a 19) em duas linhas da DRE Contábil (usuário, 1º/12/2026):

    - CMV = custo dos produtos vendidos em NF-e, no mês da NF-e:
        projeto com NF-e de venda ligada a ele: kit + estoque + material externo do projeto, no mês da 1ª NF-e;
        NF-e sem projeto: custo das baixas do estoque feitas pela nota; NF-e sem baixa (emitida no site): quantidade ×
        custo médio do item no estoque (pelo código, código do produto ou descrição); o que não achar fica em aviso.
    - Materiais aplicados nos serviços (custo do serviço prestado) = o resto:
        projeto faturado só com NFS-e: no mês da 1ª NFS-e ligada a ele; sem nota ligada, no mês da entrega técnica;
        cabos, BESS, frete, lançamentos manuais de material e requisições a centros: no mês da DRE Financeiro.
    - Kit do projeto sem NF-e nossa: fora da DRE Contábil (o fornecedor fatura o kit direto ao cliente).
    A soma das duas linhas no ano só muda quando a nota sai em outro ano que a entrega técnica."""
    cmv = {e: [0.0] * 12 for e in EMPRESAS}
    serv = {e: [sum(L[e][c][m] for c in COD_MATERIAIS if c in L[e]) for m in range(12)] for e in EMPRESAS}
    a_conferir, detalhe = [], []

    # notas emitidas: 1ª NF-e de venda e 1ª NFS-e de cada projeto; NF-e de venda sem projeto
    notas_proj, avulsas, cfgs = {}, [], {}
    for n in fiscal.notas(con):
        if n["status"] not in fiscal.EMITIDAS:
            continue
        d = _data_nota(n)
        if d is None:
            continue
        if n["tipo"] == "NFE":
            cfg = cfgs.setdefault(n["empresa"], fiscal.empresa_cfg(con, n["empresa"]))
            op = fiscal.operacao_da_nota(n, cfg)
            if not (op.get("receita") and op["tp"] == 1) or op.get("chave") == "devolucao_venda":
                continue
        projeto = n.get("vinc_tab") in fiscal.PROJETOS_NOTA and n.get("vinc_ref")
        if projeto:
            x = notas_proj.setdefault((n["vinc_tab"], int(n["vinc_ref"])), {})
            k = "nfe" if n["tipo"] == "NFE" else "nfse"
            if k not in x or d < x[k][0]:
                x[k] = (d, n.get("numero"))
        elif n["tipo"] == "NFE" and d.year == ano:
            avulsas.append((n, d))

    # material dos projetos: sai do mês da entrega técnica e vai para o mês da nota (a nota pode ser de outro ano)
    for y in (ano - 1, ano, ano + 1):
        if y == ano:
            r_y = rastro
        else:
            r_y = {}
            dre.collect(p, data, y, rastro=r_y)
        for (emp, code, m), itens in r_y.items():
            if code not in COD_MAT_PROJETO:
                continue
            for it in itens:
                if it.get("tipo") != "projeto" or it.get("tab") not in TABS_MAT_PROJETO or it.get("id") in (None, ""):
                    continue
                v = num(it.get("valor"))
                if y == ano:
                    serv[emp][m] -= v
                nt = notas_proj.get((it["tab"], int(num(it["id"])))) or {}
                if "nfe" in nt:
                    (alvo, numero), dest, regra = nt["nfe"], cmv, "NF-e"
                elif code == 14:
                    # kit sem NF-e nossa: o fornecedor fatura direto ao cliente (usuário, 1º/12/2026). Não é nosso custo
                    # nem nossa receita na contabilidade; fica só na DRE Financeiro (kit cheio na 14, repasse na 68).
                    if y == ano:
                        detalhe.append({"empresa": emp, "mes": m + 1, "linha": "fora", "projeto": it.get("rotulo"), "codigo": code,
                                        "valor": round(v, 2), "regra": "kit faturado pelo fornecedor direto ao cliente (sem NF-e nossa)", "nota": None})
                    continue
                elif "nfse" in nt:
                    (alvo, numero), dest, regra = nt["nfse"], serv, "NFS-e"
                else:
                    alvo, numero, dest, regra = dt.date(y, m + 1, 1), None, serv, "entrega técnica (sem nota ligada ao projeto)"
                if alvo.year == ano:
                    dest[emp][alvo.month - 1] += v
                    detalhe.append({"empresa": emp, "mes": alvo.month, "linha": "cmv" if dest is cmv else "servicos",
                                    "projeto": it.get("rotulo"), "codigo": code, "valor": round(v, 2), "regra": regra, "nota": numero})

    # NF-e sem projeto
    itens_est = None
    for n, d in avulsas:
        emp = n["empresa"] if n["empresa"] in cmv else "ILUMINAR"
        ids = [int(i) for i in ((n.get("servico") or {}).get("saidas_estoque") or []) if str(i).isdigit()]
        custo = 0.0
        if ids:
            q = ",".join("?" * len(ids))
            for s in con.execute(f"SELECT s.data, s.valor, COALESCE(s.codigo_dre, c.codigo_dre) codigo_dre FROM estoque_saidas s LEFT JOIN estoque_centros c ON c.id=s.centro_id "
                                 f"WHERE s.id IN ({q})", ids):
                v = num(s["valor"])
                custo += v
                ds = parse_date(s["data"])
                if s["codigo_dre"] in COD_MATERIAIS and ds and ds.year == ano:
                    serv[emp][ds.month - 1] -= v           # a baixa já estava na DRE Financeiro (centro de vendas)
        else:
            if itens_est is None:
                itens_est = [dict(r) for r in con.execute("SELECT id, codigo, nome FROM estoque_itens")]
            for i in n.get("itens") or []:
                qtd = num(i.get("qtd"))
                if qtd <= 0:
                    continue
                item = None
                if str(i.get("item_id") or "").isdigit():
                    item = int(i["item_id"])
                else:
                    cod, desc = _txt(i.get("codigo")), _txt(i.get("descricao"))
                    for e in itens_est:
                        if (cod and _txt(e["codigo"]) == cod) or (desc and _txt(e["nome"]) == desc):
                            item = e["id"]
                            break
                cu = 0.0
                if item:
                    try:
                        cu = num(estoque_base.custo_no_dia(con, item, d.isoformat()))
                    except ValueError:
                        cu = 0.0
                if cu > 0:
                    custo += qtd * cu
                else:
                    a_conferir.append({"empresa": emp, "nota": n.get("numero"), "data": d.isoformat(),
                                       "produto": i.get("descricao") or i.get("codigo"), "qtd": qtd})
        cmv[emp][d.month - 1] += custo
        detalhe.append({"empresa": emp, "mes": d.month, "linha": "cmv", "projeto": None, "codigo": 15, "valor": round(custo, 2),
                        "regra": "NF-e sem projeto" + ("" if ids else " (custo médio do estoque)"), "nota": n.get("numero")})
    return {"cmv": cmv, "servicos": serv, "a_conferir": a_conferir, "detalhe": detalhe}


def _empresa(con, p, emp, nts, custos, ano) -> dict:
    simples = db.eh_simples(((con.execute("SELECT regime FROM empresas WHERE nome=?", (emp,)).fetchone() or {"regime": ""})["regime"]))
    meses = []
    das_aliq = _aliq_das(con, p, emp) if simples else 0.0
    das_pago = [0.0] * 12
    if simples:
        for r in con.execute("SELECT mes, SUM(valor) v FROM custos WHERE codigo=10 AND ano=? AND COALESCE(empresa,'')=? "
                             "AND UPPER(COALESCE(status,''))='OK' GROUP BY mes", (ano, emp)):
            if r["mes"] and 1 <= int(r["mes"]) <= 12:
                das_pago[int(r["mes"]) - 1] = num(r["v"])
    for m in range(12):
        x = nts[m]
        rb = x["receita"]
        ded = {}
        if simples:
            ded["das"] = rb * das_aliq
        else:
            ded["iss"] = x["iss"]
            ded["icms"] = x["icms"]
            if ano < dre.ANO_CBS:
                ded["pis"] = rb * PIS
                ded["cofins"] = rb * COFINS
            else:
                ded["cbs"] = x["cbs"]
                ded["ibs"] = x["ibs"]
        tot_ded = sum(ded.values())
        rl = rb - tot_ded
        cst = {k: custos[k][m] for k in custos}
        lucro_bruto = rl - cst["cmv"] - cst["mat_serv"] - cst["inst"]
        operacional = lucro_bruto - cst["com"] - cst["adm"] + cst["outras"]
        # Lucro Real até 2026: PIS 0,65% + COFINS 4% sobre as receitas financeiras (o modelo do contador não traz; na dúvida,
        # a opção que não paga a menos). Simples: dentro do DAS.
        pis_cofins_fin = cst["rec_fin"] * (PIS_FIN + COFINS_FIN) if (not simples and ano < dre.ANO_CBS) else 0.0
        lair = operacional + cst["fin"] - pis_cofins_fin
        meses.append({"mes": m + 1, "receita": rb, "mercadorias": x["mercadorias"], "servicos": x["servicos"], "deducoes": ded, "total_deducoes": tot_ded, "receita_liquida": rl,
                      "cmv": cst["cmv"], "materiais_servicos": cst["mat_serv"], "instalacao": cst["inst"], "lucro_bruto": lucro_bruto, "comerciais": cst["com"],
                      "administrativas": cst["adm"], "outras": cst["outras"], "resultado_operacional": operacional,
                      "financeiro": cst["fin"], "pis_cofins_financeiro": pis_cofins_fin, "lair": lair, "irpj": 0.0, "csll": 0.0, "adicional": 0.0,
                      "iss_estimado": x["iss_estimado"], "notas": x["notas"], "das_pago": das_pago[m]})
    trimestres = []
    if not simples:                     # Lucro Real trimestral, no formato da DRE estimada do contador (26/11/2026)
        dep = num(p.get("lr_depreciacao_mensal"))
        adic = _adicoes(con, emp, ano)
        saldo_inf = _saldo_prejuizo(p)   # None = não informado: compensa 30% como no modelo do contador
        desde = _desde_prejuizo(p)       # (ano, trimestre) em que o saldo informado vale; antes dele, 30% como no modelo
        saldo = None
        for mm in meses:
            mm["depreciacao"] = dep
            mm["lair"] -= dep
            mm["adicoes"] = adic[mm["mes"] - 1]
        for t in range(4):
            if saldo_inf is not None and saldo is None and (ano, t + 1) >= desde:
                saldo = saldo_inf        # o saldo informado pelo contador passa a valer neste trimestre
            acum = acum_adic = 0.0
            for k in range(3):           # 26/11/2026 (usuário): o imposto sobre o lucro só aparece no fim do trimestre
                mm = meses[t * 3 + k]
                acum += mm["lair"]
                acum_adic += mm["adicoes"]
                mm["trimestre_lair"] = acum
            dev = imposto_trimestre(acum, acum_adic, saldo)
            fim = meses[t * 3 + 2]
            for kk in ("irpj", "adicional", "csll"):
                fim[kk] = dev[kk]
            if any(meses[t * 3 + k]["receita"] or meses[t * 3 + k]["lair"] for k in range(3)):
                trimestres.append({"trimestre": t + 1, **{k: round(v, 2) if isinstance(v, float) else v for k, v in dev.items()},
                                   "saldo_prejuizo_antes": None if saldo is None else round(saldo, 2)})
            if saldo is not None:        # consome o saldo de prejuízo; prejuízo do trimestre aumenta o saldo
                saldo = saldo - dev["compensacao"] + max(0.0, -(acum + acum_adic))
    for mm in meses:
        mm["irpj_total"] = mm["irpj"] + mm["adicional"]
        mm["lucro_liquido"] = mm["lair"] - mm["irpj_total"] - mm["csll"]
        for k, v in list(mm.items()):
            if isinstance(v, float):
                mm[k] = round(v, 2)
        mm["deducoes"] = {k: round(v, 2) for k, v in mm["deducoes"].items()}
    return {"empresa": emp, "regime": "Simples Nacional" if simples else "Lucro Real", "simples": simples,
            "aliquota_das": round(das_aliq, 6) if simples else None, "meses": meses, "trimestres": trimestres}


def _saldo_prejuizo(p):
    v = str(p.get("lr_prejuizo_saldo") or "").strip()
    return None if v == "" else max(0.0, num(v))


def _desde_prejuizo(p) -> tuple[int, int]:
    """Trimestre a partir do qual vale o saldo de prejuízo informado (Parâmetros, "AAAA-MM"; vazio = desde sempre)."""
    v = str(p.get("lr_prejuizo_desde") or "").strip()
    try:
        a, m = int(v[:4]), int(v[5:7])
        return a, (m - 1) // 3 + 1
    except (ValueError, IndexError):
        return 0, 0


def _adicoes(con, emp, ano) -> list[float]:
    """Adições ao lucro (despesa que não pode ser deduzida). Contador, 26/11/2026: "somente multas de infração e de
    trânsito não são dedutíveis". Entra a multa lançada em Custos (descrição ou categoria) que não seja de mora, de
    atraso ou contratual (essas são dedutíveis). Multa sem dizer o tipo entra como adição (na dúvida, não paga a menos)."""
    out = [0.0] * 12
    for r in con.execute("SELECT mes, valor, descricao, categoria FROM custos WHERE ano=? AND COALESCE(empresa,'')=? "
                         "AND UPPER(COALESCE(status,''))='OK'", (ano, emp)):
        if r["mes"] and 1 <= int(r["mes"]) <= 12 and multa_indedutivel(r["descricao"], r["categoria"]):
            out[int(r["mes"]) - 1] += num(r["valor"])
    return out


DEDUTIVEL = ("mora", "atraso", "contratu", "rescis", "juros")


def multa_indedutivel(descricao, categoria=None) -> bool:
    texto = _txt_sem_acento(f"{descricao or ''} {categoria or ''}")
    return "multa" in texto and not any(p in texto for p in DEDUTIVEL)


def _txt_sem_acento(s: str) -> str:
    import unicodedata
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


def imposto_trimestre(resultado: float, adicoes: float, saldo_prejuizo: float | None) -> dict:
    """IRPJ e CSLL do trimestre (Lucro Real), na ordem da DRE estimada do contador:
    base antes = resultado + adições; compensação de prejuízo = 30% da base (limitada ao saldo, se informado);
    base = base antes − compensação; IRPJ 15% + adicional 10% sobre o que passar de R$ 60.000; CSLL 9%.
    Trimestre com prejuízo: imposto zero (o prejuízo vira saldo a compensar)."""
    antes = resultado + adicoes
    comp = 0.0
    if antes > 0:
        comp = antes * LIMITE_COMPENSACAO
        if saldo_prejuizo is not None:
            comp = min(comp, saldo_prejuizo)
    base = max(0.0, antes - comp)
    return {"resultado": resultado, "adicoes": adicoes, "base_antes": antes, "compensacao": comp, "base": base,
            "irpj": base * IRPJ, "adicional": max(0.0, base - LIMITE_ADICIONAL_TRI) * ADICIONAL, "csll": base * CSLL}


def calcular(con, ano: int, visao: str = "TOTAL") -> dict:
    p, data = dre.load_all(con)
    rastro = {}
    L, _ = dre.collect(p, data, ano, rastro=rastro)
    mat = materiais_contabeis(con, p, data, ano, L, rastro)
    nts, canceladas = notas_do_ano(con, ano)
    emps = EMPRESAS if visao == "TOTAL" else (visao,)
    res = [_empresa(con, p, e, nts[e], _custos_gerenciais(L, e, mat), ano) for e in emps]
    for e in res:
        e["materiais"] = {"a_conferir": [x for x in mat["a_conferir"] if x["empresa"] == e["empresa"]],
                          "detalhe": [x for x in mat["detalhe"] if x["empresa"] == e["empresa"]]}
    return {"ano": ano, "visao": visao, "empresas": res, "canceladas": [c for c in canceladas if c["empresa"] in emps],
            "regras": {"pis": PIS, "cofins": COFINS, "irpj": IRPJ, "adicional": ADICIONAL, "limite_adicional_trimestre": LIMITE_ADICIONAL_TRI,
                       "csll": CSLL, "ano_cbs": dre.ANO_CBS}}


# ---------------------------------------------------------------- simulador do trimestre (Iluminar, Lucro Real)
TIPOS_GASTO = {
    "despesa": "Despesa ou serviço do trimestre (reduz o lucro)",
    "bem_pequeno": "Bem de até R$ 1.200 por unidade, ou vida útil de até 1 ano (vira despesa na hora)",
    "bem": "Bem do imobilizado acima de R$ 1.200 (reduz só pela depreciação)",
    "estoque": "Compra de estoque (não reduz o lucro até ser vendido)",
}


def _efeito_gasto(tipo: str, valor: float, meses_restantes: int, vida_anos: float) -> float:
    """Quanto o gasto planejado reduz o resultado deste trimestre."""
    if valor <= 0:
        return 0.0
    if tipo in ("despesa", "bem_pequeno"):
        return valor
    if tipo == "bem":                      # depreciação linear pela vida útil, só nos meses que faltam do trimestre
        return valor / (max(vida_anos, 1.0) * 12) * max(meses_restantes, 1)
    return 0.0                             # estoque: vira custo (CMV) só quando o material for vendido


def simular_trimestre(con, ano: int | None = None, hoje=None, faturar: float = 0.0, gasto: float = 0.0,
                      tipo_gasto: str = "despesa", vida_anos: float = 5.0, emp: str = "ILUMINAR") -> dict:
    """Quanto ainda dá para faturar no trimestre e quanto imposto cada faixa gera (Lucro Real, apuração trimestral).

    resultado previsto = resultado do trimestre até agora
                         − custos fixos que ainda faltam lançar (média do histórico nos meses do trimestre sem eles)
                         − depreciação dos meses que faltam
                         − efeito do gasto planejado
    cada R$ 1 de nota a mais soma ao resultado a margem de contribuição do histórico (já sem impostos sobre a venda e
    custos variáveis). O imposto segue imposto_trimestre (compensação de 30%, adicional acima de R$ 60 mil, CSLL 9%)."""
    import datetime as _dt
    from . import planejamento
    hoje = hoje or _dt.date.today()
    ano = int(ano or hoje.year)
    tri = (hoje.month - 1) // 3 if ano == hoje.year else 3
    meses_tri = [tri * 3 + k for k in range(3)]                          # índices 0-11
    atual = hoje.month - 1 if ano == hoje.year else 11
    p = db.get_params(con)
    calc = calcular(con, ano, emp)["empresas"][0]
    if calc["simples"]:
        raise ValueError("O simulador é para empresa do Lucro Real.")
    hist = planejamento.historico_dre(con, hoje, emp)
    margem = hist["margem"] or 0.0
    fixos_medio = hist["fixos_medio"]
    serie_fixos = dre.compute(con, emp, ano)["series"]["fixos"]
    dep = num(p.get("lr_depreciacao_mensal"))

    resultado_ate_agora = sum(calc["meses"][m]["lair"] for m in meses_tri)   # inclui a depreciação já descontada mês a mês
    adicoes = sum(calc["meses"][m]["adicoes"] for m in meses_tri)
    falta_fixos = sum(max(0.0, fixos_medio - serie_fixos[m]) for m in meses_tri if m >= atual)
    restantes = sum(1 for m in meses_tri if m > atual)
    efeito = _efeito_gasto(tipo_gasto, num(gasto), restantes + 1, num(vida_anos) or 5.0)
    base_prevista = resultado_ate_agora - falta_fixos - efeito
    saldo = _saldo_prejuizo(p) if (ano, tri + 1) >= _desde_prejuizo(p) else None

    def cenario(f):
        r = imposto_trimestre(base_prevista + margem * f, adicoes, saldo)
        imp = r["irpj"] + r["adicional"] + r["csll"]
        return {"faturar": round(f, 2), "resultado": round(r["resultado"], 2), "base": round(r["base"], 2),
                "irpj": round(r["irpj"] + r["adicional"], 2), "csll": round(r["csll"], 2), "imposto": round(imp, 2),
                "lucro_depois": round(r["resultado"] - imp, 2)}

    def faturamento_ate(alvo_base):
        """Menor faturamento extra que leva a base do trimestre a `alvo_base` (busca por bissecção)."""
        if margem <= 0:
            return None
        if imposto_trimestre(base_prevista, adicoes, saldo)["base"] >= alvo_base and alvo_base > 0:
            return 0.0
        lo, hi = 0.0, 1.0
        while imposto_trimestre(base_prevista + margem * hi, adicoes, saldo)["base"] <= alvo_base and hi < 1e9:
            hi *= 2
        for _ in range(80):
            mid = (lo + hi) / 2
            if imposto_trimestre(base_prevista + margem * mid, adicoes, saldo)["base"] <= alvo_base:
                lo = mid
            else:
                hi = mid
        return round(lo, 2)

    passo = 10000.0
    agora = cenario(num(faturar))
    mais = cenario(num(faturar) + passo)
    return {
        "empresa": emp, "ano": ano, "trimestre": tri + 1, "hoje": hoje.isoformat(),
        "meses": [m + 1 for m in meses_tri], "meses_restantes": restantes,
        "resultado_ate_agora": round(resultado_ate_agora, 2), "adicoes": round(adicoes, 2),
        "custos_fixos_a_lancar": round(falta_fixos, 2), "fixos_medio": fixos_medio, "depreciacao_mensal": dep,
        "gasto": {"valor": round(num(gasto), 2), "tipo": tipo_gasto, "tipo_nome": TIPOS_GASTO.get(tipo_gasto, tipo_gasto),
                  "efeito": round(efeito, 2), "vida_anos": num(vida_anos) or 5.0},
        "resultado_previsto": round(base_prevista, 2), "margem": round(margem, 4),
        "saldo_prejuizo": saldo,
        "faturar_sem_imposto": faturamento_ate(0.0),
        "faturar_sem_adicional": faturamento_ate(LIMITE_ADICIONAL_TRI),
        "cenario": agora, "a_cada_10_mil": round(mais["imposto"] - agora["imposto"], 2),
        "cenarios": [cenario(f) for f in (0, 50000, 100000, 200000, 300000, 500000)],
        "tipos_gasto": TIPOS_GASTO,
    }
