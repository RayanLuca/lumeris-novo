"""Emissão de NFS-e no Sistema Nacional (Sefin Nacional / API de contribuintes), com o certificado A1 da empresa.

Fluxo: reserva o número da DPS (série/próximo da Configuração fiscal) -> monta a DPS (XML, namespace
http://www.sped.fazenda.gov.br/nfse) -> assina infDPS (XMLDSig RSA-SHA256) -> compacta (GZip) e codifica (Base64) ->
POST {base}/nfse com {"dpsXmlGZipB64": ...} (mTLS) -> a resposta traz a chave de acesso e o XML da NFS-e (GZip+Base64),
que fica guardado. Consulta: GET {base}/nfse/{chave}. Cancelamento: evento e101101 em POST {base}/nfse/{chave}/eventos.

Antes de ligar em produção: emitir em PRODUÇÃO RESTRITA (homologação) e conferir a DPS contra os esquemas oficiais
(pacote nfse-esquemas_xsd do gov.br/nfse; validar_xsd() abaixo usa o .NET do Windows quando os .xsd estiverem em
dados/fiscal/xsd/nfse). Campos e ordem seguem o leiaute da DPS v1.01; qualquer ajuste pedido pelo esquema é feito aqui.
"""
from __future__ import annotations

import base64
import datetime as dt
import gzip
import json
import re

from . import db, sefaz
from .nfe_emissao import _guardar_tentativa, dig, esc, reservar_numero, tag, v2
from .util import num

NS = "http://www.sped.fazenda.gov.br/nfse"
VERSAO = "1.01"
BASE = {"producao": "https://sefin.nfse.gov.br/SefinNacional",
        "homologacao": "https://sefin.producaorestrita.nfse.gov.br/SefinNacional"}

# Destinos com a MESMA API (POST /nfse, POST /nfse/{chave}/eventos, GET /nfse/{chave}, GET da DPS) — 17/11/2026:
# - nacional: Sistema Nacional (Lumeris, Simples). Leiaute "atual" = Sefin 1.6.0 (validado na produção restrita).
# - sorocaba: Prefeitura de Sorocaba, sistema DSF (Iluminar). Página "API de integração" do portal da nota; esquemas
#   v1.01 de 09/02/2026 (leiaute "2026-02": finNFSe dentro do IBSCBS, gIBSCBS, cNBS depois da descrição).
# 24/11/2026: a PRODUÇÃO do Sistema Nacional recusou o leiaute "atual" (E1235, 1ª NFS-e da Lumeris pelo ERP) e o DPS no
# leiaute "2026-02" passa no XSD v1.01; a produção restrita segue com o "atual". Por isso o leiaute pode variar por ambiente.
DESTINOS = {
    "nacional": {"base": BASE, "dps": "/dps/{id}", "leiaute": {"producao": "2026-02", "homologacao": "atual"},
                 "nome": "Sistema Nacional"},
    "sorocaba": {"base": {"producao": "https://nfseapi.sorocaba.sp.gov.br/notafiscal-ws",
                          "homologacao": "https://nfse2-sod.dsfweb.com.br/notafiscal-ws"},
                 "dps": "/nfse/dps/{id}", "leiaute": "2026-02", "nome": "Prefeitura de Sorocaba",
                 "alg": "sha1",              # E0714 com RSA-SHA256 (homologação 17/11/2026); aceita RSA-SHA1
                 "serie_min": 10001},        # L0022: séries 00001–10000 são do site da prefeitura; sistemas: 10001–49999
}


def _destino(con, emp) -> dict:
    """Destino da NFS-e da empresa (pela integração): URL base (a da tela, se preenchida), caminho da DPS e leiaute."""
    from . import fiscal
    i = next((x for x in fiscal.integracoes(con) if x["empresa"] == emp and x["servico"] == "nfse"), None) or {}
    chave = i.get("provedor") if i.get("provedor") in DESTINOS else "nacional"
    d = DESTINOS[chave]
    amb = i.get("ambiente") or "homologacao"
    lei = d["leiaute"][amb] if isinstance(d["leiaute"], dict) else d["leiaute"]
    return {**d, "leiaute": lei, "nacional": chave == "nacional", "amb": amb,
            "url": (i.get("url_base") or "").rstrip("/") or d["base"][amb]}


