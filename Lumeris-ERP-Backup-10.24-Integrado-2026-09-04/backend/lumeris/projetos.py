"""Cálculos linha a linha das abas de projetos (mesmas regras das planilhas)."""
from __future__ import annotations

from .util import norm_empresa, num, num_or_none, safe_div


def empresa_de(r: dict, p: dict, tab: str | None = None) -> str:
    chave = "empresa_padrao_abas" if tab in ("continua", "seguros") else "empresa_conta_azul"
    return norm_empresa(r.get("empresa"), norm_empresa(p.get(chave) or p.get("empresa_conta_azul")))


def simples(r: dict, p: dict, tab: str | None = None) -> bool:
    """Projeto de empresa do Simples Nacional: não tem PIS/COFINS nem ISS à parte (estão dentro do DAS)."""
    return empresa_de(r, p, tab) in (p.get("_simples") or ())


def nf_emitida(tab: str, r: dict) -> bool:
    """Só há imposto com nota fiscal emitida. Manutenção contínua sai sempre com NF: vale emitida, a não ser que
    o cadastro diga NÃO EMITIDA."""
    s = str(r.get("status_nf") or "").strip().upper()
    if tab == "continua":
        return not s.startswith(("NÃO", "NAO"))
    return s == "EMITIDA"


def base_nf(tab: str, r: dict) -> float:
    """Valor da nota fiscal, que é a base de todos os impostos (ISS, PIS/COFINS e DAS)."""
    if tab == "instalacao":
        return valor_nf_instalacao(r)
    if tab == "manutencao":
        v = num_or_none(r.get("valor_nf"))
        return num(r.get("venda_valor")) if v is None else v
    return num(r.get("valor") if tab == "seguros" else r.get("venda_valor"))


def impostos(tab: str, r: dict, p: dict, projeto: bool = False) -> dict:
    """Impostos de um cadastro, pela empresa e pela nota:
      - base = valor da NF; sem NF emitida não há imposto;
      - Simples Nacional: só o DAS (alíquota da empresa), sem ISS nem PIS/COFINS; demais: ISS + PIS/COFINS;
      - projeto=True (custo, margem e DRE do projeto): vale também a simulação pedida no cadastro ("Calcular impostos")
        enquanto a NF não sai. A DRE mensal (projeto=False) nunca leva imposto simulado.
    Mudou a empresa, o status ou o valor da NF, muda o imposto: nada disso é gravado."""
    smp = simples(r, p, tab)
    aliq_venda = num((p.get("_pis") or {}).get(empresa_de(r, p, tab)))
    reais = (p.get("_notas") or {}).get((tab, int(num(r.get("id")))) if r.get("id") not in (None, "") else None)
    if reais:                                # 19/11/2026: vale também para a Preventiva (boleto) e o Seguro/Monitoramento
        # 19/11/2026: com notas emitidas no sistema, os impostos saem DELAS (ISS das NFS-e, ICMS das NF-e, PIS/COFINS ou
        # DAS sobre a soma das notas). Antes saíam de um único "valor da NF" que a última nota sobrescrevia.
        return {"base": reais["base"], "emitida": True, "simulado": False, "simples": smp, "fonte": "notas",
                "iss": 0.0 if smp else reais["iss"], "icms": 0.0 if smp else reais["icms"],
                "ibs": reais["ibs"], "cbs": reais["cbs"], "venda": reais["base"] * aliq_venda,
                "nfse": reais["nfse"], "nfe": reais["nfe"], "notas": list(reais.get("notas") or [])}
    emitida = nf_emitida(tab, r)
    simulado = bool(projeto and not emitida and str(r.get("simular_impostos") or "") in ("1", "1.0", "True"))
    tributa = emitida or simulado
    if tab == "continua" and str(r.get("status") or "").strip().upper() != "PAGO":
        tributa = False                     # boleto ainda não recebido não entra na DRE
    base = base_nf(tab, r) if tributa else 0.0
    return {"base": base, "emitida": emitida, "simulado": simulado and tributa, "simples": smp, "fonte": "cadastro",
            "iss": 0.0 if smp or tab == "seguros" else base * num(p.get("iss_aliquota")), "icms": 0.0, "ibs": 0.0, "cbs": 0.0,
            "venda": base * aliq_venda}     # PIS/COFINS ou DAS


