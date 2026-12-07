"""DANFE em PDF (a "nota em PDF", como a do Conta Azul) gerado a partir do XML da NF-e, sem biblioteca externa.

Layout A4 retrato no modelo do DANFE (Manual de Orientação do Contribuinte, anexo II): cabeçalho com emitente, quadro
DANFE (entrada/saída, número, série, folha) e chave de acesso com código de barras Code 128-C; natureza da operação e
protocolo; destinatário; fatura/duplicatas; cálculo do imposto; transportador e volumes; produtos (com quebra de página);
dados adicionais. Nota cancelada leva a marca "CANCELADA" atravessando a página.

O PDF é escrito à mão (PDF 1.4, fontes Helvetica padrão com WinAnsi): só texto, linhas e retângulos."""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET

NS = {"n": "http://www.portalfiscal.inf.br/nfe"}
A4 = (595.28, 841.89)
MARGEM = 18

# ------------------------------------------------------------------ larguras da Helvetica (AFM), em milésimos do corpo
_W = dict(zip(" !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~",
              [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278] + [556] * 10 +
              [278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
               667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
               278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
               260, 334, 584]))
_SEM_ACENTO = str.maketrans("ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñºª°", "AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucnoao")


def largura(txt, tam, negrito=False):
    w = sum(_W.get(c, _W.get(c.translate(_SEM_ACENTO), 556)) for c in str(txt))
    return w * tam / 1000 * (1.04 if negrito else 1.0)


def cortar(txt, tam, maxw, negrito=False):
    txt = str(txt or "")
    if largura(txt, tam, negrito) <= maxw:
        return txt
    while txt and largura(txt + "…", tam, negrito) > maxw:
        txt = txt[:-1]
    return txt + "…"


def quebrar(txt, tam, maxw, negrito=False):
    """Linhas que cabem em maxw (quebra nas palavras; palavra maior que a linha é cortada em pedaços)."""
    out = []
    for par in str(txt or "").replace("\r", "").split("\n"):
        linha = ""
        for p in par.split(" "):
            t = (linha + " " + p) if linha else p
            if largura(t, tam, negrito) <= maxw:
                linha = t
                continue
            if linha:
                out.append(linha)
            while largura(p, tam, negrito) > maxw:
                k = len(p)
                while k > 1 and largura(p[:k], tam, negrito) > maxw:
                    k -= 1
                out.append(p[:k])
                p = p[k:]
            linha = p
        out.append(linha)
    return out


# ------------------------------------------------------------------ Code 128 (conjunto C: pares de dígitos)
_C128 = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 "
         "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 "
         "232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 "
         "313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 "
         "111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 "
         "111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 "
         "114311 411113 411311 113141 114131 311141 411131 211412 211214 211232").split()
_STOP = "2331112"
assert len(_C128) == 106 and all(sum(map(int, p)) == 11 for p in _C128)


def code128c(digitos):
    """Larguras (barra, espaço, barra…) do Code 128-C para uma quantidade par de dígitos (a chave tem 44)."""
    d = re.sub(r"\D", "", digitos)
    if len(d) % 2:
        d = "0" + d
    vals = [105] + [int(d[i:i + 2]) for i in range(0, len(d), 2)]
    soma = vals[0] + sum(v * i for i, v in enumerate(vals[1:], 1))
    vals.append(soma % 103)
    return "".join(_C128[v] for v in vals) + _STOP


# ------------------------------------------------------------------ escritor de PDF mínimo
def _pdf_txt(s):
    b = str(s).encode("cp1252", "replace")
    return b.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")


class Pagina:
    def __init__(self):
        self.ops = []

    def _y(self, y):                         # coordenadas da página de cima para baixo (mais fácil de desenhar)
        return A4[1] - y

    def ret(self, x, y, w, h, cinza=None, linha=0.6):
        if cinza is not None:
            self.ops.append(f"{cinza:.3f} g {x:.2f} {self._y(y + h):.2f} {w:.2f} {h:.2f} re f 0 g")
        if linha:
            self.ops.append(f"{linha:.2f} w {x:.2f} {self._y(y + h):.2f} {w:.2f} {h:.2f} re S")

    def linha(self, x1, y1, x2, y2, larg=0.6):
        self.ops.append(f"{larg:.2f} w {x1:.2f} {self._y(y1):.2f} m {x2:.2f} {self._y(y2):.2f} l S")

    def texto(self, x, y, txt, tam=7, negrito=False, alinhar="e", maxw=None):
        txt = str(txt if txt is not None else "")
        if maxw:
            txt = cortar(txt, tam, maxw, negrito)
        w = largura(txt, tam, negrito)
        if alinhar == "d":
            x -= w
        elif alinhar == "c":
            x -= w / 2
        self.ops.append(b"BT /" + (b"F2" if negrito else b"F1") + f" {tam:.2f} Tf {x:.2f} {self._y(y):.2f} Td (".encode() + _pdf_txt(txt) + b") Tj ET")

    def barras(self, x, y, h, larguras, modulo):
        cx, barra = x, True
        for c in larguras:
            w = int(c) * modulo
            if barra:
                self.ops.append(f"{cx:.3f} {self._y(y + h):.2f} {w:.3f} {h:.2f} re f")
            cx += w
            barra = not barra

    def marca(self, txt, tam=110):
        """Texto grande em diagonal, cinza claro (desenhado antes do resto para ficar por baixo)."""
        w = largura(txt, tam, True)
        cx, cy = A4[0] / 2, A4[1] / 2
        c, s = 0.766, 0.643                    # 40 graus
        x0, y0 = cx - (w / 2) * c + (tam / 3) * s, cy - (w / 2) * s - (tam / 3) * c
        self.ops.insert(0, b"0.85 g BT /F2 " + f"{tam} Tf {c} {s} {-s} {c} {x0:.2f} {y0:.2f} Tm (".encode() + _pdf_txt(txt) + b") Tj ET 0 g")

    def conteudo(self):
        return b"\n".join(o if isinstance(o, bytes) else o.encode() for o in self.ops)