def _cod_ret_pis_cofins(ret) -> str:
    """tpRetPisCofins pela combinação de retenções feitas pelo tomador (PIS, COFINS, CSLL)."""
    p, c, l = (num(ret.get(k)) > 0 for k in ("pis", "cofins", "csll"))
    return {(False, False, False): "0", (True, True, False): "4", (True, True, True): "3", (False, False, True): "8",
            (True, False, False): "5", (False, True, False): "6", (False, True, True): "7", (True, False, True): "9"}[(p, c, l)]


def id_dps(cod_mun, cnpj_cpf, serie, numero) -> str:
    """DPS + código do município do emissor (7) + tipo de inscrição (1 = CPF, 2 = CNPJ) + inscrição (14) + série (5) + número (15)."""
    d = dig(cnpj_cpf)
    return f"DPS{dig(cod_mun):0>7}{'2' if len(d) == 14 else '1'}{d:0>14}{int(dig(serie) or 0):05d}{int(numero):015d}"


def _cod_trib(cod):
    """'14.01.01.044' -> ('140101', '044'): código de tributação nacional (6 dígitos) e o complemento municipal (3)."""
    d = dig(cod)
    return d[:6], (d[6:9] or None)


def montar(con, n, cfg, numero, serie, ambiente, agora=None, leiaute="atual"):
    """Devolve (Id, XML <DPS> sem assinatura). leiaute: "atual" (Sistema Nacional) ou "2026-02" (Sorocaba)."""
    novo = leiaute == "atual"
    # dhEmi 2 minutos para trás (24/11/2026): o relógio do notebook adiantado ~3 s deu E0008 ("data de emissão posterior
    # ao processamento") no Sistema Nacional. A data/competência da nota não muda (só perto da meia-noite, e para trás).
    agora = agora or (dt.datetime.now().astimezone() - dt.timedelta(minutes=2)).replace(microsecond=0)
    s, t = n.get("servico") or {}, n.get("tomador") or {}
    fz = s.get("fiscal") or {}
    cod_mun = dig(cfg.get("cod_municipio")) or "3552205"
    ident = id_dps(cod_mun, cfg.get("cnpj"), serie, numero)
    c_trib, c_mun = _cod_trib(s.get("cod_trib_nacional") or fz.get("cod_trib") or cfg.get("nfse_cod_trib_nacional"))
    if len(c_trib) != 6:
        raise ValueError("Informe o código de tributação nacional do serviço (ex.: 14.01.01) no modelo da nota.")
    simples = cfg.get("crt") == "1"
    regtrib = (f"<regTrib><opSimpNac>{'3' if simples else '1'}</opSimpNac>"
               + ("<regApTribSN>1</regApTribSN>" if simples else "") + "<regEspTrib>0</regEspTrib></regTrib>")
    prest = ("<prest>" + tag("CNPJ", dig(cfg.get("cnpj"))) + tag("IM", dig(cfg.get("im")), obrig=False)
             + tag("fone", dig(cfg.get("telefone")), obrig=False) + tag("email", cfg.get("email"), obrig=False, tam=80) + regtrib + "</prest>")
    doc = dig(t.get("cpf_cnpj"))
    end = ""
    if t.get("logradouro") and dig(t.get("cod_municipio")):
        end = ("<end><endNac>" + tag("cMun", dig(t.get("cod_municipio"))) + tag("CEP", dig(t.get("cep"))) + "</endNac>"
               + tag("xLgr", t.get("logradouro"), tam=255) + tag("nro", t.get("numero") or "SN", tam=60)
               + tag("xCpl", t.get("complemento"), obrig=False, tam=156) + tag("xBairro", t.get("bairro"), tam=60) + "</end>")
    toma = ("<toma>" + (tag("CNPJ", doc) if len(doc) == 14 else tag("CPF", doc)) + tag("IM", dig(t.get("im")), obrig=False)
            + tag("xNome", t.get("nome"), tam=300) + end + tag("fone", dig(t.get("telefone")), obrig=False)
            + tag("email", t.get("email"), obrig=False, tam=80) + "</toma>")
    loc = dig(t.get("cod_municipio")) if fz.get("local_prestacao", "tomador") == "tomador" else cod_mun
    nbs = tag("cNBS", dig(fz.get("nbs")), obrig=False)
    serv = ("<serv><locPrest>" + tag("cLocPrestacao", loc or cod_mun) + "</locPrest><cServ>" + tag("cTribNac", c_trib)
            + tag("cTribMun", c_mun, obrig=False) + (nbs if novo else "")
            + tag("xDescServ", s.get("descricao"), tam=2000) + ("" if novo else nbs) + "</cServ></serv>")
    valor = num(s.get("valor"))
    retido = s.get("iss_retido") if s.get("iss_retido") is not None else fz.get("iss_retido")
    aliq = num(s.get("aliq_iss")) if s.get("aliq_iss") not in (None, "") else num(fz.get("aliq_iss"))
    trib_mun = ("<tribMun><tribISSQN>1</tribISSQN>" + f"<tpRetISSQN>{'2' if retido else '1'}</tpRetISSQN>"
                + (f"<pAliq>{aliq:.2f}</pAliq>" if (aliq and not simples) else "") + "</tribMun>")     # pAliq depois (XSD)
    if simples:                  # ME/EPP: não pode indTotTrib (E0712); vai o % total do Simples (alíquota efetiva do DAS)
        p_sn = num(cfg.get("nfse_p_tot_trib_sn"))
        if p_sn <= 0:
            raise ValueError("Simples Nacional: preencha o “% total de tributos do Simples” em Configuração fiscal › NFS-e.")
        tot_trib = f"<totTrib><pTotTribSN>{p_sn:.2f}</pTotTribSN></totTrib>"
    else:
        tot_trib = "<totTrib><indTotTrib>0</indTotTrib></totTrib>"
    trib_fed = ""
    if not simples:              # regime normal (Iluminar): PIS/COFINS próprios destacados + retenções feitas pelo tomador
        from . import fiscal
        v = fiscal.calcular(n, cfg, agora.date())
        base_pc = round(valor - num(s.get("desconto")), 2)
        pc_vale = fiscal.aliquotas_ibs_cbs(cfg, agora.date())["pis_cofins"]       # 2027+: PIS/COFINS extintos
        pp, pc = (num(fz.get("pis_pct")), num(fz.get("cofins_pct"))) if pc_vale else (0.0, 0.0)
        ret = v.get("retencoes") or {}
        if pp or pc or ret:
            trib_fed = ("<tribFed>" + ("<piscofins><CST>01</CST>" + f"<vBCPisCofins>{v2(base_pc)}</vBCPisCofins>"
                        + f"<pAliqPis>{pp:.2f}</pAliqPis><pAliqCofins>{pc:.2f}</pAliqCofins>"
                        + f"<vPis>{v2(base_pc * pp / 100)}</vPis><vCofins>{v2(base_pc * pc / 100)}</vCofins>"
                        + f"<tpRetPisCofins>{_cod_ret_pis_cofins(ret)}</tpRetPisCofins></piscofins>" if pc_vale else "")
                        + (f"<vRetCP>{v2(ret['inss'])}</vRetCP>" if num(ret.get("inss")) else "")
                        + (f"<vRetIRRF>{v2(ret['irrf'])}</vRetIRRF>" if num(ret.get("irrf")) else "")
                        + (f"<vRetCSLL>{v2(ret['csll'])}</vRetCSLL>" if num(ret.get("csll")) else "") + "</tribFed>")
    valores = (f"<valores><vServPrest><vServ>{v2(valor)}</vServ></vServPrest>"
               + (f"<vDescCondIncond><vDescIncond>{v2(s.get('desconto'))}</vDescIncond></vDescCondIncond>" if num(s.get("desconto")) else "")
               + f"<trib>{trib_mun}{trib_fed}{tot_trib}</trib></valores>")
    ibscbs = ""
    if fz.get("ibs_cst"):                                  # reforma tributária (2026): grupo IBS/CBS da DPS
        cst = tag("CST", dig(fz.get("ibs_cst"))) + tag("cClassTrib", dig(fz.get("cclasstrib")))
        # Sefin 1.6.0 (produção restrita 17/11/2026): finNFSe no início do infDPS e CST direto em trib;
        # leiaute de 02/2026 (Sorocaba): finNFSe dentro do IBSCBS e CST no grupo gIBSCBS
        # indFinal = uso/consumo pessoal: CPF = 1, CNPJ = 0 (com 1, o cliente empresa pode perder o crédito) — 19/11/2026
        ind_final = "0" if len(doc) == 14 else "1"
        ibscbs = ("<IBSCBS>" + ("" if novo else "<finNFSe>0</finNFSe>") + f"<indFinal>{ind_final}</indFinal>"
                  + tag("cIndOp", dig(fz.get("ind_operacao")) or "050102") + "<indDest>0</indDest><valores><trib>"
                  + (cst if novo else f"<gIBSCBS>{cst}</gIBSCBS>") + "</trib></valores></IBSCBS>")
    xml = (f'<DPS xmlns="{NS}" versao="{VERSAO}"><infDPS Id="{ident}"><tpAmb>{sefaz._tp_amb(ambiente)}</tpAmb>'
           f'<dhEmi>{agora.isoformat()}</dhEmi><verAplic>Lumeris-ERP</verAplic><serie>{int(dig(serie) or 0)}</serie>'
           f'<nDPS>{int(numero)}</nDPS><dCompet>{(n.get("competencia") or agora.date().isoformat())[:10]}</dCompet>'
           f'<tpEmit>1</tpEmit>{"<finNFSe>0</finNFSe>" if novo else ""}<cLocEmi>{cod_mun}</cLocEmi>{prest}{toma}{serv}{valores}{ibscbs}</infDPS></DPS>')
    return ident, xml


