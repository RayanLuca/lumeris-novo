"""Análise Controller (30/11/2026): pacote de evidências que vai para o agente controller-lumeris.

Princípio: o ERP calcula, o agente interpreta. Todo número do relatório tem de existir aqui (controller_claude confere
a resposta contra este pacote). Só leitura: nada aqui grava no banco. Reaproveita os motores que já existem (dre,
kpis, planejamento, dre_contabil, dre_projeto, banco_relatorios) para os números baterem com as outras abas.

Fundamentos do método (detalhes na skill controller-lumeris/references): NBC TA 520 (expectativa + limiar),
Modelo Fleuriet (NCG), ciclo financeiro (Deloof 2003), combinação de métodos simples com intervalo pelo erro
histórico (M4, Makridakis et al. 2020), CPC 47 (receita na entrega técnica) e CPC 03 (caixa pelo método direto).

Dados pessoais: nome de cliente nunca sai daqui (vira "Cliente A, B…"); pagamentos de folha viram "Pessoa (folha)".
"""
from __future__ import annotations

import datetime as dt
import re
import statistics

from . import db
from .util import num, parse_date

VERSAO = 3                          # 1º/12/2026: caixa sem aplicação/resgate, equilíbrio único, ponte de receita, margens ÷ RL
                                    # 3/12/2026: NCG ajustada pelos adiantamentos de clientes; bloco comercial (CAC)
NOMES_MES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]
SERIES = {
    "rb": "Receita bruta", "ded": "Deduções (impostos sobre a venda)", "rl": "Receita líquida", "cmv": "CMV (kit e materiais)",
    "inst": "Custos de instalação e serviços", "lb": "Lucro bruto", "com": "Despesas comerciais",
    "adm": "Despesas administrativas",
    "outras": "Outras receitas e despesas operacionais (líquido; positivo soma ao EBITDA)", "ebitda": "EBITDA",
    "fin": "Resultado financeiro",
    "lair": "Lucro antes do IR/CSLL", "ir": "IRPJ/CSLL", "ll": "Lucro líquido", "fixos": "Custos e despesas fixos",
    "variaveis": "Custos e despesas variáveis",
}
LIMIAR_PCT_ESPERADO = 0.15          # NBC TA 520: diferença aceitável — 15% do esperado,
LIMIAR_PCT_RECEITA = 0.01           # ou 1% da receita bruta média da base,
LIMIAR_MINIMO = 1000.0              # ou R$ 1.000 (o maior dos três)
MESES_BASE = 3
MIN_MESES_ESTATISTICA = 6
DUPLICADOS_KPI = {"ponto_equilibrio", "margem_seguranca", "margem_contribuicao", "dso", "cobertura_estoque", "pdd_receita", "giro_estoque",
                  "cac"}                # 3/12/2026: CAC só do bloco `comercial` (regra do Relatórios › Comercial)
MARGEM_SUSPEITA = 75               # margem do projeto na DRE a partir da qual falta custo quase com certeza
_FOLHA = re.compile(r"folha|sal[aá]rio|pr[oó]-?\s?labore|cooperad|f[eé]rias|rescis|13[ºo°]?|adiantamento|vale|benef|"
                    r"inss|fgts|flash|comiss", re.I)


def r2(v):
    try:
        return None if v is None else round(float(v), 2)
    except (TypeError, ValueError):
        return None


def pct(a, b):
    """a ÷ b em porcentagem (12,34 = 12,34%)."""
    try:
        return round(float(a) / float(b) * 100, 2) if b else None
    except (TypeError, ValueError):
        return None


def chave_mes(ano, mes) -> str:
    return f"{ano}-{mes:02d}"


def _fim_mes(ano, mes) -> dt.date:
    import calendar
    return dt.date(ano, mes, calendar.monthrange(ano, mes)[1])


class Mascara:
    """Cliente → "Cliente A", "Cliente B"… (sempre o mesmo rótulo para o mesmo nome dentro do pacote)."""

    def __init__(self):
        self._m: dict[str, str] = {}

    def __call__(self, nome) -> str:
        k = re.sub(r"\s+", " ", str(nome or "").strip().lower())
        if not k:
            return "Cliente não informado"
        if k not in self._m:
            n = len(self._m)
            rot = ""
            while True:
                rot = chr(65 + n % 26) + rot
                n = n // 26 - 1
                if n < 0:
                    break
            self._m[k] = "Cliente " + rot
        return self._m[k]


def _favorecido(nome, categoria) -> str:
    if _FOLHA.search(str(categoria or "")) or _FOLHA.search(str(nome or "")):
        return "Pessoa (folha)"
    if re.search(r"pix (enviado|recebido)|cp\s*:", str(nome or ""), re.I):     # descrição crua do banco pode ter nome de pessoa
        return "Pix (descrição do banco)"
    return str(nome or "não informado").strip()[:60]


# --------------------------------------------------------------------------------------------- DRE e cobertura
def _dre_ano(con, visao, ano):
    from . import dre
    try:
        return dre.compute(con, visao, ano)
    except Exception:                     # ano sem nada lançado
        return None


def _fluxo_ano(con, visao, ano):
    from . import banco_relatorios
    try:
        f = banco_relatorios.fluxo(con, {"modo": "mensal", "ano": ano, "previstos": "1",
                                         "empresa": "" if visao == "TOTAL" else visao})
        return {l["periodo"]: l for l in f.get("linhas") or []}
    except Exception:
        return {}


def _janela(ano, mes):
    """Meses de jan do ano anterior até o mês de referência."""
    out = []
    a, m = ano - 1, 1
    while (a, m) <= (ano, mes):
        out.append((a, m))
        a, m = (a + 1, 1) if m == 12 else (a, m + 1)
    return out


def _series(con, visao, ano, mes):
    dres = {a: _dre_ano(con, visao, a) for a in (ano - 1, ano)}
    flux = {a: _fluxo_ano(con, visao, a) for a in (ano - 1, ano)}
    meses = _janela(ano, mes)
    S = {k: {} for k in SERIES}
    contas = {}
    for a, m in meses:
        d = dres.get(a)
        km = chave_mes(a, m)
        for k in SERIES:
            S[k][km] = r2(((d or {}).get("series") or {}).get(k, [0] * 12)[m - 1] or 0.0) if d else 0.0
        for l in (d or {}).get("linhas") or []:
            if l.get("tipo") != "conta":
                continue
            c = contas.setdefault(l["codigo"], {"codigo": l["codigo"], "nome": l["nome"], "natureza": l.get("natureza"),
                                               "valores": {}})
            c["valores"][km] = r2((l.get("valores") or [0] * 12)[m - 1] or 0.0)
    cob = []
    for a, m in meses:
        km = chave_mes(a, m)
        f = flux.get(a, {}).get(km) or {}
        rec, pag = r2(f.get("recebimentos") or 0), r2(f.get("pagamentos") or 0)
        cob.append({"mes": km, "receita_bruta": S["rb"][km], "custos_fixos": S["fixos"][km],
                    "extrato_recebimentos": rec, "extrato_pagamentos": pag,
                    "transf_entrada": r2(f.get("transf_entrada") or 0), "transf_saida": r2(f.get("transf_saida") or 0),
                    # 1º/12/2026: completo exige recebimentos E pagamentos no extrato (set/2026 tinha só pagamentos)
                    "completo": bool(S["rb"][km] and S["fixos"][km] and rec and pag)})
    # corta os meses vazios do começo
    while cob and not (cob[0]["receita_bruta"] or cob[0]["custos_fixos"] or cob[0]["extrato_pagamentos"]):
        cob.pop(0)
    validos = {c["mes"] for c in cob}
    for k in S:
        S[k] = {km: v for km, v in S[k].items() if km in validos}
    for c in contas.values():
        c["valores"] = {km: v for km, v in c["valores"].items() if km in validos}
    return S, contas, cob, dres.get(ano)