def montar_pdf(paginas, titulo="DANFE"):
    objs = []

    def add(b):
        objs.append(b if isinstance(b, bytes) else b.encode("latin-1"))
        return len(objs)

    f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    pai = len(objs) + 1 + 2 * len(paginas)            # número do objeto /Pages (vem depois das páginas)
    kids = []
    for p in paginas:
        c = p.conteudo()
        cid = add(b"<< /Length " + str(len(c)).encode() + b" >>\nstream\n" + c + b"\nendstream")
        kids.append(add(f"<< /Type /Page /Parent {pai} 0 R /MediaBox [0 0 {A4[0]} {A4[1]}] /Contents {cid} 0 R "
                        f"/Resources << /Font << /F1 {f1} 0 R /F2 {f2} 0 R >> >> >>"))
    assert add(f"<< /Type /Pages /Kids [{' '.join(f'{k} 0 R' for k in kids)}] /Count {len(kids)} >>") == pai
    cat = add(f"<< /Type /Catalog /Pages {pai} 0 R >>")
    info = add(b"<< /Title (" + _pdf_txt(titulo) + b") /Producer (Lumeris Financeiro) >>")
    out, ofs = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"), []
    for i, o in enumerate(objs, 1):
        ofs.append(len(out))
        out += f"{i} 0 obj\n".encode() + o + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode() + b"".join(f"{o:010d} 00000 n \n".encode() for o in ofs)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root {cat} 0 R /Info {info} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return bytes(out)


# ------------------------------------------------------------------ leitura do XML
def _t(el, caminho, padrao=""):
    if el is None:
        return padrao
    x = el.find(caminho, NS)
    return (x.text or "").strip() if x is not None and x.text else padrao