def _oficial(venda, lucro_planilha, pis, p, vazio=""):
    """Margem oficial do projeto = resultado com impostos ÷ venda (a mesma da DRE do projeto).
    `lucro_planilha` é venda − custos, sem PIS/COFINS/DAS; a margem antiga fica em margem_planilha só para conferência."""
    res = lucro_planilha - pis
    margem = safe_div(res, venda)
    if margem is None:
        alerta = ""
    else:
        alerta = "NEGATIVO" if round(margem, 6) < round(num(p.get("margem_minima")), 6) else vazio and "OK"
    return {"pis_cofins": round(pis, 2), "resultado": round(res, 2), "margem": margem,
            "margem_planilha": safe_div(lucro_planilha, venda), "alerta": alerta}


def instalacao_efetiva(r: dict, p: dict) -> float:
    """Custo de instalação usado na linha. Se vazio e houver nº de módulos, calcula pelos parâmetros."""
    manual = num_or_none(r.get("instalacao"))
    if manual is not None:
        return manual
    mod = num(r.get("modulos"))
    if mod <= 0:
        return 0.0
    if str(r.get("equipe") or "").lower().startswith("terc"):
        return mod * num(p.get("valor_modulo_terceirizado"))
    if str(r.get("equipe") or "").strip().lower().startswith("mist"):
        return 0.0          # mista: a parte terceirizada é digitada no cadastro (sem estimativa); a própria vem da presença
    if num(r.get("mao_obra")) > 0:
        return 0.0          # equipe própria com presença lançada: o custo real (mão de obra) substitui a estimativa por módulo
    return mod * num(p.get("custo_interno_modulo"))


DATA_VENDA = {"instalacao": "inicio", "manutencao": "data", "preventiva": "vig_inicio", "continua": "vencimento", "seguros": "data"}


def comissao_efetiva(r: dict, p: dict, tab: str = "instalacao", data_venda=None, base=None) -> float:
    """Comissão do projeto. Coluna Comissão digitada (só instalação) vale, inclusive 0. Vazia: a taxa do vendedor na regra
    comercial em vigor na DATA DA VENDA (Comercial › Configurações, 2/12/2026, todos os tipos); antes da primeira regra,
    a alíquota de Parâmetros, só na instalação."""
    from . import comercial_regras
    manual = num_or_none(r.get("comissao")) if tab == "instalacao" else None
    if manual is not None:
        return manual
    if data_venda is None:
        data_venda = r.get(DATA_VENDA.get(tab, "inicio")) or (r.get("primeiro_vencimento") if tab == "preventiva" else None)
    taxa = comercial_regras.aliquota(p.get("_regras_com") or [], p, r.get("vendedor"), data_venda, tab)
    return num(r.get("venda_valor") if base is None else base) * taxa


def valor_nf_instalacao(r: dict) -> float:
    """Valor da NF do projeto de instalação. Vazio = automático: venda − compra do kit (nunca negativo).
    Digitado (inclusive 0) = valor manual, para casos em que a nota sai diferente."""
    manual = num_or_none(r.get("valor_nf"))
    if manual is not None:
        return manual
    return max(num(r.get("venda_valor")) - num(r.get("compra_kit")), 0.0)


def recebido_base(tab: str, r: dict) -> float:
    """Total já recebido do contrato. Instalação: vale o maior entre entrada + final e o 'Total recebido'
    informado na planilha (coluna N); o projeto só encerra quando isso iguala o valor da venda.
    `recebido_contas` (parcelas recebidas na Forma de pagamento / Contas a receber) só vem nas linhas da tela de
    cadastro; nas demais rotinas as baixas são somadas à parte."""
    base = num(r.get("entrada")) + num(r.get("final"))
    if tab == "instalacao":
        base = max(base, num(r.get("total_recebido_planilha")))
    return base + num(r.get("recebido_contas"))