def _gz64(texto: str) -> str:
    """GZip+Base64 do XML, sempre com a declaração UTF-8 (Sistema Nacional: E1229 sem ela — produção restrita 17/11/2026)."""
    texto = re.sub(r"^\s*<\?xml[^>]*\?>\s*", "", texto.lstrip("﻿"))
    texto = '<?xml version="1.0" encoding="UTF-8"?>' + texto
    return base64.b64encode(gzip.compress(texto.encode("utf-8"))).decode("ascii")


def _de_gz64(b64: str) -> str:
    return gzip.decompress(base64.b64decode(b64)).decode("utf-8")


def _campo(d, *nomes):
    """A API responde em JSON; procura o campo ignorando maiúsculas (chaveAcesso / ChaveAcesso)."""
    low = {str(k).lower(): v for k, v in (d or {}).items()} if isinstance(d, dict) else {}
    for nm in nomes:
        if nm.lower() in low:
            return low[nm.lower()]
    return None


def _erros(corpo):
    try:
        d = json.loads(corpo)
    except ValueError:
        return corpo[:400]
    lst = _campo(d, "erros", "erro", "mensagens") or []
    if isinstance(lst, dict):
        lst = [lst]
    partes = [f'{_campo(e, "codigo") or ""} {_campo(e, "descricao", "mensagem") or ""}'.strip() for e in lst if isinstance(e, dict)]
    return "; ".join(p for p in partes if p) or corpo[:400]