def ler_xml(xml):
    from .nfe import xml_seguro                  # recusa DOCTYPE/ENTITY (auditoria 18/11/2026, B1)
    raiz = xml_seguro(xml)
    inf = raiz.find(".//n:infNFe", NS)
    if inf is None:
        raise ValueError("O XML não é de uma NF-e (falta infNFe).")
    ide, emit, dest, tot = (inf.find(f"n:{k}", NS) for k in ("ide", "emit", "dest", "total"))
    icms = tot.find("n:ICMSTot", NS) if tot is not None else None
    end = lambda e, k: {c: _t(e, f"n:{k}/n:{c}") for c in ("xLgr", "nro", "xCpl", "xBairro", "xMun", "UF", "CEP", "fone")}  # noqa: E731
    itens = []
    for det in inf.findall("n:det", NS):
        p, imp = det.find("n:prod", NS), det.find("n:imposto", NS)
        ic = imp.find("n:ICMS", NS) if imp is not None else None
        ic = list(ic)[0] if ic is not None and len(ic) else None
        ipi = imp.find("n:IPI/n:IPITrib", NS) if imp is not None else None
        itens.append({"codigo": _t(p, "n:cProd"), "descricao": _t(p, "n:xProd"), "ncm": _t(p, "n:NCM"), "cfop": _t(p, "n:CFOP"),
                      "un": _t(p, "n:uCom"), "qtd": _t(p, "n:qCom"), "v_unit": _t(p, "n:vUnCom"), "v_total": _t(p, "n:vProd"),
                      "cst": _t(ic, "n:orig") + (_t(ic, "n:CST") or _t(ic, "n:CSOSN")), "bc_icms": _t(ic, "n:vBC"),
                      "v_icms": _t(ic, "n:vICMS"), "p_icms": _t(ic, "n:pICMS"), "v_ipi": _t(ipi, "n:vIPI"), "p_ipi": _t(ipi, "n:pIPI"),
                      "info": _t(det, "n:infAdProd")})
    transp = inf.find("n:transp", NS)
    vol = transp.find("n:vol", NS) if transp is not None else None
    prot = raiz.find(".//n:protNFe/n:infProt", NS)
    return {
        "chave": (inf.get("Id") or "").replace("NFe", ""),
        "numero": _t(ide, "n:nNF"), "serie": _t(ide, "n:serie"), "emissao": _t(ide, "n:dhEmi") or _t(ide, "n:dEmi"),
        "saida": _t(ide, "n:dhSaiEnt"), "tipo": _t(ide, "n:tpNF", "1"), "natureza": _t(ide, "n:natOp"), "amb": _t(ide, "n:tpAmb", "1"),
        "emit": {"nome": _t(emit, "n:xNome"), "fantasia": _t(emit, "n:xFant"), "doc": _t(emit, "n:CNPJ") or _t(emit, "n:CPF"),
                 "ie": _t(emit, "n:IE"), "iest": _t(emit, "n:IEST"), **end(emit, "enderEmit")},
        "dest": {"nome": _t(dest, "n:xNome"), "doc": _t(dest, "n:CNPJ") or _t(dest, "n:CPF") or _t(dest, "n:idEstrangeiro"),
                 "ie": _t(dest, "n:IE"), **end(dest, "enderDest")},
        "total": {k: _t(icms, f"n:{k}") for k in ("vBC", "vICMS", "vBCST", "vST", "vProd", "vFrete", "vSeg", "vDesc", "vOutro",
                                                   "vIPI", "vNF", "vTotTrib", "vFCP", "vFCPST")},
        "fatura": {k: _t(inf, f"n:cobr/n:fat/n:{k}") for k in ("nFat", "vOrig", "vDesc", "vLiq")},
        "duplicatas": [{"n": _t(d, "n:nDup"), "venc": _t(d, "n:dVenc"), "valor": _t(d, "n:vDup")} for d in inf.findall("n:cobr/n:dup", NS)],
        "pagamentos": [{"forma": _t(d, "n:tPag"), "valor": _t(d, "n:vPag")} for d in inf.findall("n:pag/n:detPag", NS)],
        "transp": {"mod": _t(transp, "n:modFrete"), "nome": _t(transp, "n:transporta/n:xNome"), "doc": _t(transp, "n:transporta/n:CNPJ") or _t(transp, "n:transporta/n:CPF"),
                   "ie": _t(transp, "n:transporta/n:IE"), "ender": _t(transp, "n:transporta/n:xEnder"), "mun": _t(transp, "n:transporta/n:xMun"),
                   "uf": _t(transp, "n:transporta/n:UF"), "placa": _t(transp, "n:veicTransp/n:placa"),
                   "qvol": _t(vol, "n:qVol"), "esp": _t(vol, "n:esp"), "marca": _t(vol, "n:marca"), "nvol": _t(vol, "n:nVol"),
                   "pesol": _t(vol, "n:pesoL"), "pesob": _t(vol, "n:pesoB")},
        "info": _t(inf, "n:infAdic/n:infCpl"), "fisco": _t(inf, "n:infAdic/n:infAdFisco"),
        "protocolo": _t(prot, "n:nProt"), "dh_protocolo": _t(prot, "n:dhRecbto"), "itens": itens,
    }


# ------------------------------------------------------------------ formatação
def _num(v, casas=2):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return ""
    s = f"{x:,.{casas}f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def _qtd(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return str(v or "")
    return _num(x, 4).rstrip("0").rstrip(",") if x != int(x) else _num(x, 0)


def _doc(v):
    d = re.sub(r"\D", "", v or "")
    if len(d) == 14:
        return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}"
    if len(d) == 11:
        return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}"
    return v or ""


def _data(v):
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", v or "")
    return f"{m.group(3)}/{m.group(2)}/{m.group(1)}" if m else ""


def _hora(v):
    m = re.search(r"T(\d{2}:\d{2}:\d{2})", v or "")
    return m.group(1) if m else ""


def _cep(v):
    d = re.sub(r"\D", "", v or "")
    return f"{d[:5]}-{d[5:]}" if len(d) == 8 else v or ""


def _chave_fmt(c):
    return " ".join(c[i:i + 4] for i in range(0, len(c), 4))


MOD_FRETE = {"0": "0 - Por conta do Remetente", "1": "1 - Por conta do Destinatário", "2": "2 - Por conta de Terceiros",
             "3": "3 - Próprio por conta do Remetente", "4": "4 - Próprio por conta do Destinatário", "9": "9 - Sem Frete"}


