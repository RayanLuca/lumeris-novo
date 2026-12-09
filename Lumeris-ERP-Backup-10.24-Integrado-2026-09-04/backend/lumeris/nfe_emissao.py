"""Emissão de NF-e (modelo 55, leiaute 4.00) direto na SEFAZ-SP, com o certificado A1 da empresa.

Fluxo: reserva o número (série/próximo da Configuração fiscal, sem repetir) -> monta o XML -> assina infNFe (XMLDSig
RSA-SHA1, padrão NF-e) -> envia o lote síncrono (NFeAutorizacao4) -> lê o protocolo (ou consulta o recibo) -> guarda o
XML autorizado (nfeProc) na pasta dados/fiscal/emitidas. Cancelamento: evento 110111 na SEFAZ-SP. Consulta: consSitNFe.

Cobre: regime normal (CST 00, 40, 41, 50) e Simples Nacional (CSOSN 101, 102, 103, 300, 400), PIS/COFINS pela
configuração da empresa, frete, desconto, parcelas (cobr/dup), nota referenciada e devolução. O que ainda não cobre
(ICMS-ST, IPI, nota complementar e notas de débito/crédito de IBS/CBS) é recusado com aviso, para emitir no site.
Antes de ligar em produção: emitir em HOMOLOGAÇÃO e conferir o XML contra os esquemas oficiais (PL_009).
"""
from __future__ import annotations

import datetime as dt
import random
import re
import time
from pathlib import Path

from . import db, sefaz
from .util import num

NS = sefaz.NS
VERSAO_APP = "Lumeris-ERP"
NOME_HOMOLOGACAO = "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL"
CST_NORMAL = {"00", "40", "41", "50", "60"}
CSOSN = {"101", "102", "103", "300", "400", "500"}