def _ambiente(con, emp):
    from . import fiscal
    i = next((x for x in fiscal.integracoes(con) if x["empresa"] == emp and x["servico"] == "nfse"), None)
    return (i or {}).get("ambiente") or "homologacao"


def emitir(con, n, rest=None):
    """Envia a DPS. `rest(metodo, url, corpo_json)` permite simular nos testes (devolve (código HTTP, corpo))."""
    from . import fiscal
    cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
    cfg = fiscal.empresa_cfg(con, n["empresa"])
    dest = _destino(con, n["empresa"])
    amb = dest["amb"]
    numero, serie = reservar_numero(con, n, "nfse_proximo", "nfse_serie")
    s_mod = dig((n.get("servico") or {}).get("fiscal", {}).get("serie"))
    if s_mod and int(s_mod) < 50000:       # 70000+ é a faixa do emissor do site (E0010): pela API vale 00001–49999
        serie = s_mod
    minimo = dest.get("serie_min", 1)
    if not minimo <= int(dig(serie) or 0) < 50000:
        serie = str(minimo)
    chamar = rest or (lambda m, u, c: sefaz.chamar_rest(arq, senha, m, u, c))
    rec = recuperar(con, n, chamar)                # envio anterior sem resposta? pergunta pela DPS antes de mandar de novo
    if rec:
        return rec
    ident, dps = montar(con, n, cfg, numero, serie, amb, leiaute=dest["leiaute"])
    assinado = dps if rest else sefaz.assinar_documento(arq, senha, dps, "infDPS", alg=dest.get("alg", "sha256"))
    corpo = json.dumps({"dpsXmlGZipB64": _gz64(assinado)})
    _guardar_tentativa(con, n, {"dps": ident, "numero": numero})
    codigo, resp = chamar("POST", f"{dest['url']}/nfse", corpo)
    _guardar_tentativa(con, n, None)               # o destino respondeu: não há o que recuperar
    base = {"data_emissao": dt.date.today().isoformat(), "retorno": f"DPS {ident}"}
    if codigo not in (200, 201):
        return {**base, "status": "rejeitada", "retorno": f"HTTP {codigo}: {_erros(resp)}"}
    return _autorizada(n, json.loads(resp), numero, base, nacional=dest["nacional"])