def _base(cob, km_ref):
    """Até 3 meses COMPLETOS antes do mês de referência (base da expectativa e das médias)."""
    ant = [c["mes"] for c in cob if c["mes"] < km_ref and c["completo"]]
    return ant[-MESES_BASE:]


def _linha(valores: dict, km_ref, km_ant, base, rl_ref, ano):
    """1º/12/2026: a participação é sobre a RECEITA LÍQUIDA (mesma base das margens dos KPIs); antes era a bruta."""
    v = valores.get(km_ref, 0.0) or 0.0
    a = valores.get(km_ant) if km_ant else None
    med = r2(statistics.mean(valores.get(b, 0.0) or 0.0 for b in base)) if base else None
    acum = r2(sum(x or 0.0 for k, x in valores.items() if k.startswith(str(ano)) and k <= km_ref))
    return {"mes_ref": r2(v), "mes_anterior": a, "media_base": med,
            "var_mes_anterior": r2(v - a) if a is not None else None, "var_mes_anterior_pct": pct(v - a, abs(a)) if a else None,
            "var_media": r2(v - med) if med is not None else None, "var_media_pct": pct(v - med, abs(med)) if med else None,
            "pct_receita_liquida": pct(v, rl_ref), "acumulado_ano": acum}


# --------------------------------------------------------------------------------------------- blocos do pacote
def _procedimentos(contas, S, base, km_ref):
    rb_med = statistics.mean(S["rb"].get(b, 0.0) or 0.0 for b in base) if base else None
    itens = []
    for c in contas.values():
        real = c["valores"].get(km_ref, 0.0) or 0.0
        if not base:
            esp = None
        else:
            esp = statistics.mean(c["valores"].get(b, 0.0) or 0.0 for b in base)
        if esp is None and not real:
            continue
        if esp is not None and not real and not esp:
            continue
        lim = max(LIMIAR_PCT_ESPERADO * abs(esp or 0.0), LIMIAR_PCT_RECEITA * (rb_med or 0.0), LIMIAR_MINIMO)
        dif = real - esp if esp is not None else None
        itens.append({"codigo": c["codigo"], "conta": c["nome"], "natureza": c["natureza"], "real": r2(real),
                      "esperado": r2(esp), "diferenca": r2(dif), "diferenca_pct": pct(dif, abs(esp)) if esp else None,
                      "limiar": r2(lim), "acima": bool(dif is not None and abs(dif) > lim)})
    itens.sort(key=lambda i: (not i["acima"], -abs(i["diferenca"] or 0.0)))
    return {"regra": (f"esperado = média dos meses completos da base ({', '.join(base) or 'nenhum'}); limiar = maior entre "
                      f"{int(LIMIAR_PCT_ESPERADO * 100)}% do esperado, {int(LIMIAR_PCT_RECEITA * 100)}% da receita bruta média da "
                      f"base e R$ {LIMIAR_MINIMO:,.0f}".replace(",", ".")),
            "receita_bruta_media_base": r2(rb_med), "itens": itens}