# ------------------------------------------------------------------ utilidades
def esc(t) -> str:
    return (str(t or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
            .replace("\n", " ").strip())


def dig(v) -> str:
    return re.sub(r"\D", "", str(v or ""))


def v2(v) -> str:
    return f"{num(v):.2f}"


def v4(v) -> str:
    return f"{num(v):.4f}"


def tag(nome, valor, obrig=True, tam=None):
    if valor in (None, "") and not obrig:
        return ""
    t = esc(valor)
    if tam:
        t = t[:tam]
    return f"<{nome}>{t}</{nome}>"


def dv_chave(chave43: str) -> str:
    """Dígito verificador da chave de acesso (módulo 11, pesos 2 a 9 da direita para a esquerda)."""
    soma, peso = 0, 2
    for c in reversed(chave43):
        soma += int(c) * peso
        peso = 2 if peso == 9 else peso + 1
    r = soma % 11
    return "0" if r < 2 else str(11 - r)


def montar_chave(cuf, data: dt.date, cnpj, modelo, serie, numero, tp_emis, cnf) -> str:
    base = f"{cuf}{data:%y%m}{dig(cnpj):0>14}{modelo}{int(serie):03d}{int(numero):09d}{tp_emis}{int(cnf):08d}"
    return base + dv_chave(base)


def _agora_iso():
    return dt.datetime.now().astimezone().replace(microsecond=0).isoformat()


# ------------------------------------------------------------------ numeração
def reservar_numero(con, n, cfg_chave="nfe_proximo", serie_chave="nfe_serie"):
    """Número da nota: reaproveita o já reservado para esta nota (reenvio depois de rejeição) ou pega o próximo da
    empresa e avança, numa transação só (duas emissões ao mesmo tempo nunca pegam o mesmo número)."""
    from . import fiscal
    s = n.get("servico") or {}
    if s.get("numero_reservado"):
        return int(s["numero_reservado"]), str(s.get("serie_reservada") or "1")
    with db.transacao_imediata(con):
        r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", (n["empresa"],)).fetchone()
        dados = fiscal._jl(r["dados"], {}) if r else {}
        cfg = {**fiscal.empresa_cfg(con, n["empresa"]), **dados}
        prox = int(num(cfg.get(cfg_chave)))
        if prox <= 0:
            raise ValueError(f"Informe o próximo número em Configuração fiscal › {'NF-e' if cfg_chave.startswith('nfe') else 'NFS-e'} "
                             "(o número seguinte ao da última nota emitida no site).")
        serie = str(cfg.get(serie_chave) or "1")
        dados[cfg_chave] = str(prox + 1)
        con.execute("INSERT INTO fiscal_empresas (empresa, dados, atualizado_em) VALUES (?,?,?) ON CONFLICT(empresa) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
                    (n["empresa"], fiscal._js({**cfg, **dados}), fiscal._agora()))
        srv = {**s, "numero_reservado": prox, "serie_reservada": serie}
        con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", (fiscal._js(srv), n["id"]))
    n["servico"] = srv
    return prox, serie


# ------------------------------------------------------------------ XML
def p_cred_sn(item, cfg) -> float:
    """% de crédito de ICMS do Simples (CSOSN 101): o do item, senão o da empresa (Configuração fiscal > NF-e)."""
    return num(item.get("p_cred_sn")) or num((cfg or {}).get("nfe_p_cred_sn"))


def textos_isencao(itens) -> list:
    """Textos legais dos itens isentos (CST 40 / CSOSN 400), pelo cBenef do item ou pelo NCM do Convênio 101/97."""
    from .fiscal_regras import NCM_CONV_101, TEXTOS_BENEFICIO
    out = []
    for i in itens:
        if dig(i.get("cst")) not in ("40", "400"):
            continue
        cb = str(i.get("cbenef") or "").strip().upper() or ("SP010300" if dig(i.get("ncm")).startswith(NCM_CONV_101) else "")
        t = TEXTOS_BENEFICIO.get(cb)
        if t and t not in out:
            out.append(t)
    return out


def texto_credito_sn(valor, pct) -> str:
    """Texto obrigatório quando a nota do Simples permite o crédito (LC 123/2006, art. 23)."""
    return (f"PERMITE O APROVEITAMENTO DO CREDITO DE ICMS NO VALOR DE R$ {valor:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
            + f"; CORRESPONDENTE A ALIQUOTA DE {pct:.2f}".replace(".", ",") + "%, NOS TERMOS DO ART. 23 DA LEI COMPLEMENTAR 123/2006.")


def _st_retido(item, contribuinte) -> str:
    """ST já retido na compra (CST 60 / CSOSN 500). Para cliente contribuinte a SEFAZ exige o grupo (rejeição 938):
    valores do item se vierem, senão zero (17/11/2026)."""
    if not contribuinte:
        return ""
    return (f"<vBCSTRet>{v2(item.get('v_bc_st_ret'))}</vBCSTRet><pST>{v4(item.get('p_st'))}</pST>"
            f"<vICMSSubstituto>{v2(item.get('v_icms_substituto'))}</vICMSSubstituto><vICMSSTRet>{v2(item.get('v_icms_st_ret'))}</vICMSSTRet>")


def _icms(item, simples, cfg=None, contribuinte=False, base=None):
    """base = base do ICMS próprio do item (produto + frete rateado − desconto, de fiscal_regras.itens_nfe)."""
    cst, orig = dig(item.get("cst")), dig(item.get("origem")) or "0"
    if base is None:
        base = num(item.get("qtd")) * num(item.get("v_unit"))
    if simples:
        if cst not in CSOSN:
            raise ValueError(f'CSOSN {cst} não é emitido automaticamente (use 101, 102, 103, 300 ou 400) — emita esta nota no site.')
        if cst == "101":
            p = p_cred_sn(item, cfg)
            if p <= 0:
                raise ValueError("CSOSN 101: falta o % de crédito do Simples (Configuração fiscal > NF-e da Lumeris).")
            return (f"<ICMSSN101><orig>{orig}</orig><CSOSN>101</CSOSN><pCredSN>{v4(p)}</pCredSN>"
                    f"<vCredICMSSN>{v2(base * p / 100)}</vCredICMSSN></ICMSSN101>"), 0.0, 0.0
        if cst == "500":           # ICMS já cobrado antes por substituição tributária (17/11/2026)
            return f"<ICMSSN500><orig>{orig}</orig><CSOSN>500</CSOSN>{_st_retido(item, contribuinte)}</ICMSSN500>", 0.0, 0.0
        return f"<ICMSSN102><orig>{orig}</orig><CSOSN>{cst}</CSOSN></ICMSSN102>", 0.0, 0.0
    if cst not in CST_NORMAL:
        raise ValueError(f"CST {cst} não é emitido automaticamente (use 00, 40, 41, 50 ou 60) — emita esta nota no site.")
    if cst == "60":                # ICMS cobrado anteriormente por substituição tributária (17/11/2026)
        return f"<ICMS60><orig>{orig}</orig><CST>60</CST>{_st_retido(item, contribuinte)}</ICMS60>", 0.0, 0.0
    if cst == "00":
        p = num(item.get("aliq_icms"))
        v = round(base * p / 100, 2)
        return (f"<ICMS00><orig>{orig}</orig><CST>00</CST><modBC>3</modBC><vBC>{v2(base)}</vBC><pICMS>{v4(p)}</pICMS>"
                f"<vICMS>{v2(v)}</vICMS></ICMS00>"), base, v
    return f"<ICMS40><orig>{orig}</orig><CST>{cst}</CST></ICMS40>", 0.0, 0.0


def _pis_cofins(nome, base, cst, aliq):
    cst = dig(cst) or "49"
    if cst in ("01", "02"):
        v = round(base * aliq / 100, 2)
        return (f"<{nome}><{nome}Aliq><CST>{cst}</CST><vBC>{v2(base)}</vBC><p{nome}>{v4(aliq)}</p{nome}><v{nome}>{v2(v)}</v{nome}>"
                f"</{nome}Aliq></{nome}>"), v
    if cst in ("04", "05", "06", "07", "08", "09"):
        return f"<{nome}><{nome}NT><CST>{cst}</CST></{nome}NT></{nome}>", 0.0
    v = round(base * aliq / 100, 2)
    return (f"<{nome}><{nome}Outr><CST>{cst}</CST><vBC>{v2(base if aliq else 0)}</vBC><p{nome}>{v4(aliq)}</p{nome}>"
            f"<v{nome}>{v2(v)}</v{nome}></{nome}Outr></{nome}>"), v


# ------------------------------------------------------------------ IBS / CBS (reforma tributária, NT 2025.002)
# Alíquotas pelo ano da nota (fiscal_regras.aliquotas_ibs_cbs): 2026 teste (CBS 0,9% + IBS estadual 0,1%, fora do vNF);
# 2027–2028 CBS da Resolução do Senado + IBS 0,05% estadual e 0,05% municipal, cobrados por fora (vItem/vNFTot somam).
# Regime normal (CRT 3) precisa do grupo em todo item (rejeição 1115). Simples (CRT 1) a partir de 2027 (NT 2026.005):
# sem regime regular -> só CST/cClassTrib + gTribSN (composição do DAS), com cAtivSN no produto; com regime regular
# ("por fora") -> gIBSCBS completo e tpRegimeIBSCBS = 1 no emitente.
def _ibscbs(item, a, x):
    cst = dig(item.get("ibs_cst")) or "000"                     # 000 = tributação integral
    ctrib = dig(item.get("cclasstrib")) or "000001"
    if a["simples_das"]:
        sn = ((f"<gIBSSN><pIBSSN>{v4(a['sn_ibs'])}</pIBSSN><vIBSSN>{v2(x['sn_ibs'])}</vIBSSN></gIBSSN>" if a["sn_ibs"] else "")
              + f"<gCBSSN><pCBSSN>{v4(a['sn_cbs'])}</pCBSSN><vCBSSN>{v2(x['sn_cbs'])}</vCBSSN></gCBSSN>")
        return f"<IBSCBS><CST>{cst}</CST><cClassTrib>{ctrib}</cClassTrib><gTribSN>{sn}</gTribSN></IBSCBS>"
    return (f"<IBSCBS><CST>{cst}</CST><cClassTrib>{ctrib}</cClassTrib><gIBSCBS><vBC>{v2(x['base_ibs_cbs'])}</vBC>"
            f"<gIBSUF><pIBSUF>{v4(a['ibs_uf'])}</pIBSUF><vIBSUF>{v2(x['ibs_uf'])}</vIBSUF></gIBSUF>"
            f"<gIBSMun><pIBSMun>{v4(a['ibs_mun'])}</pIBSMun><vIBSMun>{v2(x['ibs_mun'])}</vIBSMun></gIBSMun>"
            f"<vIBS>{v2(x['ibs_uf'] + x['ibs_mun'])}</vIBS>"
            f"<gCBS><pCBS>{v4(a['cbs'])}</pCBS><vCBS>{v2(x['cbs'])}</vCBS></gCBS></gIBSCBS></IBSCBS>")


def _ibscbs_tot(tot, a):
    z = "0.00"
    if a["simples_das"]:
        return (f"<IBSCBSTot><vBCIBSCBS>{v2(tot.get('bc_ibscbs', 0))}</vBCIBSCBS>"
                f"<gTribSN><vIBSSN>{v2(tot.get('sn_ibs', 0))}</vIBSSN><vCBSSN>{v2(tot.get('sn_cbs', 0))}</vCBSSN></gTribSN></IBSCBSTot>")
    ibs = tot.get("ibsuf", 0) + tot.get("ibsmun", 0)
    return (f"<IBSCBSTot><vBCIBSCBS>{v2(tot.get('bc_ibscbs', 0))}</vBCIBSCBS>"
            f"<gIBS><gIBSUF><vDif>{z}</vDif><vDevTrib>{z}</vDevTrib><vIBSUF>{v2(tot.get('ibsuf', 0))}</vIBSUF></gIBSUF>"
            f"<gIBSMun><vDif>{z}</vDif><vDevTrib>{z}</vDevTrib><vIBSMun>{v2(tot.get('ibsmun', 0))}</vIBSMun></gIBSMun>"
            f"<vIBS>{v2(ibs)}</vIBS><vCredPres>{z}</vCredPres><vCredPresCondSus>{z}</vCredPresCondSus></gIBS>"
            f"<gCBS><vDif>{z}</vDif><vDevTrib>{z}</vDevTrib><vCBS>{v2(tot.get('cbs', 0))}</vCBS><vCredPres>{z}</vCredPres>"
            f"<vCredPresCondSus>{z}</vCredPresCondSus></gCBS></IBSCBSTot>")


def _endereco(prefixo, d, cod_mun_padrao=None):
    return (f"<{prefixo}>" + tag("xLgr", d.get("logradouro"), tam=60) + tag("nro", d.get("numero") or "SN", tam=60)
            + tag("xCpl", d.get("complemento"), obrig=False, tam=60) + tag("xBairro", d.get("bairro"), tam=60)
            + tag("cMun", dig(d.get("cod_municipio")) or cod_mun_padrao) + tag("xMun", d.get("municipio"), tam=60)
            + tag("UF", (d.get("uf") or "SP").upper()) + tag("CEP", dig(d.get("cep")), obrig=False)
            + "<cPais>1058</cPais><xPais>BRASIL</xPais>" + tag("fone", dig(d.get("telefone")), obrig=False)
            + f"</{prefixo}>")


def contingencia(cfg):
    """Contingência SVC-AN ligada na empresa? {"ativa", "motivo", "desde"} (Configuração fiscal › NF-e)."""
    c = cfg.get("nfe_contingencia") or {}
    return c if c.get("ativa") and len(str(c.get("motivo") or "").strip()) >= 15 and c.get("desde") else None


def montar(con, n, cfg, numero, serie, ambiente, agora=None, cnf=None, cont=None):
    """Devolve (chave, XML <NFe> sem assinatura) da nota `n` (registro de fiscal_notas). `cont` = contingência SVC-AN
    ({"motivo", "desde"}): tpEmis 6 na chave e no ide, com dhCont/xJust."""
    from . import fiscal
    agora = agora or dt.datetime.now().astimezone().replace(microsecond=0)
    op = fiscal.operacao_da_nota(n, cfg)
    if op["fin"] not in (1, 4):
        raise ValueError(f'"{op["nome"]}" ainda não é emitida automaticamente (nota complementar ou de débito/crédito de '
                         "IBS/CBS): emita no site da SEFAZ e use “Registrar emitida”.")
    s, t = n.get("servico") or {}, n.get("tomador") or {}
    simples = cfg.get("crt") == "1"
    tp_amb = sefaz._tp_amb(ambiente)
    cnf = cnf or f"{random.randint(1, 99999999):08d}"
    tp_emis = "6" if cont else "1"
    chave = montar_chave(sefaz.UF_SP, agora.date(), cfg["cnpj"], "55", serie, numero, tp_emis, cnf)
    cont_xml = ""
    if cont:
        desde = dt.datetime.fromisoformat(str(cont["desde"]))
        desde = (desde if desde.tzinfo else desde.astimezone()).replace(microsecond=0)
        cont_xml = f"<dhCont>{desde.isoformat()}</dhCont>" + tag("xJust", _sem_acento(cont["motivo"]).strip(), tam=256)
    doc_dest = dig(t.get("cpf_cnpj"))
    mesma_uf = (t.get("uf") or "SP").upper() == (cfg.get("uf") or "SP").upper()
    ind_ie = str(t.get("ind_ie") or "9")
    ind_final = "1" if ind_ie == "9" else "0"
    ref = dig(s.get("ref_chave"))

    ide = (f"<ide><cUF>{sefaz.UF_SP}</cUF><cNF>{cnf}</cNF>" + tag("natOp", s.get("natureza") or (s.get("fiscal") or {}).get("natureza") or op["natureza"], tam=60)
           + f"<mod>55</mod><serie>{int(serie)}</serie><nNF>{int(numero)}</nNF><dhEmi>{agora.isoformat()}</dhEmi>"
           + f"<tpNF>{op['tp']}</tpNF><idDest>{'1' if mesma_uf else '2'}</idDest><cMunFG>{dig(cfg.get('cod_municipio')) or '3552205'}</cMunFG>"
           + f"<tpImp>1</tpImp><tpEmis>{tp_emis}</tpEmis><cDV>{chave[-1]}</cDV><tpAmb>{tp_amb}</tpAmb><finNFe>{op['fin']}</finNFe>"
           + f"<indFinal>{ind_final}</indFinal><indPres>{dig((s.get('fiscal') or {}).get('ind_pres')) or '9'}</indPres>"
           + f"<indIntermed>0</indIntermed><procEmi>0</procEmi><verProc>{VERSAO_APP}</verProc>{cont_xml}"
           + (f"<NFref><refNFe>{ref}</refNFe></NFref>" if ref else "") + "</ide>")
    emit = ("<emit>" + tag("CNPJ", dig(cfg.get("cnpj"))) + tag("xNome", cfg.get("razao"), tam=60)
            + tag("xFant", cfg.get("fantasia"), obrig=False, tam=60) + _endereco("enderEmit", cfg, "3552205")
            + tag("IE", dig(cfg.get("ie"))) + f"<CRT>{cfg.get('crt') or '3'}</CRT>"
            # Simples com IBS/CBS por fora do DAS (regime regular), a partir de 2027 — NT 2026.005 (C21a)
            + ("<tpRegimeIBSCBS>1</tpRegimeIBSCBS>" if simples and cfg.get("ibs_cbs_por_fora") and agora.year >= 2027 else "")
            + "</emit>")
    nome_dest = NOME_HOMOLOGACAO if tp_amb == "2" else t.get("nome")
    dest = ("<dest>" + (tag("CNPJ", doc_dest) if len(doc_dest) == 14 else tag("CPF", doc_dest)) + tag("xNome", nome_dest, tam=60)
            + _endereco("enderDest", t) + f"<indIEDest>{ind_ie}</indIEDest>"
            + (tag("IE", dig(t.get("ie"))) if ind_ie == "1" else "") + tag("email", t.get("email"), obrig=False, tam=60) + "</dest>")

    itens = n.get("itens") or []
    frete, desc = num(s.get("frete")), num(s.get("desconto_nfe"))
    from . import fiscal_produtos, fiscal_regras
    pad = fiscal_produtos.padrao_pis_cofins(cfg)          # padrão da empresa; o item traz o da regra do produto, se houver
    # valores por item calculados uma vez só, iguais aos da tela (frete/desconto rateados, PIS/COFINS, base e IBS/CBS)
    # devolução (finNFe 4): o IBS/CBS é ESPELHO da nota de venda referenciada (NT 2026.005 item 2.4) — mesmas alíquotas
    # do ano da venda e o mesmo CST/cClassTrib dos itens, quando a venda foi feita pelo sistema
    data_ref, orig_itens = agora.date(), []
    if op["fin"] == 4 and ref:
        o = con.execute("SELECT data_emissao, itens, servico FROM fiscal_notas WHERE chave=?", (ref,)).fetchone()
        if o and o["data_emissao"]:
            data_ref = dt.date.fromisoformat(str(o["data_emissao"])[:10])
            orig_itens = fiscal._jl(o["itens"], [])
            ofz = (fiscal._jl(o["servico"], {}) or {}).get("fiscal") or {}
            s = {**s, "fiscal": {**ofz, **(s.get("fiscal") or {})}}
    if orig_itens:
        por_cod = {str(x.get("codigo") or x.get("item_id") or x.get("descricao")): x for x in orig_itens}
        itens = [{**i, **{c: v for c in ("ibs_cst", "cclasstrib", "cativ_sn")
                          if (v := (por_cod.get(str(i.get("codigo") or i.get("item_id") or i.get("descricao"))) or {}).get(c))
                          and not i.get(c)}} for i in itens]
    destino = {"uf": t.get("uf") or "SP", "ind_ie": ind_ie, "saida": op["tp"] == 1 and op["fin"] == 1}
    if fiscal_regras.tem_difal(cfg, destino) and not fiscal_regras.difal_uf(cfg, destino["uf"])["confirmada"]:
        raise ValueError(f"Venda a consumidor de {destino['uf'].upper()}: confirme a alíquota interna/FCP de {destino['uf'].upper()} em "
                         "Configuração fiscal › NF-e › DIFAL antes de emitir (o DIFAL vai na nota e se paga por GNRE).")
    a, calc = fiscal_regras.itens_nfe(itens, frete, desc, cfg, data_ref, pad, destino)
    com_ibscbs = not simples or not a["teste"]            # Simples: grupo IBS/CBS só a partir de 2027 (NT 2026.005)
    if simples and a["simples_das"] and a["sn_cbs"] <= 0:
        raise ValueError("Simples Nacional em 2027: preencha as alíquotas efetivas de CBS e IBS do DAS (contabilidade) em "
                         "Configuração fiscal › NF-e — a NF-e leva a composição do DAS (NT 2026.005).")
    dets, tot = [], {"bc": 0.0, "icms": 0.0, "prod": 0.0, "pis": 0.0, "cofins": 0.0, "frete": 0.0, "desc": 0.0}
    fz = s.get("fiscal") or {}                            # dados do modelo: CST/cClassTrib/cAtivSN padrão dos itens
    for k, i in enumerate(itens, 1):
        x = calc[k - 1]
        i = {**i, **{c: fz[c] for c in ("ibs_cst", "cclasstrib", "cativ_sn") if not i.get(c) and fz.get(c)}}
        vprod, vf, vd = x["vprod"], x["vf"], x["vd"]
        if simples and dig(i.get("cst")) == "101" and ind_ie == "9":
            i = {**i, "cst": "102"}       # SEFAZ rejeição 600: crédito do Simples só para contribuinte (17/11/2026)
        if ind_final == "0" and dig(i.get("cst")) in ("60", "500"):
            i = fiscal_produtos.com_st_retido(con, i)[0]      # ST retido da nota de compra (rejeição 938 exige o grupo)
        icms, bc, vicms = _icms(i, simples, cfg, contribuinte=ind_final == "0", base=x["bc_icms"])
        if simples and dig(i.get("cst")) == "101":
            pct = p_cred_sn(i, cfg)
            tot["cred_sn"] = tot.get("cred_sn", 0.0) + round(num(i.get("qtd")) * num(i.get("v_unit")) * pct / 100, 2)
            tot["pct_sn"] = pct
        base_pc = vprod - vd
        pis, vpis = _pis_cofins("PIS", base_pc, x["pis_cst"], x["pis_aliq"])          # 2027+: CST 08 zerado (extintos)
        cof, vcof = _pis_cofins("COFINS", base_pc, x["cofins_cst"], x["cofins_aliq"])
        un = (i.get("un") or "UN")[:6]
        gtin = dig(i.get("gtin")) if len(dig(i.get("gtin"))) in (8, 12, 13, 14) else "SEM GTIN"
        cest = dig(i.get("cest"))
        prod = ("<prod>" + tag("cProd", i.get("codigo") or i.get("item_id") or k, tam=60) + f"<cEAN>{gtin}</cEAN>"
                + tag("xProd", i.get("descricao"), tam=120) + tag("NCM", dig(i.get("ncm")))
                + (f"<CEST>{cest}</CEST>" if len(cest) == 7 else "")
                + (tag("cBenef", str(i.get("cbenef")).strip().upper()) if str(i.get("cbenef") or "").strip() else "")   # após CEST, antes do CFOP
                + tag("CFOP", dig(i.get("cfop")))
                + tag("uCom", un) + f"<qCom>{v4(i.get('qtd'))}</qCom><vUnCom>{num(i.get('v_unit')):.10f}</vUnCom><vProd>{v2(vprod)}</vProd>"
                + f"<cEANTrib>{gtin}</cEANTrib>" + tag("uTrib", un) + f"<qTrib>{v4(i.get('qtd'))}</qTrib><vUnTrib>{num(i.get('v_unit')):.10f}</vUnTrib>"
                + (f"<vFrete>{v2(vf)}</vFrete>" if vf else "") + (f"<vDesc>{v2(vd)}</vDesc>" if vd else "") + "<indTot>1</indTot>"
                + (f"<cAtivSN>{dig(i.get('cativ_sn') or cfg.get('sn_cativ')) or '01'}</cAtivSN>" if simples and com_ibscbs else "")
                + "</prod>")
        ibscbs = _ibscbs(i, a, x) if com_ibscbs else ""
        # 2027+: valor do item com o IBS/CBS por fora (vItem; NT 2025.002 regra VB01-10). 2026 não soma.
        v_item = round(vprod + vf - vd + (x["ibs_uf"] + x["ibs_mun"] + x["cbs"] if a["cobrado"] else 0), 2)
        dif = x["difal"]
        dif_xml = ""
        if dif:                                   # DIFAL (EC 87/2015): 100% para o destino desde 2019
            dif_xml = (f"<ICMSUFDest><vBCUFDest>{v2(dif['vBCUFDest'])}</vBCUFDest><vBCFCPUFDest>{v2(dif['vBCUFDest'])}</vBCFCPUFDest>"
                       f"<pFCPUFDest>{v4(dif['pFCPUFDest'])}</pFCPUFDest><pICMSUFDest>{v4(dif['pICMSUFDest'])}</pICMSUFDest>"
                       f"<pICMSInter>{num(dif['pICMSInter']):.2f}</pICMSInter><pICMSInterPart>100.0000</pICMSInterPart>"
                       f"<vFCPUFDest>{v2(dif['vFCPUFDest'])}</vFCPUFDest><vICMSUFDest>{v2(dif['vICMSUFDest'])}</vICMSUFDest>"
                       f"<vICMSUFRemet>0.00</vICMSUFRemet></ICMSUFDest>")
            tot["difal"] = tot.get("difal", 0.0) + dif["vICMSUFDest"]
            tot["difal_fcp"] = tot.get("difal_fcp", 0.0) + dif["vFCPUFDest"]
        dets.append(f'<det nItem="{k}">{prod}<imposto><ICMS>{icms}</ICMS>{pis}{cof}{dif_xml}{ibscbs}</imposto>'
                    + (f"<vItem>{v2(v_item)}</vItem>" if a["cobrado"] else "") + "</det>")
        for c, v in (("bc", bc), ("icms", vicms), ("prod", vprod), ("pis", vpis), ("cofins", vcof), ("frete", vf), ("desc", vd),
                     ("bc_ibscbs", x["base_ibs_cbs"]), ("ibsuf", x["ibs_uf"]), ("ibsmun", x["ibs_mun"]), ("cbs", x["cbs"]),
                     ("sn_ibs", x["sn_ibs"]), ("sn_cbs", x["sn_cbs"]), ("vitem", v_item)):
            tot[c] = tot.get(c, 0.0) + v
    vnf = round(tot["prod"] + tot["frete"] - tot["desc"], 2)
    # total cobrado do cliente: 2027+ com IBS/CBS por fora (decisão de 19/11/2026: o valor digitado é o líquido)
    v_cobrar = round(tot["vitem"], 2) if a["cobrado"] else vnf
    tot_dif = (f"<vFCPUFDest>{v2(tot['difal_fcp'])}</vFCPUFDest><vICMSUFDest>{v2(tot['difal'])}</vICMSUFDest>"
               "<vICMSUFRemet>0.00</vICMSUFRemet>") if "difal" in tot else ""
    total = (f"<total><ICMSTot><vBC>{v2(tot['bc'])}</vBC><vICMS>{v2(tot['icms'])}</vICMS><vICMSDeson>0.00</vICMSDeson>{tot_dif}<vFCP>0.00</vFCP>"
             f"<vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>{v2(tot['prod'])}</vProd>"
             f"<vFrete>{v2(tot['frete'])}</vFrete><vSeg>0.00</vSeg><vDesc>{v2(tot['desc'])}</vDesc><vII>0.00</vII><vIPI>0.00</vIPI>"
             f"<vIPIDevol>0.00</vIPIDevol><vPIS>{v2(tot['pis'])}</vPIS><vCOFINS>{v2(tot['cofins'])}</vCOFINS><vOutro>0.00</vOutro>"
             f"<vNF>{v2(vnf)}</vNF></ICMSTot>" + (_ibscbs_tot(tot, a) if com_ibscbs else "")
             + (f"<vNFTot>{v2(v_cobrar)}</vNFTot>" if a["cobrado"] else "") + "</total>")
    transp = f"<transp><modFrete>{dig((s.get('fiscal') or {}).get('frete_mod')) or '9'}</modFrete></transp>"
    parcelas = s.get("parcelas") or []
    cobr = ""
    if parcelas and op["fin"] == 1:
        dups = "".join(f"<dup><nDup>{k:03d}</nDup><dVenc>{p['vencimento']}</dVenc><vDup>{v2(p['valor'])}</vDup></dup>"
                       for k, p in enumerate(parcelas, 1))
        cobr = f"<cobr><fat><nFat>{int(numero)}</nFat><vOrig>{v2(v_cobrar)}</vOrig><vDesc>0.00</vDesc><vLiq>{v2(v_cobrar)}</vLiq></fat>{dups}</cobr>"
    if op["fin"] == 4 or op["chave"] in ("remessa", "retorno"):
        pag = "<pag><detPag><tPag>90</tPag><vPag>0.00</vPag></detPag></pag>"           # sem pagamento
    else:
        pag = (f"<pag><detPag><indPag>{'1' if parcelas else '0'}</indPag><tPag>99</tPag><xPag>Conforme fatura</xPag>"
               f"<vPag>{v2(v_cobrar)}</vPag></detPag></pag>")
    inf = esc(n.get("info_adicional") or "")
    for txt in textos_isencao(itens):              # isenção pelo artigo de cada item isento (não fica mais no modelo)
        if txt not in inf:
            inf = (inf + ("" if not inf or inf.endswith(".") else ".") + " " + txt).strip()
    if tot.get("cred_sn") and "APROVEITAMENTO DO CREDITO" not in inf.upper().replace("É", "E"):
        inf = (inf + ("" if not inf or inf.endswith(".") else ".") + " " + texto_credito_sn(tot["cred_sn"], tot["pct_sn"])).strip()     # obrigatório com CSOSN 101
    inf = inf[:5000]
    adic = f"<infAdic><infCpl>{inf}</infCpl></infAdic>" if inf else ""
    xml = (f'<NFe xmlns="{NS}"><infNFe versao="4.00" Id="NFe{chave}">{ide}{emit}{dest}{"".join(dets)}{total}{transp}'
           f'{cobr}{pag}{adic}</infNFe></NFe>')
    return chave, xml


# ------------------------------------------------------------------ envio, consulta e cancelamento
def _ambiente(con, emp):
    from . import fiscal
    i = next((x for x in fiscal.integracoes(con) if x["empresa"] == emp and x["servico"] == "nfe"), None)
    return (i or {}).get("ambiente") or "homologacao"


def _pasta(emp):
    from . import fiscal
    return fiscal._dir("emitidas", emp.lower())


def _ler_prot(raiz):
    inf = next(raiz.iter("infProt"), None)
    if inf is None:
        return None
    return {"cStat": inf.findtext("cStat"), "xMotivo": inf.findtext("xMotivo"), "nProt": inf.findtext("nProt"),
            "chNFe": inf.findtext("chNFe"), "dhRecbto": inf.findtext("dhRecbto")}


# rejeições mais comuns e o que fazer (aprendidas na homologação de 17/11/2026 + as clássicas de cadastro)
O_QUE_FAZER = {
    "204": "Esta nota já foi autorizada antes. Use “Consultar situação” na nota em vez de enviar de novo.",
    "209": "IE do destinatário inválida: confira a inscrição estadual do cliente (ou marque “não contribuinte”).",
    "218": "Esta nota já está cancelada na SEFAZ: só registre o cancelamento no sistema.",
    "219": "A mercadoria já circulou (passou por posto fiscal): não dá mais para cancelar — faça nota de devolução/entrada.",
    "220": "Passou o prazo de cancelamento: peça o cancelamento extemporâneo no SIPET da SEFAZ-SP (só se a mercadoria não circulou).",
    "221": ("O cliente já CONFIRMOU o recebimento na SEFAZ, então só ele libera o cancelamento: peça para registrar "
            "“Operação não realizada” (ou “Desconhecimento da operação”) na nota e depois clique em cancelar de novo."),
    "225":"O arquivo saiu fora do padrão da SEFAZ. Veja qual campo o motivo cita e corrija; se persistir, me chame.",
    "233": "IE do destinatário não cadastrada na SEFAZ: confira a IE ou marque o cliente como não contribuinte.",
    "234": "IE do destinatário não vinculada ao CNPJ: confira a IE do cliente.",
    "301": "DENEGADA: o emitente está irregular na SEFAZ. Fale com o contador antes de emitir outra nota.",
    "302": "DENEGADA: o cliente está irregular na SEFAZ. Não venda com nota para este CNPJ antes de falar com o contador.",
    "539": "Este número já tinha sido usado em outra nota.",
    "600": "CSOSN 101 não vale para cliente não contribuinte: use 102 (o sistema já faz isso sozinho).",
    "694": "Venda a consumidor final de outro estado precisa do DIFAL: emita no site da SEFAZ.",
    "778": "NCM inexistente: corrija o NCM do produto em Configuração fiscal › Produtos.",
    "806": "Operação com CFOP de outro estado e destinatário em SP (ou o contrário): confira a UF do cliente.",
    "930": "CST 40 (isento) precisa do código de benefício (cBenef, ex.: SP010300 para módulo fotovoltaico) na regra do produto.",
    "938": "Produto com ST para cliente contribuinte precisa dos valores do ST retido (o sistema tira da nota de compra).",
    "998": "Serviço desativado pela SEFAZ (em SP a inutilização acabou em 11/11/2026 — número pulado não precisa ser inutilizado).",
    "1115": "Falta o grupo IBS/CBS da reforma tributária (o sistema já envia para a Iluminar; se aparecer, me chame).",
}


def explicar(motivo: str) -> str:
    """Motivo da SEFAZ + o que fazer, quando conhecido."""
    cod = (re.match(r"\D*(\d+)", motivo or "") or [None, ""])[1]
    dica = O_QUE_FAZER.get(cod)
    return f"{motivo} → O que fazer: {dica}" if dica else motivo


def _liberar_numero(con, n):
    """O número reservado já existe na SEFAZ (539): esquece a reserva — o próximo envio pega o número seguinte."""
    from . import fiscal
    srv = {k: v for k, v in (n.get("servico") or {}).items() if k not in ("numero_reservado", "serie_reservada")}
    with db.WRITE_LOCK:
        con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", (fiscal._js(srv), n["id"]))
        con.commit()
    n["servico"] = srv


def emitir(con, n, executar=None, espera=2.0, tentativas=10):
    """Envia a NF-e. Número já usado na SEFAZ (539, ex.: nota feita no site sem passar pelo sistema): pula para o
    seguinte e reenvia sozinho, até `tentativas` vezes. Recusa conhecida volta com "o que fazer"."""
    pulados = []
    for _ in range(tentativas):
        r = _emitir_uma(con, n, executar, espera)
        if r["status"] == "rejeitada" and r["retorno"].startswith("539"):
            pulados.append(r["numero"])
            _liberar_numero(con, n)
            continue
        break
    if pulados:
        aviso = f"Número(s) {', '.join(pulados)} já existia(m) na SEFAZ: o sistema pulou para o nº {r['numero']}."
        r["retorno"] = f"{r['retorno']} ({aviso})"
    if r["retorno"].startswith("DENEGADA"):
        _liberar_numero(con, n)            # denegada gasta o número na SEFAZ: um novo envio usa o seguinte
    if r["status"] == "rejeitada":
        den = r["retorno"].startswith("DENEGADA: ")
        r["retorno"] = ("DENEGADA: " if den else "") + explicar(r["retorno"].removeprefix("DENEGADA: "))
    return r


def _guardar_tentativa(con, n, tentativa):
    """Grava (ou apaga, com None) a chave do envio em andamento: se a resposta não chegar, o próximo envio ou o botão
    Consultar perguntam à SEFAZ por ela antes de qualquer coisa — nunca sai uma 2ª nota para a mesma venda."""
    from . import fiscal
    srv = {k: v for k, v in (n.get("servico") or {}).items() if k != "tentativa"}
    if tentativa:
        srv["tentativa"] = tentativa
    with db.WRITE_LOCK:
        con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", (fiscal._js(srv), n["id"]))
        con.commit()
    n["servico"] = srv


def _servico_consulta(chave):
    """Nota de contingência SVC-AN (tpEmis 6, 35º dígito da chave) consulta-se na SVC; as demais na SEFAZ-SP."""
    return "consulta_svc" if len(dig(chave)) == 44 and dig(chave)[34] == "6" else "consulta"


def _consulta_chave(con, n, chave, executar=None):
    """(cStat, motivo, protocolo lido, XML da resposta) da NF-e na SEFAZ-SP (ou na SVC-AN, se for de contingência)."""
    cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
    amb = _ambiente(con, n["empresa"])
    doc = (f'<consSitNFe xmlns="{NS}" versao="4.00"><tpAmb>{sefaz._tp_amb(amb)}</tpAmb><xServ>CONSULTAR</xServ>'
           f'<chNFe>{dig(chave)}</chNFe></consSitNFe>')
    texto = sefaz.chamar(arq, senha, _servico_consulta(chave), amb, doc, executar=executar)
    raiz = sefaz._sem_ns(texto)
    ret = next(raiz.iter("retConsSitNFe"), None)
    return (ret.findtext("cStat") if ret is not None else None, ret.findtext("xMotivo") if ret is not None else "",
            _ler_prot(raiz), texto)


def recuperar(con, n, executar=None):
    """Envio anterior sem resposta (queda de conexão, SEFAZ lenta): pergunta à SEFAZ pela chave guardada.
    Já autorizada -> monta o XML final com o protocolo e devolve como autorizada. Não consta -> None (pode enviar).
    Outra situação (cancelada, denegada...) -> erro explicado, sem reenviar."""
    t = (n.get("servico") or {}).get("tentativa")
    if not t:
        return None
    from . import fiscal
    cstat, mot, prot, texto = _consulta_chave(con, n, t["chave"], executar)
    if cstat in ("217", "562"):                     # não consta na SEFAZ: o envio anterior não chegou
        _guardar_tentativa(con, n, None)
        return None
    if prot and prot["cStat"] in ("100", "150"):
        cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
        cfg = fiscal.empresa_cfg(con, n["empresa"])
        chave, nfe = montar(con, n, cfg, t["numero"], t["serie"], _ambiente(con, n["empresa"]),
                            agora=dt.datetime.fromisoformat(t["agora"]), cnf=t["cnf"], cont=t.get("cont"))
        if chave != t["chave"]:
            raise ValueError("A SEFAZ autorizou esta nota no envio anterior, mas ela foi editada depois: baixe o XML no "
                             f"portal da SEFAZ (chave {t['chave']}) e use “Registrar emitida”.")
        assinado = nfe if executar else sefaz.assinar_documento(arq, senha, nfe, "infNFe")
        xml_assinado = re.search(r"<NFe[\s>].*</NFe>", assinado, re.S)
        prot_xml = re.search(r"<protNFe[\s>].*?</protNFe>", texto, re.S)
        proc = (f'<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="{NS}" versao="4.00">'
                f'{xml_assinado.group(0) if xml_assinado else nfe}{prot_xml.group(0) if prot_xml else ""}</nfeProc>')
        caminho = _pasta(n["empresa"]) / f"{t['agora'][:7]}_nfe_{t['numero']}_{chave}.xml"
        caminho.write_text(proc, encoding="utf-8")
        _guardar_tentativa(con, n, None)
        return {"numero": str(t["numero"]), "chave": chave, "data_emissao": t["agora"][:10], "status": "autorizada",
                "protocolo": prot["nProt"], "xml_path": str(caminho),
                "retorno": f'{prot["cStat"]} – {prot["xMotivo"]} (recuperada: a SEFAZ já tinha autorizado no envio sem resposta)'}
    raise ValueError(f"A nota enviada antes (chave {t['chave']}) está assim na SEFAZ: {cstat} – {mot}. "
                     "Confira no portal da SEFAZ antes de emitir de novo.")


def _emitir_uma(con, n, executar=None, espera=2.0):
    """Um envio. Devolve o que fiscal.emitir grava: status (autorizada/rejeitada), número, chave, protocolo, retorno,
    caminho do XML autorizado e data de emissão."""
    from . import fiscal
    rec = recuperar(con, n, executar)             # envio anterior sem resposta? pergunta antes de mandar outro
    if rec:
        return rec
    cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
    cfg = fiscal.empresa_cfg(con, n["empresa"])
    amb = _ambiente(con, n["empresa"])
    numero, serie = reservar_numero(con, n)
    agora = dt.datetime.now().astimezone().replace(microsecond=0)
    cnf = f"{random.randint(1, 99999999):08d}"
    cont = contingencia(cfg)                   # SEFAZ-SP fora do ar: autoriza na SVC-AN (tpEmis 6)
    sfx = "_svc" if cont else ""
    chave, nfe = montar(con, n, cfg, numero, serie, amb, agora=agora, cnf=cnf, cont=cont)
    _guardar_tentativa(con, n, {"chave": chave, "numero": numero, "serie": serie, "agora": agora.isoformat(), "cnf": cnf,
                                **({"cont": cont} if cont else {})})
    lote = f'<enviNFe xmlns="{NS}" versao="4.00"><idLote>{int(time.time() * 1000) % 10 ** 15}</idLote><indSinc>1</indSinc>{nfe}</enviNFe>'
    try:
        resp, assinado = sefaz.chamar(arq, senha, "autorizacao" + sfx, amb, lote, assinar="infNFe", executar=executar, devolver_assinado=True)
    except ValueError as e:
        if not cont:
            raise
        _guardar_tentativa(con, n, None)       # não chegou à SVC: nada a recuperar
        # 19/11/2026: fora de contingência os endereços da SVC-AN nem existem no DNS (testado em homologação)
        raise ValueError("A SVC-AN (contingência) não respondeu — ela só funciona quando a SEFAZ ativa a contingência de SP. "
                         f"Desligue a contingência e tente na SEFAZ-SP, ou emita mais tarde. ({e})") from e
    raiz = sefaz._sem_ns(resp)
    ret = next(raiz.iter("retEnviNFe"), None)
    if ret is None:
        raise ValueError("Resposta inesperada da SEFAZ-SP na autorização. Use “Consultar situação” na nota antes de reenviar.")
    cstat, mot = ret.findtext("cStat"), ret.findtext("xMotivo")
    prot, texto_prot = _ler_prot(raiz), resp
    if cstat == "103":                         # lote recebido (assíncrono): consulta o recibo
        rec = ret.findtext(".//nRec")
        for _ in range(6):
            if espera and not executar:
                time.sleep(espera)
            doc = f'<consReciNFe xmlns="{NS}" versao="4.00"><tpAmb>{sefaz._tp_amb(amb)}</tpAmb><nRec>{rec}</nRec></consReciNFe>'
            texto_prot = sefaz.chamar(arq, senha, "ret_autorizacao" + sfx, amb, doc, executar=executar)
            r2 = sefaz._sem_ns(texto_prot)
            c2 = next(r2.iter("retConsReciNFe"), None)
            cstat = c2.findtext("cStat") if c2 is not None else None
            prot = _ler_prot(r2)
            if cstat != "105":                 # 105 = lote em processamento
                break
    base = {"numero": str(numero), "chave": chave, "data_emissao": dt.date.today().isoformat()}
    if not prot and cstat in ("103", "105"):   # SEFAZ ainda processando: a chave fica guardada para o Consultar
        return {**base, "status": "rejeitada", "retorno": "105 – A SEFAZ ainda está processando a nota. Espere um "
                "minuto e clique em “Consultar situação” (não emita de novo)."}
    _guardar_tentativa(con, n, None)           # resposta definitiva: não há o que recuperar
    if prot and prot["cStat"] in ("100", "150"):
        xml_assinado = re.search(r"<NFe[\s>].*</NFe>", assinado, re.S)
        prot_xml = re.search(r"<protNFe[\s>].*?</protNFe>", texto_prot, re.S)
        proc = (f'<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="{NS}" versao="4.00">'
                f'{xml_assinado.group(0) if xml_assinado else nfe}{prot_xml.group(0) if prot_xml else ""}</nfeProc>')
        caminho = _pasta(n["empresa"]) / f"{dt.date.today():%Y-%m}_nfe_{numero}_{chave}.xml"
        caminho.write_text(proc, encoding="utf-8")
        return {**base, "status": "autorizada", "protocolo": prot["nProt"], "xml_path": str(caminho),
                "retorno": f'{prot["cStat"]} – {prot["xMotivo"]}' + (" (autorizada em CONTINGÊNCIA SVC-AN)" if cont else "")}
    motivo = f'{prot["cStat"]} – {prot["xMotivo"]}' if prot else f"{cstat} – {mot}"
    if prot and prot["cStat"] in ("110", "301", "302", "303"):
        return {**base, "status": "rejeitada", "retorno": "DENEGADA: " + motivo}     # denegada usa o número
    return {**base, "status": "rejeitada", "retorno": motivo}


def consultar(con, n, executar=None):
    """Situação da NF-e na SEFAZ-SP pela chave (para conferir uma nota enviada sem resposta)."""
    cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
    amb = _ambiente(con, n["empresa"])
    doc = (f'<consSitNFe xmlns="{NS}" versao="4.00"><tpAmb>{sefaz._tp_amb(amb)}</tpAmb><xServ>CONSULTAR</xServ>'
           f'<chNFe>{dig(n.get("chave"))}</chNFe></consSitNFe>')
    raiz = sefaz._sem_ns(sefaz.chamar(arq, senha, _servico_consulta(n.get("chave")), amb, doc, executar=executar))
    ret = next(raiz.iter("retConsSitNFe"), None)
    prot = _ler_prot(raiz) or {}
    return {"cStat": ret.findtext("cStat") if ret is not None else None, "motivo": ret.findtext("xMotivo") if ret is not None else None,
            "protocolo": prot.get("nProt")}


# texto obrigatório da Carta de Correção (MOC NF-e, evento 110110) — tem que ir exatamente assim
COND_USO_CCE = ("A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de "
                "1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro "
                "nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, "
                "aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados "
                "cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.")


def _sem_acento(s):
    import unicodedata
    return unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()


def carta_correcao(con, n, texto, seq, executar=None):
    """Evento 110110 (CC-e) na SEFAZ-SP. `seq` = 1..20; cada CC-e nova substitui a anterior (manda o texto completo).
    Devolve {cStat, motivo, protocolo, xml}. Não corrige valor, imposto, quantidade, cliente nem data (CondUso)."""
    texto = " ".join(_sem_acento(texto).split())
    if not 15 <= len(texto) <= 1000:
        raise ValueError("A correção precisa ter de 15 a 1.000 caracteres.")
    if not 1 <= int(seq) <= 20:
        raise ValueError("A SEFAZ aceita no máximo 20 cartas de correção por nota.")
    cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
    amb = _ambiente(con, n["empresa"])
    ch = dig(n.get("chave"))
    if len(ch) != 44:
        raise ValueError("Esta nota não tem chave de acesso: faça a carta de correção no site da SEFAZ.")
    doc = (f'<envEvento xmlns="{NS}" versao="1.00"><idLote>{int(time.time())}</idLote><evento versao="1.00">'
           f'<infEvento Id="ID110110{ch}{int(seq):02d}"><cOrgao>{sefaz.UF_SP}</cOrgao><tpAmb>{sefaz._tp_amb(amb)}</tpAmb><CNPJ>{cnpj}</CNPJ>'
           f'<chNFe>{ch}</chNFe><dhEvento>{_agora_iso()}</dhEvento><tpEvento>110110</tpEvento><nSeqEvento>{int(seq)}</nSeqEvento>'
           f'<verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Carta de Correcao</descEvento>'
           f'<xCorrecao>{esc(texto)}</xCorrecao><xCondUso>{COND_USO_CCE}</xCondUso></detEvento></infEvento></evento></envEvento>')
    resp = sefaz.chamar(arq, senha, "evento_sp", amb, doc, assinar="infEvento", executar=executar)
    raiz = sefaz._sem_ns(resp)
    ret = next(raiz.iter("retEvento"), None)
    cstat = ret.findtext(".//cStat") if ret is not None else None
    mot = ret.findtext(".//xMotivo") if ret is not None else ""
    if cstat not in ("135", "136"):
        raise ValueError("A SEFAZ-SP não registrou a carta de correção: " + explicar(f"{cstat} – {mot}"))
    caminho = _pasta(n["empresa"]) / f"cce_{ch}_{int(seq):02d}.xml"
    caminho.write_text(resp, encoding="utf-8")
    return {"cStat": cstat, "motivo": mot, "protocolo": ret.findtext(".//nProt"), "xml_path": str(caminho), "texto": texto}


def inutilizar(con, emp, serie, inicio, fim, motivo, executar=None, ano=None):
    """Inutilização de faixa de números da NF-e (série, do nº `inicio` ao `fim`) na SEFAZ-SP. Motivo de 15 a 255."""
    motivo = " ".join(_sem_acento(motivo).split())
    if not 15 <= len(motivo) <= 255:
        raise ValueError("O motivo da inutilização precisa ter de 15 a 255 caracteres.")
    inicio, fim, serie = int(inicio), int(fim), int(serie)
    if not (1 <= inicio <= fim <= 999999999) or fim - inicio > 9999:
        raise ValueError("Faixa de números inválida (início ≤ fim, até 10.000 números por vez).")
    cfg, cnpj, arq, senha = sefaz._credenciais(con, emp)
    amb = _ambiente(con, emp)
    aa = f"{(ano or dt.date.today().year) % 100:02d}"
    ident = f"ID{sefaz.UF_SP}{aa}{cnpj}55{serie:03d}{inicio:09d}{fim:09d}"
    doc = (f'<inutNFe xmlns="{NS}" versao="4.00"><infInut Id="{ident}"><tpAmb>{sefaz._tp_amb(amb)}</tpAmb>'
           f'<xServ>INUTILIZAR</xServ><cUF>{sefaz.UF_SP}</cUF><ano>{aa}</ano><CNPJ>{cnpj}</CNPJ><mod>55</mod>'
           f'<serie>{serie}</serie><nNFIni>{inicio}</nNFIni><nNFFin>{fim}</nNFFin><xJust>{esc(motivo)}</xJust></infInut></inutNFe>')
    resp = sefaz.chamar(arq, senha, "inutilizacao", amb, doc, assinar="infInut", executar=executar)
    raiz = sefaz._sem_ns(resp)
    inf = next(raiz.iter("infInut"), None)
    cstat = inf.findtext("cStat") if inf is not None else None
    mot = inf.findtext("xMotivo") if inf is not None else ""
    if cstat != "102":
        raise ValueError("A SEFAZ-SP não inutilizou: " + explicar(f"{cstat} – {mot}"))
    caminho = _pasta(emp) / f"inut_{serie}_{inicio}_{fim}.xml"
    caminho.write_text(resp, encoding="utf-8")
    return {"cStat": cstat, "motivo": mot, "protocolo": inf.findtext("nProt"), "xml_path": str(caminho)}


def cancelar(con, n, motivo, executar=None):
    """Evento 110111 (cancelamento) na SEFAZ-SP. Motivo de 15 a 255 caracteres."""
    cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
    amb = _ambiente(con, n["empresa"])
    ch, prot = dig(n.get("chave")), dig(n.get("protocolo"))
    if len(ch) != 44 or not prot:
        raise ValueError("Esta nota não tem chave/protocolo de autorização: cancele no site da SEFAZ e registre o cancelamento.")
    doc = (f'<envEvento xmlns="{NS}" versao="1.00"><idLote>{int(time.time())}</idLote><evento versao="1.00">'
           f'<infEvento Id="ID110111{ch}01"><cOrgao>{sefaz.UF_SP}</cOrgao><tpAmb>{sefaz._tp_amb(amb)}</tpAmb><CNPJ>{cnpj}</CNPJ>'
           f'<chNFe>{ch}</chNFe><dhEvento>{_agora_iso()}</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento>'
           f'<verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>{prot}</nProt>'
           f'<xJust>{esc(motivo)[:255]}</xJust></detEvento></infEvento></evento></envEvento>')
    raiz = sefaz._sem_ns(sefaz.chamar(arq, senha, "evento_sp", amb, doc, assinar="infEvento", executar=executar))
    ret = next(raiz.iter("retEvento"), None)
    cstat = ret.findtext(".//cStat") if ret is not None else None
    mot = ret.findtext(".//xMotivo") if ret is not None else ""
    if cstat not in ("135", "155"):
        raise ValueError("A SEFAZ-SP não cancelou: " + explicar(f"{cstat} – {mot}"))
    return {"cStat": cstat, "motivo": mot}