def _autorizada(n, d, numero, base, nota_extra="", nacional=True):
    """Resposta com a NFS-e (emissão ou consulta): guarda o XML e devolve o resultado para fiscal.emitir."""
    from . import fiscal
    chave = re.sub(r"^NFS", "", str(_campo(d, "chaveAcesso", "chave") or "")) or None      # Sorocaba devolve "NFS" + chave
    xml_b64 = _campo(d, "nfseXmlGZipB64", "nfseXml")
    numero_nfse = None
    caminho = None
    if xml_b64:
        xml = _de_gz64(xml_b64)
        m = re.search(r"<nNFSe>(\d+)</nNFSe>", xml)
        numero_nfse = m.group(1) if m else None
        caminho = fiscal._dir("emitidas", n["empresa"].lower()) / f"{dt.date.today():%Y-%m}_nfse_{numero_nfse or numero}_{chave}.xml"
        caminho.write_text(xml, encoding="utf-8")
    alertas = _campo(d, "alertas") or []
    return {**base, "status": "autorizada", "numero": str(numero_nfse or numero), "chave": chave, "xml_path": str(caminho) if caminho else None,
            "link": (f"https://www.nfse.gov.br/consultapublica?chave={chave}" if nacional
                     else "https://notafiscal.sorocaba.sp.gov.br/notafiscal/paginas/portal/#/") if chave else None,
            "retorno": "NFS-e gerada" + (f" ({len(alertas)} alerta(s))" if alertas else "") + nota_extra}