# ------------------------------------------------------------------ desenho
def _campo(p, x, y, w, h, rotulo, valor, tam=8, negrito=False, alinhar="e"):
    """Caixa com o rótulo pequeno em cima e o valor embaixo (o padrão de todas as caixas do DANFE)."""
    p.ret(x, y, w, h)
    if getattr(p, "tema", None):              # visual da marca (nota_marca.py): rótulo cinza
        p.escrever(x + 2.5, y + 6.5, rotulo.upper(), 5, cor="#76766D", maxw=w - 4)
    else:
        p.texto(x + 2, y + 6.5, rotulo.upper(), 5.2, maxw=w - 4)
    if alinhar == "d":
        p.texto(x + w - 3, y + h - 4, valor, tam, negrito, "d", maxw=w - 5)
    elif alinhar == "c":
        p.texto(x + w / 2, y + h - 4, valor, tam, negrito, "c", maxw=w - 5)
    else:
        p.texto(x + 3, y + h - 4, valor, tam, negrito, maxw=w - 5)


def _secao(p, x, y, titulo):
    if getattr(p, "tema", None):              # marcador amarelo antes do título
        p.caixa(x, y + 0.5, 3, 7, "#FBBF07")
        p.texto(x + 6, y + 6.5, titulo, 6.8, True)
        return y + 9
    p.texto(x, y + 6, titulo, 6.5, True)
    return y + 8


# colunas dos produtos: (rótulo, largura, chave, alinhar)
COLUNAS = [("CÓDIGO", 46, "codigo", "e"), ("DESCRIÇÃO DO PRODUTO / SERVIÇO", 169.03, "descricao", "e"), ("NCM/SH", 34, "ncm", "c"),
           ("CST", 20, "cst", "c"), ("CFOP", 21, "cfop", "c"), ("UN", 24, "un", "c"), ("QTD", 32, "qtd", "d"),
           ("V. UNIT.", 38, "v_unit", "d"), ("V. TOTAL", 40, "v_total", "d"), ("BC ICMS", 37, "bc_icms", "d"),
           ("V. ICMS", 32, "v_icms", "d"), ("V. IPI", 26, "v_ipi", "d"), ("%ICMS", 21.28, "p_icms", "d"), ("%IPI", 18.97, "p_ipi", "d")]


def _valor_item(i, k):
    v = i.get(k)
    if k == "qtd":
        return _qtd(v)
    if k in ("v_unit",):
        return _num(v, 4 if v and len(v.split(".")[-1]) > 2 and float(v) != round(float(v), 2) else 2)
    if k in ("v_total", "bc_icms", "v_icms", "v_ipi", "p_icms", "p_ipi"):
        return _num(v) if v else ""
    return v or ""


ALT_CAB_MARCA = 114          # cabeçalho com logo e QR Code (o neutro tem 96)