def calc_instalacao(r: dict, p: dict) -> dict:
    venda = num(r.get("venda_valor"))
    imp = impostos("instalacao", r, p, projeto=True)
    iss = imp["iss"]
    inst = instalacao_efetiva(r, p)
    comissao = comissao_efetiva(r, p)
    custo_bruto = (num(r.get("compra_kit")) + inst + num(r.get("material")) + num(r.get("material_externo")) + num(r.get("art"))
                   + iss + comissao + num(r.get("mao_obra"))       # mao_obra = equipe própria pela presença
                   + num(r.get("bonificacao")))                    # bonificação operacional da equipe própria (4/12/2026)
    custo_total = custo_bruto - num(r.get("repasse_valor"))      # repasse reduz o custo do kit
    lucro = venda - custo_total
    pct = safe_div(custo_total, venda)
    return {
        "valor_nf_calc": round(valor_nf_instalacao(r), 2),
        "iss": round(iss, 2), "instalacao_calc": round(inst, 2), "comissao_calc": round(comissao, 2),
        "custo_total": round(custo_total, 2), "lucro": round(lucro, 2),
        "pct_custo": pct, **_oficial(venda, lucro, imp["venda"], p),
        "impostos_simulados": imp["simulado"], "base_impostos": round(imp["base"], 2),
        "total_recebido": round(recebido_base("instalacao", r), 2),
        "a_receber": round(venda - recebido_base("instalacao", r), 2),
    }


def calc_manutencao(r: dict, p: dict) -> dict:
    venda = num(r.get("venda_valor"))
    valor_nf = num_or_none(r.get("valor_nf"))
    if valor_nf is None:
        valor_nf = venda
    imp = impostos("manutencao", r, p, projeto=True)
    imposto = imp["iss"]
    total = recebido_base("manutencao", r)
    custo = (num(r.get("instalacao")) + imposto + num(r.get("material")) + num(r.get("material_externo")) + num(r.get("art"))
             + num(r.get("mao_obra")))
    lucro = total - custo                      # lucro de caixa: sobre o que já foi recebido
    pct = safe_div(custo, total)
    of = _oficial(venda, venda - custo, imp["venda"], p, vazio="OK")     # margem: sobre a venda, como na DRE
    of["margem_planilha"] = safe_div(lucro, total)
    of.update(impostos_simulados=imp["simulado"], base_impostos=round(imp["base"], 2))
    return {
        "valor_nf_calc": round(valor_nf, 2), "imposto": round(imposto, 2),
        "total": round(total, 2), "custo_total": round(custo, 2), "lucro": round(lucro, 2),
        "pct_custo": pct, **of,
        "a_receber": round(venda - total, 2),
    }


def calc_continua(r: dict, p: dict) -> dict:
    venda = num(r.get("venda_valor"))
    pago = str(r.get("status") or "").strip().upper() == "PAGO"
    imp = impostos("continua", r, p, projeto=True)
    imposto = imp["iss"]
    custo = num(r.get("instalacao")) + imposto + num(r.get("material")) + num(r.get("material_externo")) + num(r.get("art"))
    if not pago or venda == 0:
        return {"imposto": round(imposto, 2), "custo_total": round(custo, 2),
                "lucro": None, "pct_custo": None, "margem": None, "alerta": "",
                "pis_cofins": None, "resultado": None, "margem_planilha": None}
    lucro = venda - custo
    return {"imposto": round(imposto, 2), "custo_total": round(custo, 2), "lucro": round(lucro, 2),
            "pct_custo": safe_div(custo, venda), **_oficial(venda, lucro, imp["venda"], p, vazio="OK")}


def calc_seguros(r: dict, p: dict) -> dict:
    recebido = num(r.get("recebido")) + num(r.get("recebido_contas"))
    custo = num(r.get("seguradora"))
    lucro = recebido - custo
    return {"total_recebido": round(recebido, 2), "a_receber": round(num(r.get("valor")) - recebido, 2),
            "custo_total": round(custo, 2),
            "lucro": round(lucro, 2), "pct_custo": safe_div(custo, recebido),
            "margem": safe_div(lucro, recebido)}


CALCULADORES = {
    "instalacao": calc_instalacao,
    "manutencao": calc_manutencao,
    "continua": calc_continua,
    "seguros": calc_seguros,
}