def recuperar(con, n, chamar=None):
    """Envio anterior sem resposta: GET /dps/{Id} diz se a DPS virou NFS-e (testado na produção restrita 17/11/2026).
    Virou -> busca a NFS-e e devolve como autorizada. Não existe -> None (pode enviar)."""
    t = (n.get("servico") or {}).get("tentativa")
    if not t or not t.get("dps"):
        return None
    if chamar is None:
        cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
        chamar = lambda m, u, c: sefaz.chamar_rest(arq, senha, m, u, c)      # noqa: E731
    dest = _destino(con, n["empresa"])
    base_url = dest["url"]
    codigo, resp = chamar("GET", base_url + dest["dps"].format(id=t["dps"]), None)
    if codigo == 404:
        _guardar_tentativa(con, n, None)
        return None
    if codigo != 200:
        raise ValueError(f"Não consegui conferir no(a) {dest['nome']} se a nota anterior saiu (HTTP {codigo}). Tente de novo "
                         "em alguns minutos — não emita pelo site enquanto isso.")
    chave = re.sub(r"^NFS", "", str(_campo(json.loads(resp), "chaveAcesso", "chave") or ""))
    codigo, resp = chamar("GET", f"{base_url}/nfse/{chave}", None)
    if codigo != 200:
        raise ValueError(f"A NFS-e saiu (chave {chave}), mas não consegui baixar o XML agora (HTTP {codigo}). Clique em "
                         "“Consultar situação” de novo em alguns minutos.")
    _guardar_tentativa(con, n, None)
    return _autorizada(n, json.loads(resp), t["numero"], {"data_emissao": dt.date.today().isoformat()},
                       " (recuperada: o envio anterior ficou sem resposta)", nacional=dest["nacional"])


def consultar(con, n, rest=None):
    cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
    dest = _destino(con, n["empresa"])
    chamar = rest or (lambda m, u, c: sefaz.chamar_rest(arq, senha, m, u, c))
    codigo, resp = chamar("GET", f"{dest['url']}/nfse/{dig(n.get('chave'))}", None)
    return {"http": codigo, "ok": codigo == 200, "retorno": "NFS-e encontrada" if codigo == 200 else _erros(resp)}


def cancelar(con, n, motivo, rest=None):
    """Evento de cancelamento (e101101): pedido de registro de evento assinado, enviado em GZip+Base64."""
    cfg, cnpj, arq, senha = sefaz._credenciais(con, n["empresa"])
    dest = _destino(con, n["empresa"])
    amb = dest["amb"]
    ch = dig(n.get("chave"))
    if not ch:
        raise ValueError("Esta NFS-e não tem chave de acesso: cancele no site onde ela foi emitida e registre o cancelamento.")
    ident = f"PRE{ch}101101"
    ped = (f'<pedRegEvento xmlns="{NS}" versao="{VERSAO}"><infPedReg Id="{ident}"><tpAmb>{sefaz._tp_amb(amb)}</tpAmb>'
           f'<verAplic>Lumeris-ERP</verAplic><dhEvento>{(dt.datetime.now().astimezone() - dt.timedelta(minutes=2)).replace(microsecond=0).isoformat()}</dhEvento>'
           f'<CNPJAutor>{cnpj}</CNPJAutor><chNFSe>{ch}</chNFSe>'          # sem nPedRegEvento (Sefin 1.6.0)
           f'<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>1</cMotivo><xMotivo>{esc(motivo)[:255]}</xMotivo></e101101>'
           f'</infPedReg></pedRegEvento>')
    assinado = ped if rest else sefaz.assinar_documento(arq, senha, ped, "infPedReg", alg=dest.get("alg", "sha256"))
    chamar = rest or (lambda m, u, c: sefaz.chamar_rest(arq, senha, m, u, c))
    codigo, resp = chamar("POST", f"{dest['url']}/nfse/{ch}/eventos", json.dumps({"pedidoRegistroEventoXmlGZipB64": _gz64(assinado)}))
    if codigo not in (200, 201):
        raise ValueError(f"O(A) {dest['nome']} não cancelou: HTTP {codigo}: {_erros(resp)}. Se a mensagem pedir o aceite do "
                         "tomador, peça ao cliente que aceite o cancelamento no portal da nota e tente de novo.")
    # só vale como cancelada se o evento registrado for o cancelamento (e101101); outro evento = pedido pendente
    evento_xml = ""
    try:
        b64 = _campo(json.loads(resp), "eventoXmlGZipB64", "eventoXml")
        evento_xml = _de_gz64(b64) if b64 else ""
    except (ValueError, TypeError, OSError):
        pass
    if evento_xml and "<e101101>" not in evento_xml:
        tipo = (re.search(r"<(e\d{6})>", evento_xml) or [None, "?"])[1]
        raise ValueError(f"O(A) {dest['nome']} registrou o evento {tipo}, que NÃO é o cancelamento: a nota continua valendo. "
                         "Provavelmente o cancelamento depende de aceite do tomador ou de análise da prefeitura — "
                         "acompanhe no portal da nota.")
    if evento_xml:                                   # comprovante do cancelamento junto da nota
        from . import fiscal
        (fiscal._dir("emitidas", n["empresa"].lower()) / f"{dt.date.today():%Y-%m}_nfse_cancelamento_{ch}.xml").write_text(evento_xml, encoding="utf-8")
    return {"ok": True}