def _cabecalho_marca(p, n, folha, folhas):
    """Cabeçalho com a marca (25/11/2026): logo no quadro do emitente e QR Code da consulta ao lado da chave.
    Mesmos quadros do DANFE: emitente | DANFE (entrada/saída, nº, série, folha) | código de barras, chave e consulta."""
    from .nota_marca import AMARELO, CINZA, url_nfe
    x0, y, W = MARGEM, MARGEM, A4[0] - 2 * MARGEM
    e = n["emit"]
    w1, w2 = 232, 92
    w3 = W - w1 - w2
    h = ALT_CAB_MARCA
    p.faixa_topo(x0, W)
    p.ret(x0, y, w1, h)
    p.escrever(x0 + 3, y + 7, "IDENTIFICAÇÃO DO EMITENTE", 5, cor=CINZA)
    p.logo(x0 + 30, y + 11, w1 - 60, 44)
    ly = y + 64
    p.texto(x0 + w1 / 2, ly, e["nome"], 8.2, True, "c", maxw=w1 - 10)
    endereco = ", ".join(x for x in (e["xLgr"], e["nro"], e["xCpl"]) if x)
    for k, ln in enumerate([endereco, f"{e['xBairro']} - CEP {_cep(e['CEP'])} - {e['xMun']}/{e['UF']}".strip(" -"),
                            f"Fone: {e['fone']}" if e["fone"] else ""]):
        if ln:
            p.texto(x0 + w1 / 2, ly + 11 + k * 9, ln, 6.8, alinhar="c", maxw=w1 - 8)
    xd = x0 + w1
    p.ret(xd, y, w2, h)
    p.texto(xd + w2 / 2, y + 18, "DANFE", 14, True, "c")
    p.escrever(xd + w2 / 2, y + 27, "Documento Auxiliar da", 5.8, cor=CINZA, alinhar="c")
    p.escrever(xd + w2 / 2, y + 34, "Nota Fiscal Eletrônica", 5.8, cor=CINZA, alinhar="c")
    p.texto(xd + 8, y + 48, "0 - ENTRADA", 6.3)
    p.texto(xd + 8, y + 56, "1 - SAÍDA", 6.3)
    p.caixa(xd + w2 - 25, y + 42, 16, 17, AMARELO)
    p.texto(xd + w2 - 17, y + 55, n["tipo"], 11, True, "c")
    p.texto(xd + w2 / 2, y + 76, f"Nº {int(n['numero'] or 0):,}".replace(",", "."), 10, True, "c")
    p.texto(xd + w2 / 2, y + 88, f"SÉRIE {n['serie']}", 8, True, "c")
    p.escrever(xd + w2 / 2, y + 100, f"FOLHA {folha}/{folhas}", 6.8, cor=CINZA, alinhar="c")
    xc = xd + w2
    p.ret(xc, y, w3, 38)
    if len(n["chave"]) == 44:
        bar = code128c(n["chave"])
        mod = (w3 - 16) / sum(int(c) for c in bar)
        p.barras(xc + 8, y + 5, 28, bar, mod)
    _campo(p, xc, y + 38, w3, 22, "Chave de acesso", _chave_fmt(n["chave"]), 7.6, True, "c")
    p.ret(xc, y + 60, w3, h - 60)
    lado = h - 60 - 6
    if len(n["chave"]) == 44:
        p.qr_url(xc + w3 - lado - 3, y + 63, lado, url_nfe(n["chave"]))
    tw = w3 - lado - 14
    for k, ln in enumerate(quebrar("Consulta de autenticidade: aponte a câmera para o QR Code ou informe a chave de acesso "
                                   "em www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora.", 6.4, tw)[:5]):
        p.texto(xc + 6, y + 72 + k * 8.6, ln, 6.4)
    y += h
    prot = f"{n['protocolo']} - {_data(n['dh_protocolo'])} {_hora(n['dh_protocolo'])}".strip(" -") if n["protocolo"] else ""
    _campo(p, x0, y, w1 + w2, 22, "Natureza da operação", n["natureza"])
    _campo(p, x0 + w1 + w2, y, w3, 22, "Protocolo de autorização de uso", prot, alinhar="c")
    y += 22
    w = W / 3
    _campo(p, x0, y, w, 22, "Inscrição estadual", e["ie"])
    _campo(p, x0 + w, y, w, 22, "Insc. estadual do subst. tributário", e["iest"])
    _campo(p, x0 + 2 * w, y, w, 22, "CNPJ / CPF", _doc(e["doc"]))
    return y + 22


def _cabecalho(p, n, folha, folhas):
    if getattr(p, "tema", None):
        return _cabecalho_marca(p, n, folha, folhas)
    x0, y, W = MARGEM, MARGEM, A4[0] - 2 * MARGEM
    e = n["emit"]
    # emitente | DANFE | chave
    w1, w2 = 232, 92
    w3 = W - w1 - w2
    h = 96
    p.ret(x0, y, w1, h)
    p.texto(x0 + 3, y + 7, "IDENTIFICAÇÃO DO EMITENTE", 5.2)
    ly = y + 22
    for k, ln in enumerate(quebrar(e["nome"], 10, w1 - 10, True)[:2]):
        p.texto(x0 + w1 / 2, ly + k * 12, ln, 10, True, "c")
    ly += 12 * min(2, len(quebrar(e["nome"], 10, w1 - 10, True))) + 6
    endereco = ", ".join(x for x in (e["xLgr"], e["nro"], e["xCpl"]) if x)
    for k, ln in enumerate([endereco, f"{e['xBairro']} - CEP {_cep(e['CEP'])}".strip(" -"), f"{e['xMun']} - {e['UF']}",
                            f"Fone: {e['fone']}" if e["fone"] else ""]):
        if ln:
            p.texto(x0 + w1 / 2, ly + k * 9.5, ln, 7.2, alinhar="c", maxw=w1 - 8)
    xd = x0 + w1
    p.ret(xd, y, w2, h)
    p.texto(xd + w2 / 2, y + 16, "DANFE", 13, True, "c")
    p.texto(xd + w2 / 2, y + 25, "Documento Auxiliar da", 6, alinhar="c")
    p.texto(xd + w2 / 2, y + 32, "Nota Fiscal Eletrônica", 6, alinhar="c")
    p.texto(xd + 8, y + 45, "0 - ENTRADA", 6.5)
    p.texto(xd + 8, y + 53, "1 - SAÍDA", 6.5)
    p.ret(xd + w2 - 24, y + 39, 15, 16)
    p.texto(xd + w2 - 16.5, y + 51, n["tipo"], 11, True, "c")
    p.texto(xd + w2 / 2, y + 68, f"Nº {int(n['numero'] or 0):,}".replace(",", "."), 9.5, True, "c")
    p.texto(xd + w2 / 2, y + 79, f"SÉRIE {n['serie']}", 8, True, "c")
    p.texto(xd + w2 / 2, y + 90, f"FOLHA {folha}/{folhas}", 7, alinhar="c")
    xc = xd + w2
    p.ret(xc, y, w3, 42)
    if len(n["chave"]) == 44:
        bar = code128c(n["chave"])
        mod = (w3 - 16) / sum(int(c) for c in bar)
        p.barras(xc + 8, y + 5, 32, bar, mod)
    _campo(p, xc, y + 42, w3, 24, "Chave de acesso", _chave_fmt(n["chave"]), 7.6, True, "c")
    p.ret(xc, y + 66, w3, 30)
    p.texto(xc + w3 / 2, y + 77, "Consulta de autenticidade no portal nacional da NF-e", 6.6, alinhar="c")
    p.texto(xc + w3 / 2, y + 86, "www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora", 6.6, alinhar="c")
    y += h
    prot = f"{n['protocolo']} - {_data(n['dh_protocolo'])} {_hora(n['dh_protocolo'])}".strip(" -") if n["protocolo"] else ""
    _campo(p, x0, y, w1 + w2, 22, "Natureza da operação", n["natureza"])
    _campo(p, x0 + w1 + w2, y, w3, 22, "Protocolo de autorização de uso", prot, alinhar="c")
    y += 22
    w = W / 3
    _campo(p, x0, y, w, 22, "Inscrição estadual", e["ie"])
    _campo(p, x0 + w, y, w, 22, "Insc. estadual do subst. tributário", e["iest"])
    _campo(p, x0 + 2 * w, y, w, 22, "CNPJ / CPF", _doc(e["doc"]))
    return y + 22


