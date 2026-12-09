"""PDF da NFS-e Nacional (DANFSe) gerado do XML devolvido pelo Sistema Nacional (17/11/2026).

O Sistema Nacional tem um endereço do PDF oficial, mas na produção restrita ele responde 501 (não implementado);
por isso o sistema gera o próprio PDF a partir do XML autorizado, com os mesmos dados e a chave para consulta
pública. Reaproveita o desenho do DANFE (danfe.py): mesma página A4, caixas e fontes.
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET

from .danfe import A4, MARGEM, Pagina, _campo, _cep, _chave_fmt, _data, _doc, _hora, _num, _secao, montar_pdf, quebrar

TRIB_ISS = {"1": "Operação tributável", "2": "Imunidade", "3": "Exportação de serviço", "4": "Não incidência"}
RET_ISS = {"1": "Não retido", "2": "Retido pelo tomador", "3": "Retido pelo intermediário"}


def _sem_ns(xml: str):
    xml = re.sub(r'\sxmlns(:\w+)?="[^"]*"', "", xml, count=0)
    xml = re.sub(r"<(/?)\w+:", r"<\1", xml)
    from .nfe import xml_seguro                  # recusa DOCTYPE/ENTITY (auditoria 18/11/2026, B1)
    return xml_seguro(re.sub(r"^\s*<\?xml[^>]*\?>", "", xml.lstrip("﻿")))


def _t(el, caminho, padrao=""):
    if el is None:
        return padrao
    x = el.find(caminho)
    return (x.text or "").strip() if x is not None and x.text else padrao


def ler_xml(xml: str) -> dict:
    r = _sem_ns(xml)
    inf = r.find(".//infNFSe")
    dps = r.find(".//infDPS")
    emit, toma = inf.find("emit"), dps.find("toma") if dps is not None else None
    end_e = emit.find("enderNac") if emit is not None else None
    end_t = toma.find("end") if toma is not None else None
    chave = (inf.get("Id") or "").removeprefix("NFS")
    return {
        # ambiente = tpAmb da DPS (ambGer é QUEM gerou: 1 prefeitura, 2 Sistema Nacional — não é teste/produção)
        "chave": chave, "numero": _t(inf, "nNFSe"), "dh_proc": _t(inf, "dhProc"), "amb": _t(dps, "tpAmb"),
        "gerador": "Prefeitura" if _t(inf, "ambGer") == "1" else "Sistema Nacional",
        "v_pis": _t(dps, "valores/trib/tribFed/piscofins/vPis"), "v_cofins": _t(dps, "valores/trib/tribFed/piscofins/vCofins"),
        "p_pis": _t(dps, "valores/trib/tribFed/piscofins/pAliqPis"), "p_cofins": _t(dps, "valores/trib/tribFed/piscofins/pAliqCofins"),
        "loc_emi": _t(inf, "xLocEmi"), "loc_prest": _t(inf, "xLocPrestacao"), "loc_incid": _t(inf, "xLocIncid"),
        "x_trib_nac": _t(inf, "xTribNac"), "x_trib_mun": _t(inf, "xTribMun"), "x_nbs": _t(inf, "xNBS"),
        "v_liq": _t(inf, "valores/vLiq"), "v_iss": _t(inf, "valores/vISSQN"), "v_ret": _t(inf, "valores/vTotalRet"),
        "dps_serie": _t(dps, "serie"), "dps_num": _t(dps, "nDPS"), "dh_emi": _t(dps, "dhEmi"), "compet": _t(dps, "dCompet"),
        "emit": {"doc": _t(emit, "CNPJ") or _t(emit, "CPF"), "nome": _t(emit, "xNome"), "im": _t(emit, "IM"),
                 "end": ", ".join(x for x in (_t(end_e, "xLgr"), _t(end_e, "nro"), _t(end_e, "xBairro")) if x),
                 "mun": _t(end_e, "UF"), "cep": _t(end_e, "CEP"), "fone": _t(emit, "fone"), "email": _t(emit, "email")},
        "toma": {"doc": _t(toma, "CNPJ") or _t(toma, "CPF"), "nome": _t(toma, "xNome"), "im": _t(toma, "IM"),
                 "end": ", ".join(x for x in (_t(end_t, "xLgr"), _t(end_t, "nro"), _t(end_t, "xCpl"), _t(end_t, "xBairro")) if x),
                 "cep": _t(end_t, "endNac/CEP"), "email": _t(toma, "email"), "fone": _t(toma, "fone")},
        "c_trib_nac": _t(dps, "serv/cServ/cTribNac"), "c_trib_mun": _t(dps, "serv/cServ/cTribMun"), "c_nbs": _t(dps, "serv/cServ/cNBS"),
        "descricao": _t(dps, "serv/cServ/xDescServ"), "info": _t(dps, "serv/infoCompl/xInfComp"),
        "v_serv": _t(dps, "valores/vServPrest/vServ"), "v_desc": _t(dps, "valores/vDescCondIncond/vDescIncond"),
        "trib_iss": _t(dps, "valores/trib/tribMun/tribISSQN"), "ret_iss": _t(dps, "valores/trib/tribMun/tpRetISSQN"),
        "p_iss": _t(dps, "valores/trib/tribMun/pAliq"), "p_sn": _t(dps, "valores/trib/totTrib/pTotTribSN"),
        "simples": _t(dps, "prest/regTrib/opSimpNac") in ("2", "3"),
        "ibs": _t(inf, "IBSCBS/totCIBS/gIBS/vIBSTot"), "cbs": _t(inf, "IBSCBS/totCIBS/gCBS/vCBS"),
        "p_ibs": _t(inf, "IBSCBS/valores/uf/pIBSUF"), "p_cbs": _t(inf, "IBSCBS/valores/fed/pCBS"),
    }


def _fmt_trib(c):
    d = re.sub(r"\D", "", c or "")
    return f"{d[:2]}.{d[2:4]}.{d[4:6]}" if len(d) == 6 else c


def gerar(xml: str, cancelada=False, marca=None) -> bytes:
    """PDF do DANFSe. marca = empresa emitente com logo (nota_marca): cabeçalho com logo, cores e QR Code."""
    n = ler_xml(xml)
    titulo = f"NFS-e {n['numero']} - {n['emit']['nome']}"
    pgs = paginas(xml, cancelada, marca)
    if getattr(pgs[0], "tema", None):
        from .pdfdoc import montar
        return montar(pgs, titulo)
    return montar_pdf(pgs, titulo)


def _cabecalho_marca(p, n):
    """Cabeçalho com a marca (25/11/2026): logo | DANFSe | número; depois a chave com o QR Code da consulta pública."""
    from .nota_marca import CINZA, url_nfse
    x0, W, y = MARGEM, A4[0] - 2 * MARGEM, MARGEM
    p.faixa_topo(x0, W)
    h = 66
    p.ret(x0, y, W, h)
    p.logo(x0 + 10, y + 9, 165, 48)
    xc = x0 + 190
    p.texto(xc, y + 24, "DANFSe", 16, True)
    p.escrever(xc, y + 36, "Documento Auxiliar da NFS-e", 6.8, cor=CINZA)
    p.escrever(xc, y + 46, "Nota Fiscal de Serviço eletrônica – " + ("Prefeitura" if n["gerador"] == "Prefeitura" else "padrão nacional"),
               6.8, cor=CINZA)
    xr = x0 + W - 10
    p.texto(xr, y + 24, f"NFS-e nº {n['numero']}", 14, True, "d")
    quando = n["dh_proc"] or n["dh_emi"]
    for k, ln in enumerate((f"Emitida em {_data(quando)} {_hora(quando)}", f"Competência {_data(n['compet'])}",
                            f"DPS série {n['dps_serie']} nº {n['dps_num']}")):
        p.escrever(xr, y + 36 + k * 9.5, ln, 6.8, cor=CINZA, alinhar="d")
    y += h + 4
    lado, hq = 62, 70
    wq = lado + 12
    p.ret(x0, y, W - wq, hq)
    p.escrever(x0 + 3, y + 8, "CHAVE DE ACESSO DA NFS-E", 5, cor=CINZA)
    p.texto(x0 + (W - wq) / 2, y + 26, _chave_fmt(n["chave"]), 9.6, True, "c", maxw=W - wq - 10)
    for k, ln in enumerate(quebrar("A autenticidade desta NFS-e pode ser verificada pela leitura do QR Code ao lado ou pela consulta "
                                   "da chave de acesso no portal nacional da NFS-e (www.nfse.gov.br/consultapublica).", 6.6, W - wq - 20)[:3]):
        p.texto(x0 + 8, y + 44 + k * 9, ln, 6.6)
    p.ret(x0 + W - wq, y, wq, hq)
    if n["chave"]:
        p.qr_url(x0 + W - wq + (wq - lado) / 2, y + (hq - lado) / 2, lado, url_nfse(n["chave"]))
    return y + hq + 6


def paginas(xml: str, cancelada=False, marca=None) -> list:
    """Página do DANFSe (A4 retrato) — também usada dentro da entrega técnica (17/11/2026)."""
    n = ler_xml(xml)
    tema = None
    if marca:
        from . import nota_marca
        tema = nota_marca.tema(marca)
    x0, W = MARGEM, A4[0] - 2 * MARGEM
    if tema:
        from .nota_marca import PaginaMarca
        p = PaginaMarca(tema)
        y = _cabecalho_marca(p, n)
    else:
        p = Pagina()
        y = _cabecalho_neutro(p, n)
    return _corpo(p, n, y, cancelada, tema)


def _cabecalho_neutro(p, n):
    x0, W = MARGEM, A4[0] - 2 * MARGEM
    y = MARGEM
    p.ret(x0, y, W, 58)
    p.texto(x0 + 8, y + 18, "DANFSe", 16, True)
    p.texto(x0 + 8, y + 30, "Documento Auxiliar da NFS-e", 7)
    p.texto(x0 + 8, y + 40, "Nota Fiscal de Serviço eletrônica – " + ("Prefeitura" if n["gerador"] == "Prefeitura" else "padrão nacional"), 7)
    p.texto(x0 + W / 2, y + 18, n["emit"]["nome"], 10, True, "c", maxw=W / 2 - 20)
    p.texto(x0 + W - 8, y + 18, f"NFS-e nº {n['numero']}", 13, True, "d")
    p.texto(x0 + W - 8, y + 30, f"Emitida em {_data(n['dh_proc'] or n['dh_emi'])} {_hora(n['dh_proc'] or n['dh_emi'])}", 7, alinhar="d")
    p.texto(x0 + W - 8, y + 40, f"Competência {_data(n['compet'])}", 7, alinhar="d")
    p.texto(x0 + W - 8, y + 50, f"DPS série {n['dps_serie']} nº {n['dps_num']}", 7, alinhar="d")
    y += 62
    _campo(p, x0, y, W, 24, "Chave de acesso – " + ("consulte no portal da nota da prefeitura" if n["gerador"] == "Prefeitura"
                                                   else "consulte em www.nfse.gov.br/consultapublica"), _chave_fmt(n["chave"]), 9, True, "c")
    return y + 30


def _informacoes(n) -> list:
    """Textos da parte de baixo: o que a NFS-e informa além dos quadros (só o que vem do XML)."""
    out = []
    if n.get("info"):
        out.append(n["info"])
    v = float(n["v_serv"] or 0)
    if n["simples"]:
        out.append("Documento emitido por ME ou EPP optante pelo Simples Nacional.")
        if n["p_sn"]:
            out.append(f"Valor aproximado dos tributos: R$ {_num(v * float(n['p_sn']) / 100)} ({_num(n['p_sn'])}% do valor do "
                       "serviço) – Lei 12.741/2012.")
    else:
        trib = sum(float(n[k] or 0) for k in ("v_iss", "v_pis", "v_cofins"))
        if trib:
            out.append(f"Valor aproximado dos tributos: R$ {_num(trib)} (ISS, PIS e COFINS desta nota) – Lei 12.741/2012.")
    if n["ret_iss"] in ("2", "3"):
        out.append("O ISS desta nota é retido e recolhido pelo " + ("tomador." if n["ret_iss"] == "2" else "intermediário."))
    if n["ibs"] or n["cbs"]:
        out.append("IBS e CBS informados para fins de transição da Reforma Tributária (LC 214/2025); em 2026 não são cobrados.")
    out.append("Local da prestação: " + (n["loc_prest"] or "—") + " · local de incidência do ISS: " + (n["loc_incid"] or "—") + ".")
    return out


def _parte_inferior(p, n, y):
    """Com marca (25/11/2026): informações complementares e o comprovante de recebimento até o rodapé,
    para a página não terminar no meio."""
    from .nota_marca import CINZA
    x0, W = MARGEM, A4[0] - 2 * MARGEM
    fim = A4[1] - MARGEM - 14
    alt_rec = 56
    y = _secao(p, x0, y, "INFORMAÇÕES COMPLEMENTARES")
    h = fim - alt_rec - 13 - y
    if h < 30:
        return
    p.ret(x0, y, W, h)
    ly = y + 12
    for par in _informacoes(n):
        for ln in quebrar(par, 7.2, W - 12):
            if ly > y + h - 4:
                break
            p.texto(x0 + 6, ly, ln, 7.2)
            ly += 9.5
        ly += 3
    y = _secao(p, x0, y + h + 4, "COMPROVANTE DE RECEBIMENTO")
    p.ret(x0, y, W, alt_rec)
    p.texto(x0 + 6, y + 12, f"Recebi(emos) de {n['emit']['nome']} os serviços constantes desta NFS-e nº {n['numero']}, "
                            f"no valor líquido de R$ {_num(n['v_liq'] or 0)}.", 7.2, maxw=W - 12)
    p.ret(x0 + 6, y + 20, 120, 30)
    p.escrever(x0 + 9, y + 27, "DATA DO RECEBIMENTO", 5, cor=CINZA)
    p.ret(x0 + 132, y + 20, W - 138, 30)
    p.escrever(x0 + 135, y + 27, "IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR", 5, cor=CINZA)


def _corpo(p, n, y, cancelada, tema):
    x0, W = MARGEM, A4[0] - 2 * MARGEM
    # prestador e tomador
    for titulo, e in (("PRESTADOR DO SERVIÇO", n["emit"]), ("TOMADOR DO SERVIÇO", n["toma"])):
        y = _secao(p, x0, y, titulo)
        _campo(p, x0, y, W * 0.62, 22, "Nome / razão social", e["nome"], 8, True)
        _campo(p, x0 + W * 0.62, y, W * 0.23, 22, "CNPJ / CPF", _doc(e["doc"]), 8, alinhar="c")
        _campo(p, x0 + W * 0.85, y, W * 0.15, 22, "Inscrição municipal", e["im"] or "—", 8, alinhar="c")
        y += 22
        _campo(p, x0, y, W * 0.62, 22, "Endereço", e["end"], 7.5)
        _campo(p, x0 + W * 0.62, y, W * 0.14, 22, "CEP", _cep(e["cep"]), 7.5, alinhar="c")
        _campo(p, x0 + W * 0.76, y, W * 0.24, 22, "E-mail / telefone", " · ".join(v for v in (e["email"], e["fone"]) if v) or "—", 7)
        y += 28
    # serviço
    y = _secao(p, x0, y, "SERVIÇO PRESTADO")
    _campo(p, x0, y, W * 0.62, 22, "Código de tributação nacional", f"{_fmt_trib(n['c_trib_nac'])} – {n['x_trib_nac']}", 7)
    _campo(p, x0 + W * 0.62, y, W * 0.38, 22, "Código municipal", f"{n['c_trib_mun']} – {n['x_trib_mun']}".strip(" –"), 7)
    y += 22
    _campo(p, x0, y, W * 0.62, 22, "NBS", f"{n['c_nbs']} – {n['x_nbs']}".strip(" –"), 7)
    _campo(p, x0 + W * 0.62, y, W * 0.19, 22, "Local da prestação", n["loc_prest"], 7.5, alinhar="c")
    _campo(p, x0 + W * 0.81, y, W * 0.19, 22, "Local de incidência", n["loc_incid"], 7.5, alinhar="c")
    y += 22
    linhas = quebrar(n["descricao"], 8, W - 10)[:18]
    h = 14 + 10 * max(9 if tema else 2, len(linhas))          # com marca: quadro da descrição maior (25/11/2026)
    p.ret(x0, y, W, h)
    if tema:
        p.escrever(x0 + 2.5, y + 6.5, "DESCRIÇÃO DO SERVIÇO", 5, cor="#76766D")
    else:
        p.texto(x0 + 2, y + 6.5, "DESCRIÇÃO DO SERVIÇO", 5.2)
    for k, ln in enumerate(linhas):
        p.texto(x0 + 4, y + 17 + 10 * k, ln, 8)
    y += h + 6
    # tributação
    y = _secao(p, x0, y, "TRIBUTAÇÃO")
    iss_txt = TRIB_ISS.get(n["trib_iss"], n["trib_iss"]) + (f" · alíquota {_num(n['p_iss'])}%" if n["p_iss"] else "")
    _campo(p, x0, y, W * 0.34, 22, "ISSQN", iss_txt, 7.5)
    _campo(p, x0 + W * 0.34, y, W * 0.22, 22, "Retenção do ISSQN", RET_ISS.get(n["ret_iss"], n["ret_iss"]), 7.5)
    _campo(p, x0 + W * 0.56, y, W * 0.44, 22, "Regime", ("Simples Nacional – tributos no DAS" + (f" ({_num(n['p_sn'])}% aprox.)" if n["p_sn"] else ""))
           if n["simples"] else "Regime normal", 7.5)
    y += 22
    if n["v_pis"] or n["v_cofins"]:
        _campo(p, x0, y, W / 2, 22, f"PIS ({_num(n['p_pis'])}%) – apuração própria", "R$ " + _num(n["v_pis"] or 0), 8, alinhar="d")
        _campo(p, x0 + W / 2, y, W / 2, 22, f"COFINS ({_num(n['p_cofins'])}%) – apuração própria", "R$ " + _num(n["v_cofins"] or 0), 8, alinhar="d")
        y += 22
    if n["ibs"] or n["cbs"]:
        _campo(p, x0, y, W / 2, 22, f"IBS ({_num(n['p_ibs'])}%) – reforma tributária, informativo", "R$ " + _num(n["ibs"] or 0), 8, alinhar="d")
        _campo(p, x0 + W / 2, y, W / 2, 22, f"CBS ({_num(n['p_cbs'])}%) – reforma tributária, informativo", "R$ " + _num(n["cbs"] or 0), 8, alinhar="d")
        y += 22
    y += 6
    # valores
    y = _secao(p, x0, y, "VALORES")
    cols = [("Valor do serviço", n["v_serv"]), ("Desconto incondicionado", n["v_desc"] or 0), ("ISSQN", n["v_iss"] or 0),
            ("Retenções", n["v_ret"] or 0), ("VALOR LÍQUIDO", n["v_liq"])]
    w = W / len(cols)
    for k, (r, v) in enumerate(cols):
        if tema and k == len(cols) - 1:
            p.destaque(x0 + k * w, y, w, 26, r, "R$ " + _num(v or 0), 11)
            continue
        _campo(p, x0 + k * w, y, w, 26, r, "R$ " + _num(v or 0), 10 if k == len(cols) - 1 else 8.5, k == len(cols) - 1, "d")
    y += 32
    onde = ("no portal da nota da prefeitura" if n["gerador"] == "Prefeitura" else "em www.nfse.gov.br/consultapublica")
    if tema:
        _parte_inferior(p, n, y)
        p.rodape(x0, W, f"{tema['nome']} · documento gerado pelo Lumeris Financeiro a partir do XML autorizado ({n['gerador']})")
    else:
        p.texto(x0, y + 8, f"Documento gerado pelo Lumeris Financeiro a partir do XML autorizado ({n['gerador']}). "
                           f"A validade se confere pela chave de acesso {onde}.", 6.5)
    if cancelada:
        p.marca("CANCELADA")
    elif n["amb"] == "2":
        p.marca("SEM VALOR FISCAL", 64)
    return [p]