def _indicadores(con, visao, ano, mes):
    from . import kpis
    k = kpis.compute_kpis(con, visao, ano)
    out = []
    for i in k.get("itens") or []:
        vals = i.get("valores") or []
        conv = (lambda x: None if x is None else round(x * 100, 2)) if i.get("unidade") == "%" else r2
        v = vals[mes - 1] if len(vals) >= mes else None
        a = vals[mes - 2] if mes > 1 and len(vals) >= mes - 1 else None
        out.append({"chave": i["chave"], "nome": i["nome"], "unidade": i.get("unidade"), "grupo": i.get("grupo"),
                    "mes_ref": conv(v), "mes_anterior": conv(a), "acumulado_ano": conv(i.get("acum")),
                    "meta": conv(i.get("meta")), "direcao": i.get("direcao")})
    rec = (k.get("extras") or {}).get("receber") or {}
    return out, list(k.get("notas") or []), {kk: (r2(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else v)
                                              for kk, v in rec.items()}


def _resumo(con, visao, ano):
    from . import kpis
    r = kpis.resumo(con, visao, ano)
    cards = {}
    for kk, v in (r.get("cards") or {}).items():
        if kk == "saldo_caixa":          # o card do Painel soma as aplicações; o saldo que vale é o das contas correntes
            continue
        cards[kk + ("_pct" if "margem" in kk or kk.endswith("_pct") else "")] = \
            (round(v * 100, 2) if v is not None and ("margem" in kk or kk.endswith("_pct")) else r2(v))
    return {"mes_fechamento": r.get("mes_fechamento"), "cards_mes_fechamento": cards,
            "acumulado_ano": {kk + ("_pct" if "margem" in kk else ""): (round(v * 100, 2) if "margem" in kk and v is not None else r2(v))
                              for kk, v in (r.get("acum") or {}).items()},
            "vendas_contratadas_mes": r2(r.get("vendas_mes")), "obras_entregues_mes": r.get("obras_mes"),
            "obras_instalacao": r.get("obras_mes_instalacao"), "obras_manutencao": r.get("obras_mes_manutencao"),
            "entregues_sem_nf_qtd": r.get("sem_nf_qtd"), "entregues_sem_nf_valor": r2(r.get("sem_nf_valor")),
            "a_faturar_qtd": r.get("a_faturar_qtd"), "a_faturar_valor": r2(r.get("a_faturar_valor")),
            "receber_detalhe": {kk: r2(v) for kk, v in (r.get("receber_detalhe") or {}).items()},
            "caixa_origem": r.get("caixa_origem")}, r.get("avisos") or {}


def _realizado_mes(con, visao, ano, mes, mascara):
    """Caixa realizado do mês pelo método direto (CPC 03): o que passou no banco ou foi baixado, sem transferências."""
    from . import banco_relatorios
    import calendar
    de = dt.date(ano, mes, 1).isoformat()
    ate = dt.date(ano, mes, calendar.monthrange(ano, mes)[1]).isoformat()
    # 1º/12/2026: mesma conta do Relatório mensal e do Fluxo de caixa (banco_relatorios.caixa_realizado). Aplicação e
    # resgate de investimento ficam fora (antes entravam: a análise de novembro mostrou R$ 812 mil recebidos, eram R$ 387 mil).
    cx = banco_relatorios.caixa_realizado(con, de, ate, "" if visao == "TOTAL" else visao)
    rec_cat, pag_cat, fav, cli = {}, {}, {}, {}
    for l in cx["linhas"]:
        v = float(l.get("valor") or 0)
        cat = l.get("categoria") or ("sem categoria")
        if v > 0:
            rec_cat[cat] = rec_cat.get(cat, 0.0) + v
            c = mascara(l.get("cliente"))
            cli[c] = cli.get(c, 0.0) + v
        else:
            pag_cat[cat] = pag_cat.get(cat, 0.0) + abs(v)
            f = _favorecido(l.get("cliente"), cat)
            fav[f] = fav.get(f, 0.0) + abs(v)
    tot_r, tot_p = sum(rec_cat.values()), sum(pag_cat.values())
    ordem = lambda d, n=None: [{"nome": k, "valor": r2(v)} for k, v in sorted(d.items(), key=lambda x: -x[1])[:n]]
    return {"periodo": f"{de} a {ate}", "recebimentos": r2(tot_r), "pagamentos": r2(tot_p),
            "geracao_de_caixa": r2(tot_r - tot_p), "transferencias_entre_contas": cx["transferencias"],
            "aplicacoes_em_investimento": cx["aplicacoes"], "resgates_de_investimento": cx["resgates"],
            "nao_conciliado": {"recebimentos": cx["nao_conciliado_recebimentos"], "pagamentos": cx["nao_conciliado_pagamentos"]},
            "regra": "recebimentos e pagamentos sem transferências entre contas próprias e sem aplicação/resgate de "
                     "investimento (esses aparecem à parte); a mesma conta do Relatório mensal e do Banco › Fluxo de caixa",
            "em_aberto_no_mes": {"receitas": cx["em_aberto_receitas"], "despesas": cx["em_aberto_despesas"]},
            "recebimentos_por_categoria": ordem(rec_cat), "pagamentos_por_categoria": ordem(pag_cat),
            "maiores_favorecidos": [{**x, "pct_pagamentos": pct(x["valor"], tot_p)} for x in ordem(fav, 10)],
            "maiores_pagadores": [{**x, "pct_recebimentos": pct(x["valor"], tot_r)} for x in ordem(cli, 5)]}


def _duplicidades(con, visao, ref: dt.date):
    """Indício (não erro): pagamentos realizados com mesmo favorecido e mesmo valor em datas a até 3 dias, nos últimos 90 dias."""
    from . import banco_relatorios
    ex = banco_relatorios.extrato(con, {"de": (ref - dt.timedelta(days=90)).isoformat(), "ate": ref.isoformat(),
                                        "empresa": "" if visao == "TOTAL" else visao})
    grupos = {}
    for l in ex.get("linhas") or []:
        if l.get("arquivado") or l.get("tipo") != "despesa" or l.get("fonte") not in ("banco", "baixa"):
            continue
        k = (re.sub(r"\s+", " ", str(l.get("cliente") or l.get("banco_desc") or "").lower().strip()), round(abs(float(l["valor"])), 2))
        grupos.setdefault(k, []).append(l)
    out = []
    for (nome, valor), ls in grupos.items():
        if len(ls) < 2 or valor < 50:
            continue
        ls.sort(key=lambda x: x["data"])
        for a, b in zip(ls, ls[1:]):
            if (dt.date.fromisoformat(b["data"]) - dt.date.fromisoformat(a["data"])).days <= 3:
                out.append({"favorecido": _favorecido(a.get("cliente") or a.get("banco_desc"), a.get("categoria")),
                            "valor": valor, "datas": [a["data"], b["data"]], "categoria": a.get("categoria"),
                            "mesmo_lancamento_de_origem": bool(a.get("origem") and (a.get("origem"), a.get("ref")) == (b.get("origem"), b.get("ref")))})
    return out[:30]


def _projetos(con, visao, ano, mes, base):
    from . import dre, dre_projeto
    def entregues(a, m):
        vistos = []
        for cod in (1, 2):
            try:
                o = dre.origem(con, visao, a, cod, m)
            except Exception:
                continue
            for it in o.get("itens") or []:
                if it.get("tipo") == "projeto" and (it["tab"], it["id"]) not in vistos:
                    vistos.append((it["tab"], it["id"]))
        out = []
        for tab, rid in vistos:
            try:
                d = dre_projeto.dre_projeto(con, tab, rid)
            except Exception:
                continue
            inf, pl = d.get("info") or {}, d.get("planilha") or {}
            venda = inf.get("venda") or 0.0
            linhas = {l.get("nome"): l.get("valor") for l in d.get("linhas") or [] if l.get("tipo") in ("total", "subtotal")}
            out.append({"projeto": inf.get("id_projeto"), "tipo": "instalação" if tab == "instalacao" else "manutenção",
                        "empresa": inf.get("empresa"), "equipe": inf.get("equipe"), "status_nf": inf.get("status_nf"),
                        "venda": r2(venda), "recebido": r2(inf.get("total_recebido")), "a_receber": r2(inf.get("a_receber")),
                        "lucro_bruto_dre": r2(linhas.get("(=) LUCRO BRUTO")), "resultado_dre": r2(d.get("resultado_dre")),
                        "margem_dre_pct": round(d["margem"] * 100, 2) if d.get("margem") is not None else None,
                        "custo_planilha": r2(pl.get("custo_total")), "lucro_planilha": r2(pl.get("lucro")),
                        "margem_planilha_pct": round(pl["margem"] * 100, 2) if pl.get("margem") is not None else None})
        return out
    ref = entregues(ano, mes)
    ant = []
    for km in base:
        a, m = int(km[:4]), int(km[5:])
        ant += [{**p, "mes": km} for p in entregues(a, m)]

    def suspeita(p):
        """1º/12/2026: margem que indica custo ou venda faltando no cadastro (fica fora da média e aparece à parte)."""
        mdre, mpl = p.get("margem_dre_pct"), p.get("margem_planilha_pct")
        if mdre is not None and mdre >= MARGEM_SUSPEITA:
            return f"margem de {mdre}% na DRE: custo (kit, material ou instalação) provavelmente faltando"
        if (p.get("venda") or 0) > 0 and (mpl is None or (p.get("lucro_planilha") or 0) <= 0) and (p.get("resultado_dre") or 0) > 0:
            return "cadastro sem margem ou com lucro zero/negativo e DRE com lucro: venda ou custo faltando no cadastro"
        return None
    for p in ref + ant:
        p["suspeita"] = suspeita(p)

    def tot(ps):
        ok = [p for p in ps if not p["suspeita"]]
        v = sum(p["venda"] or 0 for p in ok)
        r = sum(p["resultado_dre"] or 0 for p in ok)
        vt = sum(p["venda"] or 0 for p in ps)
        rt = sum(p["resultado_dre"] or 0 for p in ps)
        return {"projetos": len(ok), "venda": r2(v), "resultado_dre": r2(r), "margem_dre_pct": pct(r, v),
                "fora_por_suspeita": len(ps) - len(ok),
                "com_suspeitos": {"projetos": len(ps), "venda": r2(vt), "resultado_dre": r2(rt), "margem_dre_pct": pct(rt, vt)}}
    return {"regra": "Projeto entra no mês da entrega técnica (data de conclusão), como na DRE (CPC 47). "
                     "margem_dre = resultado do projeto na DRE ÷ venda; margem_planilha = cadastro do projeto. "
                     f"Totais SEM os projetos suspeitos (margem na DRE ≥ {MARGEM_SUSPEITA}% ou cadastro sem margem); "
                     "com_suspeitos traz a conta com eles.",
            "entregues_mes_ref": ref, "total_mes_ref": tot(ref),
            "entregues_meses_base": ant, "total_meses_base": tot(ant),
            "suspeitos": [{"projeto": p["projeto"], "mes": p.get("mes", chave_mes(ano, mes)), "venda": p["venda"],
                           "margem_dre_pct": p["margem_dre_pct"], "motivo": p["suspeita"]} for p in ref + ant if p["suspeita"]],
            "margem_baixa_ou_negativa": [p for p in ref + ant if (p["margem_dre_pct"] is not None and p["margem_dre_pct"] < 10)]}


def _ponte_receita(con, visao, ano, mes, S, km):
    """1º/12/2026: da receita bruta da DRE até as notas: quanto é projeto entregue, quanto tem nota, quanto está sem
    nota e quanto da venda não passa pela nota da empresa (kit faturado pelo fornecedor / venda à ordem)."""
    from . import dre
    p, data = dre.load_all(con)
    out = {"receita_bruta_dre": r2(S["rb"].get(km)), "projetos_entregues": 0.0, "com_nota_emitida_venda": 0.0,
           "com_nota_emitida_valor_nf": 0.0, "fora_da_nota_kit_fornecedor": 0.0, "sem_nota": 0.0, "sem_nota_qtd": 0}
    for tab in ("instalacao", "manutencao"):
        for r in data[tab]:
            d = parse_date(r.get("data_conclusao"))
            if not d or (d.year, d.month) != (ano, mes):
                continue
            if visao != "TOTAL" and dre.empresa_do(r, p) != visao:
                continue
            venda = num(r.get("venda_valor"))
            out["projetos_entregues"] += venda
            if str(r.get("status_nf") or "").strip().upper() == "NÃO EMITIDA":
                out["sem_nota"] += venda
                out["sem_nota_qtd"] += 1
            else:
                vnf = num(r.get("valor_nf")) or venda
                out["com_nota_emitida_venda"] += venda
                out["com_nota_emitida_valor_nf"] += vnf
                out["fora_da_nota_kit_fornecedor"] += max(0.0, venda - vnf)
    out = {k: (r2(v) if isinstance(v, float) else v) for k, v in out.items()}
    out["outras_receitas_dre"] = r2((out["receita_bruta_dre"] or 0) - (out["projetos_entregues"] or 0))
    out["regra"] = ("receita_bruta_dre = projetos_entregues + outras_receitas_dre (preventiva, monitoramento, seguros, NF-e "
                    "avulsa); projetos_entregues = com_nota_emitida_venda + sem_nota; dos com nota, a parte da venda acima "
                    "do valor da NF (fora_da_nota_kit_fornecedor) é o kit faturado direto pelo fornecedor. A receita das "
                    "notas da DRE contábil (bloco fiscal) é pela data de emissão e inclui notas de projetos de outros meses.")
    return out


def _adiantamentos(con, visao, hoje: dt.date):
    """3/12/2026 (usuário): o cliente paga parte na assinatura e o resto conforme o contrato; a receita só entra na
    entrega técnica. O que já foi recebido de projeto ainda NÃO entregue é adiantamento de cliente (passivo cíclico no
    modelo de Fleuriet) e o que falta receber dele ainda não é receita (fica fora da NCG ajustada).
    Entregue = data de conclusão até a data-base (mesma regra da DRE)."""
    from . import dre, projetos
    p, data = dre.load_all(con)
    out = {"adiantamentos_clientes": 0.0, "receber_obras_nao_entregues": 0.0, "projetos_nao_entregues": 0,
           "projetos_com_adiantamento": 0, "executados_sem_data_conclusao": 0}
    for tab in ("instalacao", "manutencao"):
        for r in data[tab]:
            venda = num(r.get("venda_valor"))
            if venda <= 0 or (visao != "TOTAL" and dre.empresa_do(r, p) != visao):
                continue
            d = parse_date(r.get("data_conclusao"))
            if d and d <= hoje:
                continue
            st = str(r.get("status_projeto") or r.get("status_fin") or "").strip().upper()
            if not d and st in ("EXECUTADO", "FINALIZADO"):
                out["executados_sem_data_conclusao"] += 1
            bx = (data.get("contas_baixas") or {}).get((tab, str(r["id"])))
            recebido = min(venda, projetos.recebido_base(tab, r) + (bx[0] if bx else 0.0))
            out["projetos_nao_entregues"] += 1
            if recebido > 0.005:
                out["projetos_com_adiantamento"] += 1
            out["adiantamentos_clientes"] += recebido
            out["receber_obras_nao_entregues"] += max(0.0, venda - recebido)
    out["adiantamentos_clientes"] = r2(out["adiantamentos_clientes"])
    out["receber_obras_nao_entregues"] = r2(out["receber_obras_nao_entregues"])
    return out


def _comercial(con, ano, mes):
    """3/12/2026: CAC e vendas por vendedor do Relatórios › Comercial (comercial_metas.calcular), só lidos aqui.
    CAC = (comissão + bônus + marketing 29 + salários comerciais 30 + viagens 32) ÷ clientes novos. Visão do grupo."""
    from . import comercial_metas
    try:
        c = comercial_metas.calcular(con, ano)
    except Exception as e:                      # o relatório comercial não pode derrubar a análise
        return {"erro": f"Relatórios › Comercial indisponível: {e}"}
    cac = c.get("cac") or {}
    meses = cac.get("meses") or []
    campos = ("gasto", "comissao", "bonus", "marketing", "equipe", "viagens", "novos", "vendas", "valor_novos", "cac",
              "ticket_novos", "cac_ticket")
    pega = lambda x: {k: x.get(k) for k in campos} if x else None
    tres = [meses[m - 1] for m in range(max(1, mes - 2), mes + 1) if m - 1 < len(meses)]
    soma = {k: round(sum((x.get(k) or 0) for x in tres), 2) for k in ("gasto", "novos", "valor_novos")}
    soma["cac"] = round(soma["gasto"] / soma["novos"], 2) if soma["novos"] else None
    vend = []
    for pe in c.get("pessoas") or []:
        m = next((x for x in pe.get("meses") or [] if x.get("mes") == mes), None)
        if not m or (not m.get("real") and not m.get("meta")):
            continue
        vend.append({"vendedor": pe.get("nome"), "venda_mes": r2(m.get("real")), "meta_mes": r2(m.get("meta")),
                     "comissao_mes": r2((pe.get("comissao_por_mes") or [0] * 12)[mes - 1])})
    return {"visao": "grupo (as duas empresas)",
            "cac_mes_ref": pega(meses[mes - 1] if mes - 1 < len(meses) else None),
            "cac_mes_anterior": pega(meses[mes - 2] if mes > 1 and mes - 2 < len(meses) else None),
            "cac_ultimos_3_meses": {**soma, "meses": [x.get("mes") for x in tres]},
            "cac_ano": pega(cac.get("ano")),
            "vendedores_mes_ref": vend,
            "regra": "CAC = (comissão das vendas + bônus + marketing (29) + salários comerciais (30) + viagens (32)) ÷ "
                     "clientes novos (primeira venda do cliente). Mês sem cliente novo: CAC vazio; use os 3 meses."}


def _sem_nota_por_mes(con, visao, ano, mes):
    """Projetos entregues e sem nota, pelo mês da entrega técnica (o total bate com o card do Painel)."""
    from . import dre
    p, data = dre.load_all(con)
    fim = _fim_mes(ano, mes)
    meses = {}
    for tab in ("instalacao", "manutencao"):
        for r in data[tab]:
            d = parse_date(r.get("data_conclusao"))
            if not d or d > fim or str(r.get("status_nf") or "").strip().upper() != "NÃO EMITIDA":
                continue
            if visao != "TOTAL" and dre.empresa_do(r, p) != visao:
                continue
            x = meses.setdefault(chave_mes(d.year, d.month), {"mes": chave_mes(d.year, d.month), "qtd": 0, "valor": 0.0})
            x["qtd"] += 1
            x["valor"] = r2(x["valor"] + num(r.get("venda_valor")))
    lista = sorted(meses.values(), key=lambda x: x["mes"])
    return {"por_mes_da_entrega": lista, "total_qtd": sum(x["qtd"] for x in lista), "total_valor": r2(sum(x["valor"] for x in lista))}


def _estatistica(S, cob):
    """Previsão simples combinada só com meses completos: último valor, média de 3 e tendência linear; intervalo de 80%
    pelos erros que a combinação teria tido no próprio histórico (origem móvel)."""
    meses = [c["mes"] for c in cob if c["completo"]]
    out = {"meses_usados": meses, "n": len(meses), "minimo_necessario": MIN_MESES_ESTATISTICA,
           "suficiente": len(meses) >= MIN_MESES_ESTATISTICA}
    if not out["suficiente"]:
        out["motivo"] = (f"Só {len(meses)} mês(es) completo(s) (receita, custos fixos e extrato). Com menos de "
                         f"{MIN_MESES_ESTATISTICA} a previsão estatística não é confiável; use o Fluxo de Planejamento.")
        return out

    def prever(y, h):
        last = y[-1]
        med = statistics.mean(y[-3:])
        n = len(y)
        xm = (n - 1) / 2
        ym = statistics.mean(y)
        den = sum((i - xm) ** 2 for i in range(n)) or 1
        b = sum((i - xm) * (v - ym) for i, v in enumerate(y)) / den
        tend = ym + b * (n - 1 + h - xm)
        return {"ultimo_valor": last, "media_3": med, "tendencia": tend, "combinacao": (last + med + tend) / 3}

    for serie in ("rb", "ll"):
        y = [S[serie].get(m, 0.0) or 0.0 for m in meses]
        erros = []
        for t in range(3, len(y)):
            erros.append(y[t] - prever(y[:t], 1)["combinacao"])
        q = sorted(erros)
        lo = q[int(0.1 * (len(q) - 1))] if q else 0.0
        hi = q[int(round(0.9 * (len(q) - 1)))] if q else 0.0
        mape = statistics.mean(abs(e) / abs(v) for e, v in zip(erros, y[3:]) if v) * 100 if erros else None
        prox = []
        for h in (1, 2, 3):
            p = prever(y, h)
            prox.append({"passo": h, **{k: r2(v) for k, v in p.items()},
                         "intervalo_80_min": r2(p["combinacao"] + lo * h ** 0.5),
                         "intervalo_80_max": r2(p["combinacao"] + hi * h ** 0.5)})
        out[serie] = {"nome": SERIES[serie], "historico": {m: r2(v) for m, v in zip(meses, y)},
                      "erro_medio_percentual_backtest": r2(mape), "pontos_backtest": len(erros), "previsao": prox}
    return out


def _planejamento(con, visao, mascara):
    from . import planejamento
    p = planejamento.calcular(con, visao, 3, None)
    esc = {k: (r2(v) if isinstance(v, float) else v) for k, v in p.items()
           if isinstance(v, (int, float, str, bool)) or v is None}
    for k in ("margem", "parte_recebida", "taxa_caixa"):
        if isinstance(p.get(k), (int, float)):
            esc[k + "_pct"] = round(p[k] * 100, 2)
    conc = {}
    meses = []
    saldo = float(p.get("saldo_inicio") or 0)
    for m in p.get("meses") or []:
        ini = saldo
        saldo = saldo + float(m.get("entradas_contratadas") or 0) - float(m.get("saidas") or 0)
        m = {**m, "saldo_inicial_projetado": round(ini, 2), "saldo_final_projetado": round(saldo, 2)}
        itens = m.get("itens_receber") or []
        for it in itens:
            c = mascara(it.get("cliente"))
            conc[c] = conc.get(c, 0.0) + float(it.get("valor") or 0)
        meses.append({k: (r2(v) if isinstance(v, float) else v) for k, v in m.items() if not isinstance(v, (list, dict))}
                     | {"itens_receber_qtd": len(itens)})
    tot = sum(conc.values())
    vpg = {k: (r2(v) if isinstance(v, float) else v) for k, v in (p.get("vendas_por_grupo") or {}).items()
           if not isinstance(v, (list, dict))}
    grupos = (p.get("vendas_por_grupo") or {}).get("grupos")
    if isinstance(grupos, list):
        vpg["grupos"] = [{k: (r2(v) if isinstance(v, float) else v) for k, v in g.items() if not isinstance(v, (list, dict))}
                         for g in grupos if isinstance(g, dict)]
    proj = (p.get("projetos") or {}).get("medidas") or {}
    medidas = {k: {kk: (round(vv * 100, 2) if kk.startswith("pct_") and isinstance(vv, float) else r2(vv) if isinstance(vv, float) else vv)
                   for kk, vv in v.items()} for k, v in proj.items()} if isinstance(proj, dict) else {}
    hist = p.get("historico") or {}
    return {"como_o_erp_calcula": "Fluxo de Planejamento (Relatórios › Fluxo de Planejamento), horizonte de 3 meses. "
                                  "saldo_final_projetado de cada mês = saldo inicial + entradas contratadas − saídas "
                                  "(sem vendas novas e sem a reserva).",
            "resumo": esc, "ate_inicio": {k: r2(v) for k, v in (p.get("ate_inicio") or {}).items() if isinstance(v, (int, float))},
            "meses": meses, "vendas_por_grupo": vpg, "medidas_projetos_executados": medidas,
            "conversao": {k: (r2(v) if isinstance(v, float) else v) for k, v in (p.get("conversao") or {}).items()
                          if not isinstance(v, (list, dict))},
            "historico_usado": {k: v for k, v in hist.items() if not isinstance(v, (list, dict))},
            "concentracao_recebimentos_previstos": [{"cliente": c, "valor": r2(v), "pct_total": pct(v, tot)}
                                                     for c, v in sorted(conc.items(), key=lambda x: -x[1])[:5]],
            "recebimentos_previstos_total": r2(tot)}, p


def _fiscal(con, ano, mes, visao):
    from . import dre_contabil
    try:
        c = dre_contabil.calcular(con, ano, visao)
    except Exception as e:
        return {"erro": f"DRE contábil não calculada: {e}"}
    out = []
    tri = (mes - 1) // 3 + 1
    for e in c.get("empresas") or []:
        ms = e.get("meses") or []
        lin = next((x for x in ms if x.get("mes") == mes), {}) or {}
        mes_ref = {k: (r2(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else v) for k, v in lin.items()
                   if not isinstance(v, (list, dict))}
        mes_ref["deducoes"] = {k: r2(v) for k, v in (lin.get("deducoes") or {}).items()}
        mes_ref["notas_qtd"] = len(lin.get("notas") or [])
        ate = [x for x in ms if (x.get("mes") or 0) <= mes]
        out.append({"empresa": e.get("empresa"), "regime": e.get("regime"), "aliquota_das": e.get("aliquota_das"),
                    "mes_ref": mes_ref,
                    "acumulado_ano": {"receita_notas": r2(sum(x.get("receita") or 0 for x in ate)),
                                      "deducoes": r2(sum(x.get("total_deducoes") or 0 for x in ate))},
                    "trimestre_do_mes": next(({k: r2(v) if isinstance(v, float) else v for k, v in t.items()}
                                              for t in e.get("trimestres") or [] if t.get("trimestre") == tri), None)})
    return {"regra": "DRE Contábil: receita pela competência das notas fiscais; impostos pelo regime de cada empresa. "
                     "IRPJ/CSLL da Iluminar (Lucro Real) só no último mês do trimestre.",
            "aliquotas_usadas": c.get("regras"), "empresas": out, "canceladas_qtd": len(c.get("canceladas") or [])}


def _composicao(con, visao, ano, mes, codigos=(49, 68, 50)):
    """O que forma as linhas 'outras' no mês (DRE clicável): projeto só pelo código, lançamento pela descrição."""
    from . import dre
    out = {}
    for cod in codigos:
        try:
            o = dre.origem(con, visao, ano, cod, mes)
        except Exception:
            continue
        itens = []
        for it in o.get("itens") or []:
            rot = str(it.get("rotulo") or "")
            if it.get("tipo") == "projeto":
                rot = "projeto " + rot.split(" · ")[0].strip() + " (repasse do kit)" if cod == 68 else "projeto " + rot.split(" · ")[0].strip()
            itens.append({"origem": it.get("tipo"), "item": rot[:70], "valor": r2(it.get("valor"))})
        out[str(cod)] = {"linha": o.get("nome"), "valor": r2(o.get("valor")), "itens": itens[:15]}
    return out


def _avisos(av: dict):
    out = {}
    for k, v in (av or {}).items():
        if isinstance(v, list):
            out[k] = {"qtd": len(v)}
        elif isinstance(v, dict):
            out[k] = {kk: r2(vv) if isinstance(vv, float) else vv for kk, vv in v.items() if not isinstance(vv, (list, dict))}
        else:
            out[k] = r2(v) if isinstance(v, float) else v
    return out


# --------------------------------------------------------------------------------------------- montagem
def montar(con, visao: str = "TOTAL", ano: int | None = None, mes: int | None = None, hoje: dt.date | None = None) -> dict:
    from . import kpis
    visao = (visao or "TOTAL").upper()
    if visao not in ("TOTAL", "ILUMINAR", "LUMERIS"):
        raise ValueError("Empresa inválida.")
    hoje = hoje or dt.date.today()
    p = db.get_params(con)
    ano = int(ano or p.get("ano") or hoje.year)
    if not mes:
        r = kpis.resumo(con, visao, ano)
        mes = int(r.get("mes_fechamento") or hoje.month)
    mes = int(mes)
    if not 1 <= mes <= 12:
        raise ValueError("Mês inválido.")
    km = chave_mes(ano, mes)
    km_ant = chave_mes(ano - 1, 12) if mes == 1 else chave_mes(ano, mes - 1)
    mascara = Mascara()

    S, contas, cob, dre_ref = _series(con, visao, ano, mes)
    base = _base(cob, km)
    rb_ref = S["rl"].get(km) or 0.0           # base única das porcentagens: receita líquida
    linhas = {k: {"nome": SERIES[k], **_linha(S[k], km, km_ant if km_ant in S[k] else None, base, rb_ref, ano)} for k in SERIES}
    for k in ("lb", "ebitda", "ll"):
        linhas[k]["margem_sobre_rl_pct"] = pct(S[k].get(km), S["rl"].get(km))
        linhas[k]["margem_sobre_rl_mes_anterior_pct"] = pct(S[k].get(km_ant), S["rl"].get(km_ant))
        linhas[k]["margem_sobre_rl_media_base_pct"] = pct(sum(S[k].get(b) or 0 for b in base), sum(S["rl"].get(b) or 0 for b in base))
    contas_out = []
    for c in sorted(contas.values(), key=lambda c: c["codigo"]):
        if not any(c["valores"].values()):
            continue
        contas_out.append({"codigo": c["codigo"], "conta": c["nome"], "natureza": c["natureza"],
                           **_linha(c["valores"], km, km_ant if km_ant in c["valores"] else None, base, rb_ref, ano)})
    indicadores, notas_ind, receber = _indicadores(con, visao, ano, mes)
    resumo, avisos = _resumo(con, visao, ano)
    plan, plan_bruto = _planejamento(con, visao, mascara)
    # 30/11/2026 (usuário): o saldo que vale é o das CONTAS CORRENTES (o que está nos bancos: conciliação, ou a API do
    # banco quando houver). Aplicações (investimentos) ficam fora do pacote: o saldo delas no sistema só tem as
    # transferências de ida e volta, não o saldo aplicado, e o agente não trata delas.
    contas_correntes = [{"conta": s.get("descricao"), "empresa": s.get("empresa"), "saldo": r2(s.get("valor")),
                         "fonte": s.get("fonte"), "data_saldo_banco": s.get("data_banco")}
                        for s in ((plan_bruto.get("origem") or {}).get("saldo") or [])]
    saldo_contas = r2(plan_bruto.get("saldo_hoje"))
    saldo_ext = saldo_contas
    fim_ref = _fim_mes(ano, mes)
    em_andamento = hoje <= fim_ref
    dias_mes = fim_ref.day
    dias_passados = max(0, min(dias_mes, (hoje - dt.date(ano, mes, 1)).days + 1)) if em_andamento else dias_mes
    realizado = _realizado_mes(con, visao, ano, mes, mascara)
    ind = {i["chave"]: i for i in indicadores}
    v = lambda ch: (ind.get(ch) or {}).get("mes_ref")
    # saldo de estoque: o informado em Parâmetros no mês; sem ele, o valor de hoje do módulo Estoque
    estoque, fonte_estoque = v("saldo_estoque"), "KPIs (saldo informado no mês)"
    if estoque is None:
        try:
            from . import estoque as estoque_mod
            estoque, fonte_estoque = r2(sum(num(i.get("valor")) for i in estoque_mod.itens(con) if i.get("tipo") == "MATERIAL")), \
                "módulo Estoque (material de obra, valor de hoje)"
        except Exception:
            estoque = None
    pagar, receb = v("contas_pagar"), receber.get("total")
    ncg = r2((receb or 0) + (estoque or 0) - (pagar or 0)) if receb is not None else None
    # 1º/12/2026: prazos médios pela média dos últimos 3 meses (o mês sozinho distorce: novembro teve muitas entregas)
    tres = [k for k in sorted(S["rb"]) if k <= km][-3:]
    rb_med = statistics.mean(S["rb"].get(k) or 0.0 for k in tres) if tres else 0.0
    cmv_med = statistics.mean(S["cmv"].get(k) or 0.0 for k in tres) if tres else 0.0
    pags = []
    for k in tres:
        try:
            pags.append(realizado["pagamentos"] if k == km else _realizado_mes(con, visao, int(k[:4]), int(k[5:]), Mascara())["pagamentos"])
        except Exception:
            pass
    pag_med = statistics.mean(pags) if pags else 0.0
    pmr = r2((receb or 0) / rb_med * 30) if rb_med and receb is not None else None
    pmp = r2((pagar or 0) / pag_med * 30) if pag_med else None
    # 1º/12/2026: PME pelas SAÍDAS DO ESTOQUE (requisições − devoluções), não pelo CMV: o CMV tem o kit, que vai do
    # fornecedor direto para a obra e não passa pelo estoque (dava 40 dias quando o estoque dura meses)
    try:
        from . import estoque as estoque_mod
        req = estoque_mod.requisicao_por_mes(con)
    except Exception:
        req = {}
    saidas_est = [req[(int(k[:4]), int(k[5:]))] for k in tres if (int(k[:4]), int(k[5:])) in req]
    fonte_pme = "saídas do módulo Estoque (requisições − devoluções)"
    if not saidas_est:                       # sem o módulo: linha 15 da DRE (CMV – Estoque)
        saidas_est = [(contas.get(15) or {}).get("valores", {}).get(k) or 0.0 for k in tres]
        fonte_pme = "linha 15 da DRE (CMV – Estoque)"
    saida_est_med = statistics.mean(saidas_est) if saidas_est else 0.0
    pme = r2(estoque / saida_est_med * 30) if estoque and saida_est_med else None
    giro_est = r2(saida_est_med / estoque) if estoque and saida_est_med else None
    ciclo = r2((pmr or 0) + (pme or 0) - (pmp or 0)) if pmr is not None and pmp is not None else None
    # 3/12/2026: NCG ajustada pelos adiantamentos de clientes (recebido de obra não entregue) e sem o a receber de
    # obra não entregue (ainda não é receita); o PMR ajustado usa só o a receber de obras entregues
    adi = _adiantamentos(con, visao, min(hoje, _fim_mes(ano, mes)))
    ncg_aj = r2(ncg - adi["adiantamentos_clientes"] - adi["receber_obras_nao_entregues"]) if ncg is not None else None
    receb_entregues = r2(max(0.0, (receb or 0) - adi["receber_obras_nao_entregues"])) if receb is not None else None
    pmr_aj = r2(receb_entregues / rb_med * 30) if rb_med and receb_entregues is not None else None
    ciclo_aj = r2((pmr_aj or 0) + (pme or 0) - (pmp or 0)) if pmr_aj is not None and pmp is not None else None

    # 1º/12/2026 (usuário): um ponto de equilíbrio econômico, um financeiro e UMA venda-alvo do mês. O do KPI (margem
    # mínima de contrato) fica só como referência contratual.
    pr, vg = plan_bruto, plan_bruto.get("vendas_por_grupo") or {}
    mg = pr.get("margem")
    pe_eco, pe_fin, fecha = r2(pr.get("ponto_equilibrio")), r2(vg.get("venda_minima_mes")), r2(pr.get("venda_necessaria_mes"))
    alvo = max(x for x in (pe_fin, fecha, 0.0) if x is not None)
    mm = num(p.get("margem_minima"))
    equilibrio = {
        "margem_real_projetos_pct": round(mg * 100, 2) if mg is not None else None,
        "economico": {"valor_mes": pe_eco, "formula": f"(fixos médios + recorrentes) {r2(pr.get('base_reserva'))} ÷ margem real dos projetos",
                      "uso": "venda mensal que não dá prejuízo na DRE"},
        "financeiro": {"valor_mes": pe_fin, "formula": f"(fixos + recorrentes + parcelamentos) {r2(vg.get('estrutura_mes'))} ÷ margem real dos projetos",
                       "uso": "venda mensal que paga a estrutura e as parcelas (inclui a compra da participação, fora da DRE)"},
        "venda_para_fechar_horizonte_mes": fecha,
        "venda_alvo_mes": r2(alvo),
        "venda_alvo_regra": "o maior entre o ponto de equilíbrio financeiro e a venda que fecha o horizonte com a reserva",
        "vendas_contratadas_mes_ref": resumo.get("vendas_contratadas_mes"),
        "falta_para_venda_alvo": r2(max(0.0, alvo - (resumo.get("vendas_contratadas_mes") or 0.0))),
        "meta_vendas_mes": r2(pr.get("meta_vendas")), "meta_periodo": "por mês (Parâmetros › meta de vendas do mês)",
        "referencia_contratual_kpi": {"valor_mes": v("ponto_equilibrio"), "margem_seguranca_pct": v("margem_seguranca"),
                                      "formula": f"fixos do mês ÷ margem mínima de contrato ({round(mm * 100, 2)}%)",
                                      "uso": "regra da diretoria para a tela de KPIs; NÃO é o ponto de equilíbrio da análise"},
    }
    ult = con.execute("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'").fetchone()
    mes_hoje = f"{hoje.year}-{hoje.month:02d}"
    modelo_aberto = {"mes_atual": mes_hoje, "ultimo_mes_aberto": ult[0] if ult else None,
                     "aberto": bool(ult and str(ult[0])[:7] >= mes_hoje),
                     "regra": "o modelo do mês cria sozinho os custos fixos, recorrentes e parcelas do mês na primeira "
                              "gravação do mês; aberto = os fixos do mês atual já estão nas contas a pagar e na projeção"}
    aplicacoes = []
    try:
        from . import banco as banco_mod
        for c in banco_mod.listar_contas(con):
            if c.get("exposto") is False and (visao == "TOTAL" or str(c.get("empresa") or "").upper() == visao):
                aplicacoes.append({"conta": c.get("nome"), "tipo": c.get("tipo"), "empresa": c.get("empresa"), "saldo": r2(c.get("saldo")),
                                   "saldo_confiavel": (c.get("saldo") or 0) >= 0})
    except Exception:
        pass

    limitacoes = [
        "Sem balanço patrimonial no sistema: liquidez corrente/seca/imediata, endividamento e CDG (Fleuriet) não são calculáveis.",
        "Sem orçamento cadastrado: não há comparação realizado × orçado.",
        "Clientes mascarados (Cliente A, B…) e pagamentos de folha como 'Pessoa (folha)'.",
    ]
    incompletos = [c["mes"] for c in cob if not c["completo"]]
    if incompletos:
        limitacoes.append("Meses incompletos (sem receita, sem custos fixos ou sem recebimentos/pagamentos no extrato): " + ", ".join(incompletos)
                          + ". Não servem de base para média ou tendência.")
    if estoque is None:
        limitacoes.append("Saldo de estoque não disponível (nem nos KPIs nem no módulo Estoque): NCG calculada sem estoque.")
    if not base:
        limitacoes.append("Nenhum mês completo antes do mês de referência: sem expectativa para os procedimentos analíticos.")
    if em_andamento:
        limitacoes.insert(0, f"MÊS EM ANDAMENTO: {NOMES_MES[mes - 1]}/{ano} ainda não terminou (dia {dias_passados} de {dias_mes}). "
                             "Receita, custos e extrato estão incompletos; não compare o mês com meses fechados nem trate "
                             "diferença para a média como achado. Vale olhar caixa, contas a receber/pagar e projeção.")
    if mes_ref_futuro := (dt.date(ano, mes, 1) > hoje):
        limitacoes.insert(0, "O mês de referência ainda não começou: só a projeção tem sentido.")

    return {
        "versao_pacote": VERSAO,
        "meta": {"gerado_em": dt.datetime.now().isoformat(timespec="seconds"), "data_base": hoje.isoformat(),
                 "visao": visao, "ano": ano, "mes": mes, "mes_ref": km, "mes_nome": f"{NOMES_MES[mes - 1]}/{ano}",
                 "mes_anterior": km_ant, "meses_base": base,
                 "mes_em_andamento": em_andamento, "dias_decorridos_no_mes": dias_passados, "dias_no_mes": dias_mes,
                 "mes_ainda_nao_comecou": mes_ref_futuro,
                 "empresas": [{"empresa": r["nome"], "regime": r["regime"]} for r in con.execute("SELECT nome, regime FROM empresas")],
                 "regime_dre": "competência; projeto reconhecido na entrega técnica (CPC 47)",
                 "unidades": "valores em R$; campos *_pct em porcentagem (12.5 = 12,5%)"},
        "cobertura_dados": {"meses": cob, "meses_completos": [c["mes"] for c in cob if c["completo"]],
                            "regra": "completo = tem receita bruta, custos fixos lançados, recebimentos E pagamentos no extrato"},
        "dre": {"linhas": linhas, "contas": contas_out,
                "base_das_porcentagens": "receita líquida (pct_receita_liquida e margem_sobre_rl_pct), como nos KPIs",
                "regras_competencia": "projeto na entrega técnica; folha (salários, pró-labore, cooperados, FGTS, INSS) e "
                                      "DAS no mês de competência, não no do pagamento; repasse do kit na linha Promoção de "
                                      "vendas (68), dentro do CMV, abatendo o kit (desde 3/12/2026; antes era outras "
                                      "operacionais); dívidas (71), investimentos (72) e compra de participação societária "
                                      "(69) num bloco abaixo do lucro líquido, fora do resultado (só caixa)",
                "ponte_receita_mes_ref": _ponte_receita(con, visao, ano, mes, S, km),
                "composicao_outras_mes_ref": _composicao(con, visao, ano, mes),
                "historico": {k: S[k] for k in ("rb", "rl", "lb", "ebitda", "ll", "fixos", "variaveis")}},
        "procedimentos_analiticos": {**_procedimentos(contas, S, base, km), "mes_parcial": em_andamento,
                                     **({"aviso": "Mês em andamento: o real está incompleto; 'acima' aqui não é achado."}
                                        if em_andamento else {})},
        # sem os indicadores que têm versão única no pacote (equilíbrio, prazos médios): evita duas fontes para o mesmo número
        "indicadores": [i for i in indicadores if i["chave"] not in DUPLICADOS_KPI], "notas_indicadores": notas_ind,
        "resumo_executivo": resumo,
        "notas_pendentes": _sem_nota_por_mes(con, visao, ano, mes),
        "equilibrio_e_venda_alvo": equilibrio,
        "modelo_do_mes": modelo_aberto,
        "caixa": {"saldo_contas_correntes": saldo_contas, "contas_correntes": contas_correntes,
                  "regra_saldo": "Saldo de hoje = soma das contas correntes (Banco › Conciliação: saldo inicial + extratos "
                                 "importados + baixas sem extrato; ou o saldo da API do banco quando houver).",
                  "aplicacoes_financeiras": aplicacoes,
                  "regra_aplicacoes": "contas de aplicação mostradas à parte; saldo_confiavel = falso quando o saldo inicial "
                                      "ainda não foi informado (saldo negativo): nesse caso não somar a nada",
                  "realizado_mes_ref": realizado, "contas_receber": receber},
        "capital_de_giro": {"contas_receber": receb, "estoque": estoque, "fonte_estoque": fonte_estoque, "contas_pagar": pagar,
                            "ncg_aproximada": ncg, "saldo_tesouraria_aproximado": r2((saldo_ext or 0) - (ncg or 0)) if ncg is not None else None,
                            "aplicacoes_confiaveis": r2(sum(a["saldo"] or 0 for a in aplicacoes if a["saldo_confiavel"])),
                            "pmr_dias": pmr, "pme_dias": pme, "pmp_dias": pmp, "ciclo_financeiro_dias": ciclo,
                            "meses_dos_prazos": tres, "receita_bruta_media_3m": r2(rb_med), "cmv_medio_3m": r2(cmv_med),
                            "saidas_estoque_media_3m": r2(saida_est_med), "fonte_saidas_estoque": fonte_pme,
                            "giro_estoque_mensal": giro_est, "pagamentos_medios_3m": r2(pag_med),
                            "ajuste_adiantamentos": {
                                **adi, "receber_obras_entregues": receb_entregues, "ncg_ajustada": ncg_aj,
                                "saldo_tesouraria_ajustado": r2((saldo_ext or 0) - ncg_aj) if ncg_aj is not None else None,
                                "pmr_ajustado_dias": pmr_aj, "ciclo_financeiro_ajustado_dias": ciclo_aj,
                                "regra": "cliente paga parte na assinatura e o resto pelo contrato; receita só na entrega "
                                         "técnica. Recebido de obra não entregue = adiantamento de cliente (deve a obra); "
                                         "a receber de obra não entregue ainda não é receita. NCG ajustada = NCG − "
                                         "adiantamentos − a receber de obras não entregues. É a NCG que vale na análise."},
                            "formulas": {"ncg": "contas a receber + estoque − contas a pagar",
                                         "saldo_tesouraria": "saldo das contas correntes − NCG (aplicações à parte em aplicacoes_confiaveis)",
                                         "pmr": "contas a receber ÷ receita bruta média de 3 meses × 30",
                                         "pme": "estoque ÷ saídas do estoque médias de 3 meses × 30 (sem o kit, que não passa pelo estoque)",
                                         "giro_estoque_mensal": "saídas do estoque médias de 3 meses ÷ estoque (fração do estoque usada por mês)",
                                         "pmp": "contas a pagar ÷ pagamentos realizados médios de 3 meses × 30",
                                         "ciclo": "PMR + PME − PMP"}},
        "comercial": _comercial(con, ano, mes),
        "projetos": _projetos(con, visao, ano, mes, base),
        "projecao": {"planejamento": plan, "estatistica": _estatistica(S, cob)},
        "fiscal": _fiscal(con, ano, mes, visao),
        "qualidade": {"avisos_dre": _avisos((dre_ref or {}).get("avisos") or avisos),
                      "possiveis_duplicidades": _duplicidades(con, visao, min(hoje, _fim_mes(ano, mes)))},
        "limitacoes": limitacoes,
    }