def _corpo_pagina1(p, n, y):
    x0, W = MARGEM, A4[0] - 2 * MARGEM
    d, t, tr = n["dest"], n["total"], n["transp"]
    y = _secao(p, x0, y + 3, "DESTINATÁRIO / REMETENTE")
    _campo(p, x0, y, 320, 21, "Nome / razão social", d["nome"])
    _campo(p, x0 + 320, y, 140, 21, "CNPJ / CPF", _doc(d["doc"]), alinhar="c")
    _campo(p, x0 + 460, y, W - 460, 21, "Data da emissão", _data(n["emissao"]), alinhar="c")
    y += 21
    _campo(p, x0, y, 260, 21, "Endereço", ", ".join(x for x in (d["xLgr"], d["nro"], d["xCpl"]) if x))
    _campo(p, x0 + 260, y, 130, 21, "Bairro / distrito", d["xBairro"])
    _campo(p, x0 + 390, y, 70, 21, "CEP", _cep(d["CEP"]), alinhar="c")
    _campo(p, x0 + 460, y, W - 460, 21, "Data da saída / entrada", _data(n["saida"]), alinhar="c")
    y += 21
    _campo(p, x0, y, 210, 21, "Município", d["xMun"])
    _campo(p, x0 + 210, y, 110, 21, "Fone / fax", d["fone"])
    _campo(p, x0 + 320, y, 30, 21, "UF", d["UF"], alinhar="c")
    _campo(p, x0 + 350, y, 110, 21, "Inscrição estadual", d["ie"])
    _campo(p, x0 + 460, y, W - 460, 21, "Hora da saída / entrada", _hora(n["saida"]), alinhar="c")
    y += 21
    # fatura / duplicatas
    if n["duplicatas"] or n["fatura"].get("nFat"):
        y = _secao(p, x0, y + 3, "FATURA / DUPLICATAS")
        dups = n["duplicatas"]
        por_linha, cw = 6, W / 6
        linhas = (len(dups) + por_linha - 1) // por_linha
        p.ret(x0, y, W, 18 * linhas + (12 if n["fatura"].get("nFat") else 0))
        yy = y
        if n["fatura"].get("nFat"):
            f = n["fatura"]
            p.texto(x0 + 3, y + 9, f"Fatura {f['nFat']} · valor original R$ {_num(f['vOrig'])} · desconto R$ {_num(f['vDesc'] or 0)} · líquido R$ {_num(f['vLiq'])}", 6.5)
            yy += 12
        for k, dp in enumerate(dups):
            cx, cy = x0 + (k % por_linha) * cw, yy + (k // por_linha) * 18
            p.texto(cx + 3, cy + 7, f"Nº {dp['n']}", 6.2)
            p.texto(cx + 3, cy + 15, f"{_data(dp['venc'])}  R$ {_num(dp['valor'])}", 6.6, True, maxw=cw - 5)
        y += 18 * linhas + (12 if n["fatura"].get("nFat") else 0)
    # cálculo do imposto
    y = _secao(p, x0, y + 3, "CÁLCULO DO IMPOSTO")
    cw = W / 6
    for k, (r, c) in enumerate((("Base de cálc. do ICMS", "vBC"), ("Valor do ICMS", "vICMS"), ("Base cálc. ICMS ST", "vBCST"),
                               ("Valor do ICMS subst.", "vST"), ("V. aprox. tributos", "vTotTrib"), ("Valor total dos produtos", "vProd"))):
        _campo(p, x0 + k * cw, y, cw, 21, r, _num(t[c] or 0), alinhar="d")
    y += 21
    for k, (r, c) in enumerate((("Valor do frete", "vFrete"), ("Valor do seguro", "vSeg"), ("Desconto", "vDesc"),
                               ("Outras despesas", "vOutro"), ("Valor total do IPI", "vIPI"), ("Valor total da nota", "vNF"))):
        if c == "vNF" and getattr(p, "tema", None):
            p.destaque(x0 + k * cw, y, cw, 21, r, "R$ " + _num(t[c] or 0), 9.5)
            continue
        _campo(p, x0 + k * cw, y, cw, 21, r, _num(t[c] or 0), negrito=c == "vNF", alinhar="d")
    y += 21
    # transportador
    y = _secao(p, x0, y + 3, "TRANSPORTADOR / VOLUMES TRANSPORTADOS")
    _campo(p, x0, y, 190, 21, "Nome / razão social", tr["nome"])
    _campo(p, x0 + 190, y, 120, 21, "Frete por conta", MOD_FRETE.get(tr["mod"], tr["mod"]), 6.6)
    _campo(p, x0 + 310, y, 60, 21, "Placa do veículo", tr["placa"], alinhar="c")
    _campo(p, x0 + 370, y, 90, 21, "CNPJ / CPF", _doc(tr["doc"]), alinhar="c")
    _campo(p, x0 + 460, y, W - 460, 21, "Inscrição estadual", tr["ie"])
    y += 21
    _campo(p, x0, y, 250, 21, "Endereço", tr["ender"])
    _campo(p, x0 + 250, y, 180, 21, "Município", tr["mun"])
    _campo(p, x0 + 430, y, 30, 21, "UF", tr["uf"], alinhar="c")
    _campo(p, x0 + 460, y, W - 460, 21, "Quantidade", tr["qvol"], alinhar="d")
    y += 21
    cw = W / 5
    for k, (r, v) in enumerate((("Espécie", tr["esp"]), ("Marca", tr["marca"]), ("Numeração", tr["nvol"]),
                               ("Peso bruto", _num(tr["pesob"], 3) if tr["pesob"] else ""), ("Peso líquido", _num(tr["pesol"], 3) if tr["pesol"] else ""))):
        _campo(p, x0 + k * cw, y, cw, 21, r, v, alinhar="d" if k >= 3 else "e")
    return y + 21


def _cab_produtos(p, y):
    x, W = MARGEM, A4[0] - 2 * MARGEM
    y = _secao(p, x, y + 3, "DADOS DOS PRODUTOS / SERVIÇOS")
    p.ret(x, y, W, 14, cinza=0.92)
    for rot, w, _, _ in COLUNAS:
        p.ret(x, y, w, 14, linha=0.4)
        p.texto(x + w / 2, y + 9.2, rot, 5, True, "c", maxw=w - 2)
        x += w
    return y + 14


def _altura_item(i):
    linhas = quebrar(i["descricao"] + (f" — {i['info']}" if i.get("info") else ""), 6.2, COLUNAS[1][1] - 4)
    return max(1, len(linhas)) * 7.4 + 4, linhas


def _item(p, y, i, linhas, h):
    x = MARGEM
    for rot, w, k, al in COLUNAS:
        p.ret(x, y, w, h, linha=0.3)
        if k == "descricao":
            for j, ln in enumerate(linhas):
                p.texto(x + 2, y + 8 + j * 7.4, ln, 6.2)
        else:
            v = _valor_item(i, k)
            if al == "d":
                p.texto(x + w - 2, y + 8, v, 6.2, alinhar="d", maxw=w - 3)
            elif al == "c":
                p.texto(x + w / 2, y + 8, v, 6.2, alinhar="c", maxw=w - 3)
            else:
                p.texto(x + 2, y + 8, v, 6.2, maxw=w - 3)
        x += w


def _adicionais(p, n, y, h):
    x0, W = MARGEM, A4[0] - 2 * MARGEM
    y = _secao(p, x0, y + 3, "DADOS ADICIONAIS")
    p.ret(x0, y, W * 0.66, h)
    p.ret(x0 + W * 0.66, y, W * 0.34, h)
    p.texto(x0 + 2, y + 6.5, "INFORMAÇÕES COMPLEMENTARES", 5.2)
    p.texto(x0 + W * 0.66 + 2, y + 6.5, "RESERVADO AO FISCO", 5.2)
    texto = n["info"] + ("\n" + n["fisco"] if n["fisco"] else "")
    for k, ln in enumerate(quebrar(texto, 6.3, W * 0.66 - 6)[: int((h - 10) / 7.6)]):
        p.texto(x0 + 3, y + 15 + k * 7.6, ln, 6.3)


def gerar(xml, cancelada=False, marca=None):
    """PDF do DANFE (bytes) a partir do XML da NF-e (nfeProc ou NFe). marca = empresa emitente com logo (nota_marca)."""
    n = ler_xml(xml)
    titulo = f"DANFE NF-e {n['numero']} - {n['emit']['nome']}"
    pgs = paginas(xml, cancelada, marca)
    if getattr(pgs[0], "tema", None):
        from .pdfdoc import montar
        return montar(pgs, titulo)
    return montar_pdf(pgs, titulo)


def paginas(xml, cancelada=False, marca=None) -> list:
    """Páginas do DANFE (objetos Pagina, A4 retrato) — também usadas dentro da entrega técnica (17/11/2026)."""
    n = ler_xml(xml)
    tema, nova = None, Pagina
    if marca:
        from . import nota_marca
        tema = nota_marca.tema(marca)
        if tema:
            nova = lambda: nota_marca.PaginaMarca(tema)      # noqa: E731
    alt_adic = 92
    fim_pagina = A4[1] - MARGEM - (8 if tema else 0)                    # com marca: rodapé de 8 pt
    # distribui os itens nas páginas: a 1ª tem os quadros completos, as outras só o cabeçalho
    medidas = [_altura_item(i) for i in n["itens"]]
    paginas_itens, atual, livre = [], [], None
    p_teste = nova()
    topo1 = _corpo_pagina1(p_teste, n, _cabecalho(p_teste, n, 1, 1)) + 25
    livre = fim_pagina - alt_adic - 14 - topo1
    cab = 140 + (ALT_CAB_MARCA - 96 if tema else 0)
    for k, (h, _) in enumerate(medidas):
        if h > livre and atual:
            paginas_itens.append(atual)
            atual, livre = [], fim_pagina - (MARGEM + cab) - 25          # cabeçalho + títulos dos produtos (25)
        atual.append(k)
        livre -= h
    paginas_itens.append(atual)
    total = len(paginas_itens)
    paginas = []
    for pi, idx in enumerate(paginas_itens, 1):
        p = nova()
        if tema:
            p.rodape(MARGEM, A4[0] - 2 * MARGEM, f"{tema['nome']} · documento gerado pelo Lumeris Financeiro a partir do XML "
                                                 "autorizado pela SEFAZ")
        y = _cabecalho(p, n, pi, total)
        if pi == 1:
            y = _corpo_pagina1(p, n, y)
        y = _cab_produtos(p, y)
        for k in idx:
            h, linhas = medidas[k]
            _item(p, y, n["itens"][k], linhas, h)
            y += h
        fundo = (fim_pagina - alt_adic - 8 - 3) if pi == 1 else fim_pagina
        if tema and fundo - y > 4:                # com marca: colunas dos produtos seguem até o fim do quadro
            x = MARGEM
            for _, w, _, _ in COLUNAS:
                p.ret(x, y, w, fundo - y, linha=0.3)
                x += w
        if pi == 1:
            _adicionais(p, n, fim_pagina - alt_adic - 8, alt_adic)
        if cancelada:
            p.marca("CANCELADA")
        elif n["amb"] == "2":
            p.marca("SEM VALOR FISCAL", 64)
        paginas.append(p)
    return paginas


def gerar_resumo(dados, cancelada=False):
    """Nota sem XML completo (só o resumo da SEFAZ): uma página com o que se sabe e o aviso."""
    p = Pagina()
    x, y = MARGEM + 10, MARGEM + 30
    p.texto(x, y, "NF-e – RESUMO (XML completo não disponível)", 14, True)
    linhas = [("Emitente", dados.get("emitente")), ("CNPJ do emitente", _doc(dados.get("emitente_cnpj"))), ("Número", dados.get("numero")),
              ("Emissão", _data(dados.get("emissao"))), ("Valor", "R$ " + _num(dados.get("valor") or 0)), ("Chave de acesso", _chave_fmt(dados.get("chave") or "")),
              ("Situação", "Cancelada pelo emitente" if cancelada else "Autorizada")]
    for k, (r, v) in enumerate(linhas):
        p.texto(x, y + 34 + k * 30, r.upper(), 7)
        p.texto(x, y + 47 + k * 30, v or "—", 11, True)
    p.texto(x, y + 47 + len(linhas) * 30 + 10, "A SEFAZ entrega o XML completo depois da ciência da operação. Consulte a nota pela chave em www.nfe.fazenda.gov.br.", 8)
    if cancelada:
        p.marca("CANCELADA")
    return montar_pdf([p], f"NF-e {dados.get('numero')} - {dados.get('emitente')}")
