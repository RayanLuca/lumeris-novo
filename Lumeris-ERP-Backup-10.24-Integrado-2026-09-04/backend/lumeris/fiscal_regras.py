"""Bloco Fiscal – regras e tabelas fixas: situações das notas, catálogo de provedores, operações da NF-e, modelos
iniciais, validação de CNPJ/CPF, o que falta no cadastro da empresa e o cálculo dos valores (ISS, retenções, ICMS,
CBS/IBS). Não usa banco de dados nem arquivos: só recebe dados e devolve resultado.
Separado do fiscal.py em 16/11/2026 sem mudar comportamento; o fiscal.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt
import json
import re

from .util import num

EMPRESAS = ("ILUMINAR", "LUMERIS")

SERVICOS = ("nfse", "nfe", "recebimento")

STATUS = {"rascunho": "Rascunho", "pronta": "Pronta para emitir", "enviada": "Enviada (aguardando)", "autorizada": "Autorizada",
          "emitida_fora": "Emitida no site", "rejeitada": "Rejeitada", "cancelada": "Cancelada"}

EMITIDAS = ("autorizada", "emitida_fora")

ABERTAS = ("rascunho", "pronta", "rejeitada")          # ainda não emitida: pode editar, emitir, registrar ou excluir

MANIFESTACOES = {"pendente": "Sem manifestação", "ciencia": "Ciência da operação", "confirmada": "Confirmada",
                 "desconhecida": "Desconhecida", "nao_realizada": "Operação não realizada"}


# catálogo de provedores: o que cada um faz e do que precisa (os adaptadores reais entram em ADAPTADORES)
PROVEDORES = {
    "manual": {"nome": "Sem integração (emitir no site e registrar aqui)", "servicos": ["nfse", "nfe"], "precisa": []},
    "sorocaba": {"nome": "Prefeitura de Sorocaba – web service da NFS-e", "servicos": ["nfse"], "precisa": ["certificado"], "padrao": "municipal"},
    "nacional": {"nome": "NFS-e Padrão Nacional (Sefin / ADN)", "servicos": ["nfse", "recebimento"], "precisa": ["certificado"], "padrao": "nacional"},
    "sefaz": {"nome": "SEFAZ direto (NF-e e Distribuição DF-e)", "servicos": ["nfe", "recebimento"], "precisa": ["certificado"]},
    "focus": {"nome": "Focus NFe", "servicos": ["nfse", "nfe", "recebimento"], "precisa": ["token"], "webhook": True},
    "nfeio": {"nome": "NFE.io", "servicos": ["nfse", "nfe", "recebimento"], "precisa": ["token"], "webhook": True},
    "plugnotas": {"nome": "PlugNotas (TecnoSpeed)", "servicos": ["nfse", "nfe"], "precisa": ["token"], "webhook": True},
    "qive": {"nome": "Qive (antigo Arquivei)", "servicos": ["recebimento"], "precisa": ["token"], "webhook": True},
    "sieg": {"nome": "SIEG", "servicos": ["recebimento"], "precisa": ["token"], "webhook": True},
    "xml": {"nome": "Importar XML (manual / e-mail)", "servicos": ["recebimento"], "precisa": []},
}


# hipóteses fiscais por empresa (pré-preenchidas; tudo editável na Configuração fiscal)
PADRAO_EMPRESA = {
    # 19/11/2026: a Iluminar não sofre retenção federal (usuário) — sem sugestão de retenção
    "ILUMINAR": {"regime": "Lucro Real", "crt": "3", "nfse_padrao": "municipal", "nfse_aliq_iss": 5.0, "retencoes": {}},
    "LUMERIS": {"regime": "Simples Nacional", "crt": "1", "nfse_padrao": "nacional", "nfse_aliq_iss": 0.0, "retencoes": {}},
}

CAMPOS_EMPRESA = ["razao", "fantasia", "cnpj", "ie", "im", "regime", "crt", "cnae", "cep", "logradouro", "numero", "complemento",
                  "bairro", "municipio", "cod_municipio", "uf", "telefone", "email", "ambiente",
                  "nfse_padrao", "nfse_serie", "nfse_proximo", "nfse_cod_servico", "nfse_cod_trib_nacional", "nfse_aliq_iss",
                  "nfse_descricao", "cadastro_rev", "nfe_operacoes", "nfe_serie", "nfe_proximo", "nfe_natureza", "nfe_cfop_dentro", "nfe_cfop_fora", "nfe_cst",
                  "nfe_aliq_icms", "nfe_p_cred_sn", "nfse_p_tot_trib_sn", "retencoes", "cbs_pct", "ibs_pct", "ciencia_auto",
                  "ibs_cbs_por_fora",      # Simples que recolhe IBS/CBS fora do DAS (LC 214/2025): toma crédito nas compras
                  "cbs_pct_2027",          # CBS de 2027–2028 (Resolução do Senado); vazio = provisória CBS_PROVISORIA
                  "sn_p_cbs", "sn_p_ibs",  # Simples no DAS: alíquotas efetivas de CBS e IBS dentro do DAS (NT 2026.005, gTribSN)
                  "sn_cativ",              # Simples: código de atividade do item na NF-e (cAtivSN, NT 2026.005); padrão 01
                  "nfe_contingencia",      # {"ativa", "motivo", "desde"}: SEFAZ-SP fora do ar -> SVC-AN (tpEmis 6)
                  "difal_uf",              # {UF: {"interna", "fcp", "base_dupla", "confirmada"}} — DIFAL (EC 87/2015)
                  "pis_cofins_saldo"]      # saldo credor de PIS/COFINS em 31/12/2026 (LC 214 art. 378) — Lucro Real


# ------------------------------------------------------------------ DIFAL (EC 87/2015, LC 190/2022)
# Venda a consumidor final NÃO contribuinte de outro estado: o ICMS da diferença entre a alíquota interna do destino e
# a interestadual vai para o destino (ICMSUFDest na NF-e; recolhimento por GNRE). SUGESTÃO de alíquota interna + FCP
# por UF (nov/2026) — o sistema só calcula para a UF marcada como "confirmada" (Configuração fiscal › NF-e › DIFAL).
DIFAL_SUGERIDO = {
    "AC": (19, 0), "AL": (19, 1), "AM": (20, 0), "AP": (18, 0), "BA": (20.5, 0), "CE": (20, 0), "DF": (20, 0), "ES": (17, 0),
    "GO": (19, 0), "MA": (23, 0), "MG": (18, 0), "MS": (17, 0), "MT": (17, 0), "PA": (19, 0), "PB": (20, 0), "PE": (20.5, 0),
    "PI": (22.5, 0), "PR": (19.5, 0), "RJ": (20, 2), "RN": (20, 0), "RO": (19.5, 0), "RR": (20, 0), "RS": (17, 0), "SC": (17, 0),
    "SE": (19, 1), "TO": (20, 0)}


def difal_uf(cfg, uf) -> dict:
    """Alíquota interna, FCP e base (única/dupla) do destino: o que foi gravado na empresa ou a sugestão (não confirmada)."""
    uf = (uf or "").upper()
    sug = DIFAL_SUGERIDO.get(uf, (0, 0))
    g = (cfg.get("difal_uf") or {}).get(uf) or {}
    return {"uf": uf, "interna": num(g.get("interna")) if g.get("interna") not in (None, "") else sug[0],
            "fcp": num(g.get("fcp")) if g.get("fcp") not in (None, "") else sug[1],
            "base_dupla": bool(g.get("base_dupla")), "confirmada": bool(g.get("confirmada"))}


def difal_item(base, aliq_inter, d) -> dict:
    """DIFAL de um item. Base única: base × (interna − inter). Base dupla (LC 190): tira o ICMS de origem, põe o do
    destino "por dentro" e calcula sobre a nova base. FCP do destino sobre a base do destino."""
    inter, interna, fcp = num(aliq_inter), num(d["interna"]), num(d["fcp"])
    if d["base_dupla"]:
        b_dest = round((base - base * inter / 100) / (1 - (interna + fcp) / 100), 2)
    else:
        b_dest = round(base, 2)
    v_dest = round(max(b_dest * interna / 100 - base * inter / 100, 0), 2)
    return {"vBCUFDest": b_dest, "pFCPUFDest": fcp, "pICMSUFDest": interna, "pICMSInter": inter,
            "vFCPUFDest": round(b_dest * fcp / 100, 2), "vICMSUFDest": v_dest}


# ------------------------------------------------------------------ IBS / CBS por ano (reforma tributária)
# LC 214/2025: 2026 teste (CBS 0,9% + IBS estadual 0,1%, compensados com PIS/COFINS, sem cobrança) — art. 343;
# 2027–2028: PIS/COFINS extintos, CBS = alíquota de referência − 0,1 pp (Senado fixa até 15/12/2026; o TCU calculou
# 11,3%), IBS 0,05% estadual + 0,05% municipal — art. 344 (NT 2025.002 regras UB18-10 e UB56-20). 2029 em diante o IBS
# sobe (10/20/30/40%) e ainda não há alíquotas publicadas.
ANO_COBRANCA = 2027
CBS_PROVISORIA = 11.2


def aliquotas_ibs_cbs(cfg, data=None) -> dict:
    """Alíquotas do IBS/CBS que valem para a empresa na data da nota.
    teste: 2026 (destacado, não cobrado). cobrado: o cliente paga CBS/IBS por fora do preço (regime regular ou Simples
    "por fora"). simples_das: Simples com IBS/CBS dentro do DAS (vão só como informação na nota, gTribSN)."""
    ano = (data or dt.date.today()).year
    simples = str(cfg.get("crt") or "") == "1"
    por_fora = bool(cfg.get("ibs_cbs_por_fora"))
    out = {"ano": ano, "teste": ano < ANO_COBRANCA, "provisoria": False, "simples_das": False, "cobrado": False,
           "pis_cofins": ano < ANO_COBRANCA}
    if ano < ANO_COBRANCA:
        cbs = num(cfg.get("cbs_pct")) if cfg.get("cbs_pct") not in (None, "") else 0.9
        uf = num(cfg.get("ibs_pct")) if cfg.get("ibs_pct") not in (None, "") else 0.1
        out.update(cbs=cbs, ibs_uf=uf, ibs_mun=0.0)
    else:
        informada = num(cfg.get("cbs_pct_2027")) if cfg.get("cbs_pct_2027") not in (None, "") else 0.0
        out.update(cbs=informada or CBS_PROVISORIA, ibs_uf=0.05, ibs_mun=0.05, provisoria=not informada,
                   futuro=ano > 2028)          # 2029+: IBS maior, ainda sem alíquota publicada — aviso na validação
        if simples and not por_fora:
            out.update(simples_das=True, sn_cbs=num(cfg.get("sn_p_cbs")), sn_ibs=num(cfg.get("sn_p_ibs")))
        else:
            out["cobrado"] = True
    out["ibs"] = round(out["ibs_uf"] + out["ibs_mun"], 4)
    return out


# PIS/COFINS extintos a partir de 2027: o grupo continua obrigatório na NF-e (NT 2025.002, rejeições 745/748), zerado
# com CST 08 (operação sem incidência) — a confirmar com a contabilidade.
CST_PIS_COFINS_EXTINTO = "08"


def pis_cofins_item(item, pad, a, simples):
    """(cst, alíquota) do PIS e da COFINS do item na NF-e no ano da nota."""
    if not a["pis_cofins"] and not simples:
        return (CST_PIS_COFINS_EXTINTO, 0.0), (CST_PIS_COFINS_EXTINTO, 0.0)
    doi = lambda k: item.get(k) if item.get(k) not in (None, "") else pad[k]      # noqa: E731
    return (so_digitos(doi("pis_cst")) or "49", num(doi("pis_aliq"))), (so_digitos(doi("cofins_cst")) or "49", num(doi("cofins_aliq")))


def _valor_pc(base, cst, aliq):
    return 0.0 if cst in ("04", "05", "06", "07", "08", "09") else round(base * aliq / 100, 2)


def destino_nfe(nota, cfg) -> dict:
    """UF, indicador de IE do cliente e se é venda (saída normal), para o DIFAL."""
    t = nota.get("tomador") or {}
    op = operacao_da_nota(nota, cfg) if nota.get("servico") is not None else {"tp": 1, "fin": 1}
    return {"uf": t.get("uf") or cfg.get("uf") or "SP", "ind_ie": str(t.get("ind_ie") or "9"),
            "saida": op.get("tp") == 1 and op.get("fin") == 1}


def tem_difal(cfg, destino) -> bool:
    """Venda de regime normal a NÃO contribuinte de outra UF (destino = {"uf", "ind_ie", "saida"})."""
    if not destino or str(cfg.get("crt") or "") == "1" or not destino.get("saida"):
        return False
    return (destino.get("uf") or "SP").upper() != (cfg.get("uf") or "SP").upper() and str(destino.get("ind_ie") or "9") == "9"


def itens_nfe(itens, frete, desc, cfg, data=None, pad=None, destino=None) -> tuple:
    """Valores por item da NF-e — os MESMOS que vão no XML (nfe_emissao usa esta função): frete/desconto rateados (o último
    leva a sobra), ICMS próprio, PIS/COFINS e IBS/CBS. Base do IBS/CBS a partir de 2027 = produto + frete − desconto −
    ICMS − PIS − COFINS (LC 214/2025 art. 12 §2º; NT 2025.002 regra UB16-10). Devolve (alíquotas, [valores de cada item])."""
    a = aliquotas_ibs_cbs(cfg, data)
    simples = str(cfg.get("crt") or "") == "1"
    if pad is None:
        pad = {"pis_cst": "49" if simples else "01", "pis_aliq": 0.0 if simples else 1.65,
               "cofins_cst": "49" if simples else "01", "cofins_aliq": 0.0 if simples else 7.6}
    frete, desc = num(frete), num(desc)
    difal = tem_difal(cfg, destino)
    dest_uf = difal_uf(cfg, destino.get("uf")) if difal else None
    total_prod = sum(round(num(i.get("qtd")) * num(i.get("v_unit")), 2) for i in itens) or 1
    resto_f, resto_d, out = frete, desc, []
    for k, i in enumerate(itens, 1):
        vprod = round(num(i.get("qtd")) * num(i.get("v_unit")), 2)
        vf = round(frete * vprod / total_prod, 2) if k < len(itens) else round(resto_f, 2)
        vd = round(desc * vprod / total_prod, 2) if k < len(itens) else round(resto_d, 2)
        resto_f, resto_d = resto_f - vf, resto_d - vd
        cst = so_digitos(i.get("cst"))
        # base do ICMS próprio = produto + frete rateado − desconto do item (LC 87/96 art. 13 §1º II "a" e "b"; correção
        # de 23/11/2026 — antes era só qtd × preço e o frete ficava fora da base)
        bc_icms = round(vprod + vf - vd, 2)
        vicms = round(bc_icms * num(i.get("aliq_icms")) / 100, 2) if (not simples and cst == "00") else 0.0
        (pc, pa), (cc, ca) = pis_cofins_item(i, pad, a, simples)
        vpis, vcof = _valor_pc(vprod - vd, pc, pa), _valor_pc(vprod - vd, cc, ca)
        dif = None
        if difal and cst == "00" and num(i.get("aliq_icms")) > 0:
            dif = difal_item(bc_icms, i.get("aliq_icms"), dest_uf)
        v_dif = (dif["vICMSUFDest"] + dif["vFCPUFDest"]) if dif else 0.0
        # 2026 (teste, já autorizado assim na SEFAZ-SP): base = produto + frete − desconto, como sempre foi.
        # 2027+: tira ICMS (próprio e DIFAL), PIS e COFINS da base (art. 12 §2º; regra UB16-10 da SEFAZ = "implementação futura").
        base = round(vprod + vf - vd - (0 if a["teste"] else vicms + vpis + vcof + v_dif), 2)
        x = {"vprod": vprod, "vf": vf, "vd": vd, "bc_icms": bc_icms, "icms": vicms, "pis": vpis, "cofins": vcof, "pis_cst": pc, "pis_aliq": pa,
             "cofins_cst": cc, "cofins_aliq": ca, "base_ibs_cbs": base, "ibs_uf": 0.0, "ibs_mun": 0.0, "cbs": 0.0,
             "sn_ibs": 0.0, "sn_cbs": 0.0, "difal": dif}
        if a["simples_das"]:            # IBS/CBS dentro do DAS: só a composição informativa (gTribSN), sobre a receita do item
            receita = round(vprod + vf - vd, 2)
            x.update(base_ibs_cbs=receita, sn_ibs=round(receita * a["sn_ibs"] / 100, 2), sn_cbs=round(receita * a["sn_cbs"] / 100, 2))
        else:
            x.update(ibs_uf=round(base * a["ibs_uf"] / 100, 2), ibs_mun=round(base * a["ibs_mun"] / 100, 2),
                     cbs=round(base * a["cbs"] / 100, 2))
        out.append(x)
    return a, out


# Modelos de nota: os dados fiscais e códigos que se repetem em toda emissão. Ao emitir só mudam o cliente, a descrição
# e o valor. Os três iniciais saíram das notas reais: NF-e 23 (Iluminar, produto), NFS-e 290 (Iluminar, Prefeitura de
# Sorocaba) e NFS-e 3 (Lumeris, Portal Nacional). Tudo editável em Configuração fiscal > Modelos de nota.
TEXTO_ISENCAO_SP = "PRODUTO ISENTO DE ICMS CONFORME ARTIGO 29 DO ANEXO I DO RICMS/SP (DECRETO 45.490/2000) E CONVENIO ICMS 101/1997"   # antigo (art. errado): só para limpar modelos

# texto da isenção escrito na NF-e pelo código de benefício (cBenef) de cada item isento (17/11/2026)
TEXTOS_BENEFICIO = {
    "SP010300": "PRODUTO ISENTO DE ICMS CONFORME ARTIGO 30 DO ANEXO I DO RICMS/SP (DECRETO 45.490/2000) E CONVENIO ICMS 101/1997",
}
# NCMs do Convênio ICMS 101/97 (energia solar) — item isento sem cBenef (ex.: Simples, CSOSN 400) usa o SP010300
NCM_CONV_101 = ("854142", "854143", "85013220")

TEXTO_ISENCAO_PR = "PRODUTO ISENTO DE ICMS CONFORME ITEM 65, ANEXO V, RICMS-PR/2017 E CONVENIO ICMS 101/1997"      # da unidade do Paraná: trocado pelo de SP


# Tipos de operação da NF-e. tp: 1 saída / 0 entrada. fin: 1 normal, 2 complementar, 4 devolução, 5 crédito e 6 débito
# de IBS/CBS (NT 2025.002). ref: exige a chave da nota referenciada. Cada tipo tem variantes com CFOP dentro / fora de SP
# (CFOP vazio = informar na nota). Padrões a validar com a contabilidade; editáveis em Configuração fiscal > NF-e.
def _v(rotulo, dentro, fora, **k):
    return {"rotulo": rotulo, "dentro": dentro, "fora": fora, **k}

OPERACOES_NFE = {
    "venda": {"nome": "Venda", "natureza": "Venda de Mercadorias / Produtos", "tp": 1, "fin": 1, "ref": False,
              "receita": True, "variantes": [_v("Mercadoria de terceiros", "5102", "6102"), _v("Consumidor final não contribuinte", "5102", "6108")]},
    "compra": {"nome": "Compra", "natureza": "Compra de mercadorias", "tp": 0, "fin": 1, "ref": False,
               "variantes": [_v("Para comercialização", "1102", "2102"), _v("Uso e consumo", "1556", "2556"), _v("Ativo imobilizado", "1551", "2551")]},
    "remessa": {"nome": "Remessa", "natureza": "Remessa de mercadorias", "tp": 1, "fin": 1, "ref": False,
                "variantes": [_v("Doação / brinde", "5910", "6910"), _v("Conserto", "5915", "6915"), _v("Industrialização", "5901", "6901"),
                              _v("Demonstração", "5912", "6912")]},
    "retorno": {"nome": "Retorno", "natureza": "Retorno de mercadorias", "tp": 1, "fin": 1, "ref": True,
                "variantes": [_v("Conserto", "5916", "6916"), _v("Consignação", "5918", "6918"), _v("Industrialização", "5902", "6902"),
                              _v("Feira (entrada)", "1914", "2914", tp=0)]},
    "complementar": {"nome": "Complementar", "natureza": "Nota complementar", "tp": 1, "fin": 2, "ref": True,
                     "variantes": [_v("ICMS / ICMS-ST / IPI / frete / valor (CFOP da nota original)", "", "")]},
    "debito_ibscbs": {"nome": "Nota de débito de IBS/CBS", "natureza": "Nota de débito de IBS/CBS", "tp": 1, "fin": 6, "ref": True,
                      "variantes": [_v("Conforme a nota original", "", "")]},
    "credito_ibscbs": {"nome": "Nota de crédito de IBS/CBS", "natureza": "Nota de crédito de IBS/CBS", "tp": 1, "fin": 5, "ref": True,
                       "variantes": [_v("Conforme a nota original", "", "")]},
    "devolucao_venda": {"nome": "Devolução de venda", "natureza": "Devolução de venda", "tp": 0, "fin": 4, "ref": True,
                        "variantes": [_v("Devolução de venda", "1202", "2202")]},
    "devolucao_compra": {"nome": "Devolução de compra", "natureza": "Devolução de compra", "tp": 1, "fin": 4, "ref": True,
                         "variantes": [_v("Devolução de compra", "5202", "6202")]},
    "venda_consignada": {"nome": "Venda consignada", "natureza": "Venda consignada", "tp": 1, "fin": 1, "ref": False,
                         "variantes": [_v("Remessa em consignação", "5917", "6917"), _v("Venda da mercadoria consignada", "5115", "6115", ref=True, receita=True)]},
    "venda_industrializacao": {"nome": "Venda de industrialização", "natureza": "Venda de produção do estabelecimento", "tp": 1, "fin": 1, "ref": False,
                               "receita": True, "variantes": [_v("Produção do estabelecimento", "5101", "6101")]},
    "entrega_futura": {"nome": "Venda para entrega futura", "natureza": "Venda para entrega futura", "tp": 1, "fin": 1, "ref": False,
                       "variantes": [_v("Faturamento (simples faturamento)", "5922", "6922", receita=True), _v("Remessa da mercadoria", "5117", "6117", ref=True)]},
    "suframa": {"nome": "Venda Suframa", "natureza": "Venda para Zona Franca de Manaus / ALC", "tp": 1, "fin": 1, "ref": False,
                "receita": True, "variantes": [_v("Zona Franca / Área de Livre Comércio", "", "6110")]},
    "venda_ordem": {"nome": "Venda à ordem", "natureza": "Venda à ordem", "tp": 1, "fin": 1, "ref": False,
                    "variantes": [_v("Remessa por conta e ordem", "5923", "6923", ref=True), _v("Venda ao adquirente originário", "5119", "6119", receita=True)]},
}

FINALIDADES = {1: "Normal", 2: "Complementar", 4: "Devolução", 5: "Crédito IBS/CBS", 6: "Débito IBS/CBS"}

CATEGORIAS_VENDA = ("ELETRICA", "MODULOS", "ESTRUTURA")      # categorias do estoque que aparecem na lista da NF-e

CENTRO_VENDA = "Venda de mercadorias (NF-e)"


def operacoes_nfe(cfg) -> dict:
    """Tipos de operação com as alterações gravadas na empresa (natureza e CFOPs)."""
    import copy
    ops = copy.deepcopy(OPERACOES_NFE)
    for k, o in (cfg.get("nfe_operacoes") or {}).items():
        if k in ops:
            if o.get("natureza"):
                ops[k]["natureza"] = o["natureza"]
            for i, v in enumerate(o.get("variantes") or []):
                if i < len(ops[k]["variantes"]):
                    ops[k]["variantes"][i].update({c: so_digitos(v.get(c))[:4] for c in ("dentro", "fora") if c in v})
    return ops


def operacao_da_nota(nota, cfg):
    s = nota.get("servico") or {}
    ops = operacoes_nfe(cfg)
    op = ops.get(s.get("operacao") or "venda") or ops["venda"]
    vs = op["variantes"]
    vi = int(num(s.get("variante")))
    v = vs[vi] if 0 <= vi < len(vs) else vs[0]
    return {**op, **v, "tp": v.get("tp", op["tp"]), "ref": v.get("ref", op["ref"]), "chave": s.get("operacao") or "venda"}


# texto obrigatório na NF-e de empresa do Simples Nacional (LC 123/2006 e Resolução CGSN 140/2018)
TEXTO_SIMPLES = "DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL. NAO GERA DIREITO A CREDITO FISCAL DE IPI."

MODELO_NFE_LUMERIS = {"empresa": "LUMERIS", "tipo": "NFE", "nome": "Venda de kit gerador fotovoltaico (Simples Nacional)", "dados": {
    "natureza": "Venda de Mercadorias / Produtos", "serie": "1", "cod_produto": "KITGE7", "descricao": "KIT GERADOR FOTOVOLTAICO",
    "ncm": "85013220", "cfop_dentro": "5102", "cfop_fora": "6102", "origem": "2", "cst": "400", "un": "QT", "aliq_icms": 0,
    "frete_mod": "9", "info_legal": TEXTO_SIMPLES, "operacao": "venda", "variante": 0}}      # isenção: a emissão escreve pelo artigo

MODELOS_INICIAIS = [
    {"empresa": "ILUMINAR", "tipo": "NFE", "nome": "Venda de kit gerador fotovoltaico", "dados": {
        "natureza": "Venda de Mercadorias / Produtos", "serie": "1", "cod_produto": "KITGE7", "descricao": "KIT GERADOR FOTOVOLTAICO",
        "ncm": "85013220", "cfop_dentro": "5102", "cfop_fora": "6102", "origem": "2", "cst": "40", "un": "QT", "aliq_icms": 0,
        "frete_mod": "9", "info_legal": "", "operacao": "venda", "variante": 0}},
    {"empresa": "ILUMINAR", "tipo": "NFSE", "nome": "Instalação e manutenção elétrica (Prefeitura de Sorocaba)", "dados": {
        "servico_nome": "INSTALACAO E MANUTENCAO ELETRICA", "cod_trib": "14.01.01.044", "nbs": "1.2002.90.00", "serie": "00001",
        "descricao": "SERVIÇO DE INSTALAÇÃO E MANUTENÇÃO DE SISTEMA FOTOVOLTAICO", "desc_cliente": False,
        "local_prestacao": "tomador", "incidencia_municipio": "Sorocaba", "incidencia_cod": "3552205",
        "trib_iss": "Operação tributável", "aliq_iss": 5.0, "iss_retido": False, "pis_pct": 1.65, "cofins_pct": 7.6,
        "retencao_desc": "PIS/COFINS/CSLL não retidos", "ibs_cst": "000", "cclasstrib": "000001", "ind_operacao": "050102",
        "ibs_pct": 0.1, "cbs_pct": 0.9, "base_ibs_cbs": "liquida"}},
    {"empresa": "LUMERIS", "tipo": "NFSE", "nome": "Instalação e manutenção elétrica (Portal Nacional)", "dados": {
        "servico_nome": "INSTALACAO E MANUTENCAO ELETRICA", "cod_trib": "14.01.01.044", "nbs": "1.2002.90.00", "serie": "70000",
        "descricao": "Serviço de Instalação e Manutenção de Sistemas Fotovoltaicos", "desc_cliente": True,
        "local_prestacao": "tomador", "incidencia_municipio": "Sorocaba", "incidencia_cod": "3552205",
        "trib_iss": "Operação tributável", "aliq_iss": 0.0, "iss_retido": False, "pis_pct": 0.0, "cofins_pct": 0.0,
        "retencao_desc": "PIS/COFINS/CSLL não retidos", "ibs_cst": "000", "cclasstrib": "000001", "ind_operacao": "050102",
        "ibs_pct": 0.1, "cbs_pct": 0.9, "base_ibs_cbs": "cheia"}},
    MODELO_NFE_LUMERIS,
]


# cadastro das empresas pelas notas emitidas e pelo cartão CNPJ: só preenche o que estiver vazio na Configuração fiscal
CADASTRO_REV = 3          # suba quando mudar CADASTRO_NOTAS, para completar também quem já abriu a versão anterior

CADASTRO_NOTAS = {
    "ILUMINAR": {"razao": "ILUMINAR ENGENHARIA SOROCABA LTDA", "fantasia": "ILUMINAR ENGENHARIA", "cnae": "3321000",
                 "cnpj": "45563388000177", "ie": "798647982119", "im": "401888",
                 "cep": "18075000", "logradouro": "Rua Atanazio Soares", "numero": "1684", "bairro": "Vila Olímpia",
                 "telefone": "(15) 3327-3598", "email": "iluminar.sorocaba@gmail.com", "nfse_cod_servico": "14.01.01.044",
                 "nfse_cod_trib_nacional": "14.01.01.044", "nfse_descricao": "SERVIÇO DE INSTALAÇÃO E MANUTENÇÃO DE SISTEMA FOTOVOLTAICO"},
    "LUMERIS": {"razao": "LUMERIS ENGENHARIA LTDA", "cnae": "3321000", "cnpj": "59320089000116", "ie": "160536690113", "cep": "18075000",
                "logradouro": "Rua Atanazio Soares", "numero": "1693", "complemento": "CASA 1695", "bairro": "Vila Olímpia",
                "email": "bhmassessoria@gmail.com", "telefone": "(15) 3224-3552", "nfse_cod_trib_nacional": "14.01.01.044",
                "nfse_descricao": "Serviço de Instalação e Manutenção de Sistemas Fotovoltaicos"},
}


def _agora():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _js(v):
    return json.dumps(v, ensure_ascii=False) if v is not None else None


def _jl(v, padrao=None):
    try:
        return json.loads(v) if v else padrao
    except ValueError:
        return padrao


def so_digitos(v) -> str:
    return re.sub(r"\D", "", str(v or ""))


# ------------------------------------------------------------------ validações de documento
def cnpj_ok(v) -> bool:
    d = so_digitos(v)
    if len(d) != 14 or len(set(d)) == 1:
        return False
    def dv(base, pesos):
        s = sum(int(a) * b for a, b in zip(base, pesos)) % 11
        return "0" if s < 2 else str(11 - s)
    p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    return d[12] == dv(d[:12], p1) and d[13] == dv(d[:13], [6] + p1)


def cpf_ok(v) -> bool:
    d = so_digitos(v)
    if len(d) != 11 or len(set(d)) == 1:
        return False
    for n in (9, 10):
        s = sum(int(d[i]) * (n + 1 - i) for i in range(n)) % 11
        if d[n] != str(0 if s < 2 else 11 - s):
            return False
    return True


def doc_ok(v) -> bool:
    d = so_digitos(v)
    return cnpj_ok(d) if len(d) == 14 else cpf_ok(d) if len(d) == 11 else False


def pendencias_empresa(cfg, servico) -> list:
    """O que falta no cadastro da empresa para emitir aquele tipo de nota."""
    faltam = []
    obrig = {"razao": "Razão social", "cnpj": "CNPJ", "logradouro": "Endereço", "numero": "Número", "bairro": "Bairro",
             "cep": "CEP", "cod_municipio": "Código IBGE do município", "uf": "UF"}
    if servico == "nfse":                    # no Portal Nacional a nota sai sem inscrição municipal
        obrig.update({"im": "Inscrição municipal", "nfse_cod_servico": "Código do serviço (item da LC 116)"}
                     if cfg.get("nfse_padrao") == "municipal" else {"nfse_cod_trib_nacional": "Código de tributação nacional"})
    if servico == "nfe":
        obrig.update({"ie": "Inscrição estadual", "cnae": "CNAE", "nfe_natureza": "Natureza da operação"})
    for k, rot in obrig.items():
        if not str(cfg.get(k) or "").strip():
            faltam.append(rot)
    return faltam


# ------------------------------------------------------------------ produtos do estoque na NF-e
def _cat(s):
    import unicodedata
    return unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().strip().upper()


def _fiscal_produto(d):
    """NCM, unidade e origem valem para as duas empresas; CST/CSOSN e alíquota são por empresa (regime normal x Simples).
    Os dados antigos (cst/aliq_icms no topo) são da Iluminar."""
    if not d:
        return None
    emp = dict(d.get("empresas") or {})
    if d.get("cst"):
        emp.setdefault("ILUMINAR", {"cst": d.get("cst"), "aliq_icms": d.get("aliq_icms")})
    return {"ncm": d.get("ncm"), "un": d.get("un"), "origem": d.get("origem"), "empresas": emp,
            "cst": d.get("cst"), "aliq_icms": d.get("aliq_icms")}


# ------------------------------------------------------------------ cálculo dos valores
def _reforma(a, cbs, ibs, sn_cbs=0.0, sn_ibs=0.0) -> dict:
    """Campos da reforma gravados nos valores da nota. A partir de 2027, com IBS/CBS cobrados (regime regular), o
    imposto vai POR FORA do preço: o cliente paga valor + CBS + IBS (decisão de 19/11/2026: o valor digitado é o líquido)."""
    return {"cbs_pct": a["cbs"], "ibs_pct": a["ibs"], "ibs_cbs_ano": a["ano"], "ibs_cbs_teste": a["teste"],
            "ibs_cbs_cobrado": a["cobrado"], "cbs_provisoria": a["provisoria"] and (a["cobrado"] or a["simples_das"]),
            "ibs_cbs_por_fora": round(cbs + ibs, 2) if a["cobrado"] else 0.0,
            **({"sn_cbs": round(sn_cbs, 2), "sn_ibs": round(sn_ibs, 2)} if a["simples_das"] else {})}


def calcular(nota, cfg, data=None) -> dict:
    """Valores da nota pelas hipóteses da empresa, no ano de `data` (padrão: hoje). NFS-e: ISS, retenções federais
    (Lucro Real com tomador PJ), CBS/IBS. NF-e: totais de produtos, ICMS pelo CST/CSOSN e alíquota, CBS/IBS.
    2026: CBS/IBS só destacados (teste). 2027+: regime regular soma CBS/IBS ao total (por fora); Simples no DAS guarda
    a composição do DAS em sn_cbs/sn_ibs e não destaca CBS/IBS (cbs = ibs = 0: o imposto já está no DAS)."""
    r2 = lambda v: round(v + 0.0, 2)          # noqa: E731
    a = aliquotas_ibs_cbs(cfg, data)
    if nota.get("tipo") == "NFE":
        itens = nota.get("itens") or []
        prod = sum(num(i.get("qtd")) * num(i.get("v_unit")) for i in itens)
        icms = 0.0
        for i in itens:
            base = num(i.get("qtd")) * num(i.get("v_unit"))
            if str(i.get("cst") or "") in ("00", "20", "90", "101", "201", "900"):
                icms += base * num(i.get("aliq_icms")) / 100
        s = nota.get("servico") or {}
        pega = lambda k, k2=None: nota.get(k) if nota.get(k) not in (None, "") else s.get(k2 or k)      # noqa: E731
        frete, desc, outras = num(pega("frete")), num(pega("desconto", "desconto_nfe")), num(pega("outras"))
        pad = None
        if itens:
            from .fiscal_produtos import padrao_pis_cofins          # import tardio: fiscal_produtos importa este módulo
            pad = padrao_pis_cofins(cfg)
        _, xs = itens_nfe(itens, frete, desc, cfg, data, pad, destino_nfe(nota, cfg))
        if str(cfg.get("crt") or "") != "1":
            icms = sum(x["icms"] for x in xs)          # o mesmo do XML: base com frete rateado e sem desconto (23/11/2026)
        cbs, ibs = sum(x["cbs"] for x in xs), sum(x["ibs_uf"] + x["ibs_mun"] for x in xs)
        rf = _reforma(a, cbs, ibs, sum(x["sn_cbs"] for x in xs), sum(x["sn_ibs"] for x in xs))
        vnf = r2(prod + frete + outras - desc)
        dif = [x["difal"] for x in xs if x["difal"]]
        if dif:
            rf.update(difal=r2(sum(d["vICMSUFDest"] for d in dif)), difal_fcp=r2(sum(d["vFCPUFDest"] for d in dif)))
        return {"total_produtos": r2(prod), "frete": r2(frete), "desconto": r2(desc), "outras": r2(outras), "icms": r2(icms),
                "base_ibs_cbs": r2(sum(x["base_ibs_cbs"] for x in xs)), "cbs": r2(cbs), "ibs": r2(ibs), **rf,
                "vnf": vnf, "total": r2(vnf + rf["ibs_cbs_por_fora"]),
                "parcelas": r2(sum(num(p.get("valor")) for p in (s.get("parcelas") or [])))}
    s = nota.get("servico") or {}
    fz = s.get("fiscal") or {}                # dados fiscais do modelo, copiados para a nota
    valor, ded, desc = num(s.get("valor")), num(s.get("deducoes")), num(s.get("desconto"))
    base = max(valor - ded - desc, 0)
    aliq = (num(s.get("aliq_iss")) if s.get("aliq_iss") not in (None, "") else
            num(fz.get("aliq_iss")) if fz.get("aliq_iss") not in (None, "") else num(cfg.get("nfse_aliq_iss")))
    iss = r2(base * aliq / 100)
    # retenções: PIS/COFINS deixam de existir em 2027 (fica CSLL, IRRF e INSS)
    ret = {k: r2(valor * num(pct) / 100) for k, pct in (s.get("retencoes") or {}).items()
           if pct not in (None, "", 0, "0") and (a["pis_cofins"] or k not in ("pis", "cofins"))}
    if fz:                                    # PIS/COFINS de apuração própria e base do IBS/CBS como saem na NFS-e
        pis = r2(base * num(fz.get("pis_pct")) / 100) if a["pis_cofins"] else 0.0
        cofins = r2(base * num(fz.get("cofins_pct")) / 100) if a["pis_cofins"] else 0.0
        excl = r2(iss + pis + cofins) if fz.get("base_ibs_cbs") == "liquida" else 0.0
        base_ibs = r2(base - excl)
        if a["teste"]:                        # 2026: % do modelo (ou da empresa), como sempre
            pct_cbs = num(fz.get("cbs_pct")) if fz.get("cbs_pct") not in (None, "") else num(cfg.get("cbs_pct"))
            pct_ibs = num(fz.get("ibs_pct")) if fz.get("ibs_pct") not in (None, "") else num(cfg.get("ibs_pct"))
        else:
            pct_cbs, pct_ibs = (0.0, 0.0) if a["simples_das"] else (a["cbs"], a["ibs"])
        cbs, ibs = r2(base_ibs * pct_cbs / 100), r2(base_ibs * pct_ibs / 100)
        rf = _reforma(a, cbs, ibs, base_ibs * a.get("sn_cbs", 0) / 100, base_ibs * a.get("sn_ibs", 0) / 100)
        retido = fz.get("iss_retido") if s.get("iss_retido") is None else s.get("iss_retido")
        iss_ret = iss if retido else 0.0
        return {"valor_servicos": r2(valor), "deducoes": r2(ded), "desconto": r2(desc), "base_iss": r2(base), "aliq_iss": aliq,
                "iss": iss, "iss_retido": r2(iss_ret), "retencoes": ret, "total_retencoes": r2(sum(ret.values()) + iss_ret),
                "pis_proprio": pis, "cofins_proprio": cofins, "exclusoes_ibs_cbs": excl, "base_ibs_cbs": base_ibs,
                "cbs": cbs, "ibs": ibs, **rf, "cbs_pct": pct_cbs, "ibs_pct": pct_ibs,
                "liquido": r2(valor - desc - sum(ret.values()) - iss_ret + rf["ibs_cbs_por_fora"]),
                "total": r2(valor + rf["ibs_cbs_por_fora"])}
    iss_ret = iss if s.get("iss_retido") else 0.0
    if a["teste"]:
        cbs, ibs = base * num(cfg.get("cbs_pct")) / 100, base * num(cfg.get("ibs_pct")) / 100
    else:
        cbs, ibs = (0.0, 0.0) if a["simples_das"] else (base * a["cbs"] / 100, base * a["ibs"] / 100)
    rf = _reforma(a, r2(cbs), r2(ibs), base * a.get("sn_cbs", 0) / 100, base * a.get("sn_ibs", 0) / 100)
    return {"valor_servicos": r2(valor), "deducoes": r2(ded), "desconto": r2(desc), "base_iss": r2(base), "aliq_iss": aliq,
            "iss": r2(iss), "iss_retido": r2(iss_ret), "retencoes": ret, "total_retencoes": r2(sum(ret.values()) + iss_ret),
            "cbs": r2(cbs), "ibs": r2(ibs), **rf, "liquido": r2(valor - desc - sum(ret.values()) - iss_ret + rf["ibs_cbs_por_fora"]),
            "total": r2(valor + rf["ibs_cbs_por_fora"])}