def validar_xsd(xml: str, pasta_xsd) -> list:
    """Confere o XML contra os esquemas oficiais (.xsd) com o .NET do Windows. Devolve a lista de erros (vazia = válido)."""
    import os
    import subprocess
    import tempfile
    from pathlib import Path
    script = r"""
$ErrorActionPreference='Stop'
$set = New-Object System.Xml.Schema.XmlSchemaSet
$set.XmlResolver = New-Object System.Xml.XmlUrlResolver
$rs = New-Object System.Xml.XmlReaderSettings
$rs.DtdProcessing = [System.Xml.DtdProcessing]::Ignore
$dsig = [System.Xml.XmlReader]::Create((Join-Path $env:LUM_XSD 'xmldsig-core-schema.xsd'), $rs)
[void]$set.Add('http://www.w3.org/2000/09/xmldsig#', $dsig)
$principal = Get-ChildItem -Path $env:LUM_XSD -Filter "$($env:LUM_RAIZ)_v*.xsd" | Sort-Object Name | Select-Object -Last 1
[void]$set.Add('http://www.sped.fazenda.gov.br/nfse', $principal.FullName)
$st = New-Object System.Xml.XmlReaderSettings
$st.ValidationType = [System.Xml.ValidationType]::Schema
$st.Schemas = $set
$erros = New-Object System.Collections.ArrayList
$st.add_ValidationEventHandler({ param($s, $e) [void]$erros.Add($e.Message) })
$r = [System.Xml.XmlReader]::Create($env:LUM_XML, $st)
while ($r.Read()) { }
$r.Close()
$erros | ForEach-Object { Write-Output $_ }
"""
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp, "doc.xml")
        f.write_text(xml, encoding="utf-8")
        r = subprocess.run([sefaz._shell(), "-NoProfile", "-NonInteractive", "-Command", script], capture_output=True, text=True,
                           env={**os.environ, "LUM_XSD": str(pasta_xsd), "LUM_XML": str(f),
                                "LUM_RAIZ": re.match(r"\s*(?:<\?xml[^>]*\?>\s*)?<(\w+)", xml).group(1)}, timeout=120,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode != 0:
        raise ValueError("Não foi possível validar o XML: " + (r.stderr or r.stdout)[-300:])
    return [x for x in r.stdout.splitlines() if x.strip()]


class Adaptador:
    """Provedor 'nacional' (NFS-e no Sistema Nacional) no bloco Fiscal."""
    def __init__(self, con, empresa, integracao):
        self.con, self.empresa, self.cfg = con, empresa, integracao

    def emitir(self, nota):
        return emitir(self.con, nota)

    def consultar(self, nota):
        return consultar(self.con, nota)

    def recuperar(self, nota):
        return recuperar(self.con, nota)

    def cancelar(self, nota):
        return cancelar(self.con, nota, nota.get("motivo") or "")

    def distribuir(self, _):
        raise ValueError("Recebimento pelo Sistema Nacional (ADN): use a integração de recebimento da SEFAZ para NF-e.")

    manifestar = distribuir
