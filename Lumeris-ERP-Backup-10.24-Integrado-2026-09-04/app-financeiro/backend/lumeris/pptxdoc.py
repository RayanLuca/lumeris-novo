"""PowerPoint (.pptx) sem biblioteca externa (30/11/2026) — a entrega técnica editável.

PaginaPPT tem os mesmos métodos da PaginaRica (pdfdoc.py): o mesmo código de desenho (entrega_pdf.py) monta o PDF e
o PPT, então os dois saem iguais. Textos viram caixas de texto editáveis (Arial, mesma medida da Helvetica do PDF),
fotos viram imagens (recorte "preencher" feito pelo próprio PowerPoint, dá para ajustar), formas viram formas.
O arquivo é um ZIP com o XML mínimo do formato (OOXML / ECMA-376)."""
from __future__ import annotations

import io
import struct
import zipfile
import zlib
from xml.sax.saxutils import escape

from .danfe import cortar, largura, quebrar
from .pdfdoc import PAISAGEM, Imagem

EMU = 12700                     # 1 ponto
FONTE = "Arial"
NS = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
      'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"')
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"


def _e(v) -> int:
    return int(round(v * EMU))


def _cor(hexa) -> str:
    return hexa.lstrip("#").upper()[:6]


def _txt(t) -> str:
    t = "".join(c for c in str(t) if c in "\t" or ord(c) >= 32)
    return escape(t)


def _preenche(cor):
    return f'<a:solidFill><a:srgbClr val="{_cor(cor)}"/></a:solidFill>' if cor else "<a:noFill/>"


def _linha(cor, larg):
    return f'<a:ln w="{_e(larg)}" cap="rnd">{_preenche(cor)}</a:ln>' if cor else "<a:ln><a:noFill/></a:ln>"


def png_qr(matriz, px=8) -> bytes:
    """PNG cinza 8 bits do QR Code (preto no branco), para virar imagem no PPT."""
    n = len(matriz)
    linhas = b""
    for linha in matriz:
        lin = b"\x00" + b"".join((b"\x00" if v else b"\xff") * px for v in linha)
        linhas += lin * px

    def bloco(tipo, dados):
        return struct.pack(">I", len(dados)) + tipo + dados + struct.pack(">I", zlib.crc32(tipo + dados) & 0xFFFFFFFF)
    lado = n * px
    return (b"\x89PNG\r\n\x1a\n" + bloco(b"IHDR", struct.pack(">IIBBBBB", lado, lado, 8, 0, 0, 0, 0))
            + bloco(b"IDAT", zlib.compress(linhas, 9)) + bloco(b"IEND", b""))


class PaginaPPT:
    """Um slide. Coordenadas em pontos, y de cima para baixo (como na PaginaRica)."""
    def __init__(self, tamanho=PAISAGEM):
        self.tamanho = tamanho
        self.itens = []         # ("xml", texto) | ("img", Imagem, xml com {RID}) | ("link", url, xml com {RID})
        self._id = 1

    def _novo_id(self):
        self._id += 1
        return self._id

    def _xfrm(self, x, y, w, h, extra=""):
        return f'<a:xfrm{extra}><a:off x="{_e(x)}" y="{_e(y)}"/><a:ext cx="{max(_e(w), 0)}" cy="{max(_e(h), 0)}"/></a:xfrm>'

    def _forma(self, nome, x, y, w, h, geom, preenche, linha, extra_xfrm="", hlink=""):
        i = self._novo_id()
        return (f'<p:sp><p:nvSpPr><p:cNvPr id="{i}" name="{nome} {i}">{hlink}</p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
                f'<p:spPr>{self._xfrm(x, y, w, h, extra_xfrm)}{geom}{preenche}{linha}</p:spPr></p:sp>')

    # ------------------------------------------------------------------ formas
    def caixa(self, x, y, w, h, cor, borda=None, larg=0.8):
        self.itens.append(("xml", self._forma("Retângulo", x, y, w, h, '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>',
                                              _preenche(cor), _linha(borda, larg))))

    def traco(self, x1, y1, x2, y2, cor="#000000", larg=1.0):
        flip = ' flipV="1"' if (x2 - x1) * (y2 - y1) < 0 else ""
        self.itens.append(("xml", self._forma("Linha", min(x1, x2), min(y1, y2), abs(x2 - x1), abs(y2 - y1),
                                              '<a:prstGeom prst="line"><a:avLst/></a:prstGeom>', "<a:noFill/>",
                                              _linha(cor, larg), flip)))

    def curva(self, pontos, cor, larg=6.0):
        xs, ys = [p[0] for p in pontos], [p[1] for p in pontos]
        x0, y0 = min(xs), min(ys)
        w, h = max(xs) - x0, max(ys) - y0
        pt = [f'<a:pt x="{_e(px - x0)}" y="{_e(py - y0)}"/>' for px, py in pontos]
        geom = (f'<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>'
                f'<a:path w="{_e(w)}" h="{_e(h)}" fill="none"><a:moveTo>{pt[0]}</a:moveTo>'
                f'<a:cubicBezTo>{"".join(pt[1:])}</a:cubicBezTo></a:path></a:pathLst></a:custGeom>')
        self.itens.append(("xml", self._forma("Arco", x0, y0, w, h, geom, "<a:noFill/>", _linha(cor, larg))))

    def circulo(self, cx, cy, r, cor, borda=None, larg=2.0):
        self.itens.append(("xml", self._forma("Círculo", cx - r, cy - r, 2 * r, 2 * r,
                                              '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>', _preenche(cor),
                                              _linha(borda, larg))))

    # ------------------------------------------------------------------ texto
    def _caixa_texto(self, x, y, w, h, paragrafos, wrap):
        i = self._novo_id()
        return (f'<p:sp><p:nvSpPr><p:cNvPr id="{i}" name="Texto {i}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>'
                f'<p:spPr>{self._xfrm(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>'
                f'<p:txBody><a:bodyPr wrap="{wrap}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr>'
                f'<a:lstStyle/>{paragrafos}</p:txBody></p:sp>')

    @staticmethod
    def _par(txt, tam, negrito, cor, algn, espaco=None):
        lin = f'<a:lnSpc><a:spcPts val="{int(round(espaco * 100))}"/></a:lnSpc>' if espaco else ""
        run = (f'<a:r><a:rPr lang="pt-BR" sz="{int(round(tam * 100))}" b="{1 if negrito else 0}" dirty="0">'
               f'{_preenche(cor)}<a:latin typeface="{FONTE}"/><a:cs typeface="{FONTE}"/></a:rPr><a:t>{_txt(txt)}</a:t></a:r>'
               if txt else f'<a:endParaRPr lang="pt-BR" sz="{int(round(tam * 100))}"/>')
        return f'<a:p><a:pPr algn="{algn}">{lin}</a:pPr>{run}</a:p>'

    def escrever(self, x, y, txt, tam=10, negrito=False, cor="#1E1E1E", alinhar="e", maxw=None):
        """Uma linha com a base em y (igual ao PDF): corta com "…" se passar de maxw, como no PDF."""
        txt = str(txt if txt is not None else "")
        if maxw:
            txt = cortar(txt, tam, maxw, negrito)
        if not txt:
            return
        w = largura(txt, tam, negrito) + tam * 0.6
        bx = x - w if alinhar == "d" else x - w / 2 if alinhar == "c" else x
        algn = {"d": "r", "c": "ctr"}.get(alinhar, "l")
        self.itens.append(("xml", self._caixa_texto(bx, y - tam * 0.905, w, tam * 1.2,
                                                    self._par(txt, tam, negrito, cor, algn), "none")))

    def texto(self, x, y, txt, tam=7, negrito=False, alinhar="e", maxw=None):
        self.escrever(x, y, txt, tam, negrito, "#1E1E1E", alinhar, maxw)

    def paragrafo(self, x, y, txt, tam, maxw, cor="#333333", entre=1.45, negrito=False, max_linhas=None) -> float:
        """Uma caixa só por parágrafo (fica fácil de editar); devolve o mesmo y do PDF."""
        linhas = quebrar(txt, tam, maxw, negrito)
        corpo = str(txt or "").replace("\r", "")
        if max_linhas and len(linhas) > max_linhas:
            linhas = linhas[:max_linhas]
            linhas[-1] = linhas[-1].rstrip(" .,;") + "…"
            corpo = " ".join(linhas)
        if corpo.strip():
            pars = "".join(self._par(t, tam, negrito, cor, "l", tam * entre) for t in corpo.split("\n"))
            # com espaçamento exato, o PowerPoint põe a 1ª base em ~0,8 do espaço: acerta para cair em y + tam
            topo = y + tam - tam * entre * 0.8
            self.itens.append(("xml", self._caixa_texto(x, topo, maxw + 2, len(linhas) * tam * entre + tam * 0.4, pars, "square")))
        return y + tam + len(linhas) * tam * entre

    # ------------------------------------------------------------------ imagens e links
    def imagem(self, img: Imagem, x, y, w, h, cobrir=False, moldura=None):
        esc = max(w / img.w, h / img.h) if cobrir else min(w / img.w, h / img.h)
        dw, dh = img.w * esc, img.h * esc
        dx, dy = x + (w - dw) / 2, y + (h - dh) / 2
        if moldura:
            self.caixa(x - 3, y - 3, w + 6, h + 6, moldura) if cobrir else self.caixa(dx - 3, dy - 3, dw + 6, dh + 6, moldura)
        recorte = ""
        if cobrir:                               # recorte do próprio PowerPoint: dá para reposicionar a foto depois
            cx = max(0.0, (1 - w / dw) / 2) * 100000
            cy = max(0.0, (1 - h / dh) / 2) * 100000
            recorte = f'<a:srcRect l="{int(cx)}" t="{int(cy)}" r="{int(cx)}" b="{int(cy)}"/>'
            px, py, pw, ph = x, y, w, h
        else:
            px, py, pw, ph = dx, dy, dw, dh
        i = self._novo_id()
        xml = (f'<p:pic><p:nvPicPr><p:cNvPr id="{i}" name="Imagem {i}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>'
               f'<p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="{{RID}}"/>{recorte}<a:stretch><a:fillRect/></a:stretch></p:blipFill>'
               f'<p:spPr>{self._xfrm(px, py, pw, ph)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>')
        self.itens.append(("img", img, xml))
        return dx, dy, dw, dh

    def qr(self, x, y, lado, matriz, cor="#000000"):
        self.imagem(Imagem(png_qr(matriz)), x, y, lado, lado)

    def link(self, x, y, w, h, url):
        xml = self._forma("Link", x, y, w, h, '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>', "<a:noFill/>",
                          "<a:ln><a:noFill/></a:ln>", hlink='<a:hlinkClick r:id="{RID}"/>')
        self.itens.append(("link", url, xml))


# ------------------------------------------------------------------ pacote
_GRUPO = ('<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/>'
          '<a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>')


def _rels(lista) -> str:
    itens = "".join(f'<Relationship Id="{i}" Type="{t}" Target="{escape(alvo, {chr(34): "&quot;"})}"{modo}/>'
                    for i, t, alvo, modo in lista)
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{itens}</Relationships>')


def _tema() -> str:
    cores = {"dk1": "0D0C0A", "lt1": "FFFFFF", "dk2": "14130F", "lt2": "F3F4F0", "accent1": "FBBF07", "accent2": "9A7000",
             "accent3": "76766D", "accent4": "2F5D7C", "accent5": "26774A", "accent6": "E2E0D8", "hlink": "2F5D7C",
             "folHlink": "76766D"}
    clr = "".join(f'<a:{k}><a:srgbClr val="{v}"/></a:{k}>' for k, v in cores.items())
    fonte = f'<a:latin typeface="{FONTE}"/><a:ea typeface=""/><a:cs typeface=""/>'
    cheio = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    ln = '<a:ln w="6350">' + cheio + '</a:ln>'
    efeito = "<a:effectStyle><a:effectLst/></a:effectStyle>"
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Lumeris"><a:themeElements>'
            f'<a:clrScheme name="Lumeris">{clr}</a:clrScheme>'
            f'<a:fontScheme name="Lumeris"><a:majorFont>{fonte}</a:majorFont><a:minorFont>{fonte}</a:minorFont></a:fontScheme>'
            f'<a:fmtScheme name="Lumeris"><a:fillStyleLst>{cheio * 3}</a:fillStyleLst>'
            f'<a:lnStyleLst>{ln * 3}</a:lnStyleLst>'
            f'<a:effectStyleLst>{efeito * 3}</a:effectStyleLst>'
            f'<a:bgFillStyleLst>{cheio * 3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>')


def montar(paginas, titulo="Documento") -> bytes:
    """O .pptx (bytes) com um slide por página. Todas as páginas no tamanho da primeira (paisagem)."""
    W, H = paginas[0].tamanho if paginas else PAISAGEM
    cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    arqs, midias, nomes_midia = {}, {}, {}
    slides_ct = []
    for n, pg in enumerate(paginas, 1):
        rels = [("rId1", REL + "slideLayout", "../slideLayouts/slideLayout1.xml", "")]
        corpo = []
        usadas = {}
        for item in pg.itens:
            if item[0] == "xml":
                corpo.append(item[1])
                continue
            if item[0] == "img":
                img = item[1]
                if id(img) not in nomes_midia:
                    ext = "jpeg" if img.original[:2] == b"\xff\xd8" else "png"
                    nome = f"image{len(nomes_midia) + 1}.{ext}"
                    nomes_midia[id(img)] = nome
                    midias[nome] = img.original
                nome = nomes_midia[id(img)]
                if nome not in usadas:
                    usadas[nome] = f"rId{len(rels) + 1}"
                    rels.append((usadas[nome], REL + "image", f"../media/{nome}", ""))
                corpo.append(item[2].replace("{RID}", usadas[nome]))
            else:
                rid = f"rId{len(rels) + 1}"
                rels.append((rid, REL + "hyperlink", item[1], ' TargetMode="External"'))
                corpo.append(item[2].replace("{RID}", rid))
        arqs[f"ppt/slides/slide{n}.xml"] = (f'{cab}<p:sld {NS}><p:cSld><p:spTree>{_GRUPO}{"".join(corpo)}</p:spTree></p:cSld>'
                                            '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>')
        arqs[f"ppt/slides/_rels/slide{n}.xml.rels"] = _rels(rels)
        slides_ct.append(f'<Override PartName="/ppt/slides/slide{n}.xml" '
                         'ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>')
    n_sl = len(paginas)
    pres_rels = [("rId1", REL + "slideMaster", "slideMasters/slideMaster1.xml", ""), ("rId2", REL + "theme", "theme/theme1.xml", "")]
    pres_rels += [(f"rId{k + 2}", REL + "slide", f"slides/slide{k}.xml", "") for k in range(1, n_sl + 1)]
    pres_rels += [(f"rId{n_sl + 3}", REL + "presProps", "presProps.xml", ""), (f"rId{n_sl + 4}", REL + "viewProps", "viewProps.xml", ""),
                  (f"rId{n_sl + 5}", REL + "tableStyles", "tableStyles.xml", "")]
    sld_ids = "".join(f'<p:sldId id="{255 + k}" r:id="rId{k + 2}"/>' for k in range(1, n_sl + 1))
    arqs["ppt/presentation.xml"] = (f'{cab}<p:presentation {NS} saveSubsetFonts="1">'
                                    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
                                    f'<p:sldIdLst>{sld_ids}</p:sldIdLst><p:sldSz cx="{_e(W)}" cy="{_e(H)}"/>'
                                    '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>')
    arqs["ppt/_rels/presentation.xml.rels"] = _rels(pres_rels)
    arqs["ppt/slideMasters/slideMaster1.xml"] = (
        f'{cab}<p:sldMaster {NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>'
        f'<p:spTree>{_GRUPO}</p:spTree></p:cSld>'
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" '
        'accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
        '<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle>'
        '<p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle>'
        '<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>')
    arqs["ppt/slideMasters/_rels/slideMaster1.xml.rels"] = _rels([
        ("rId1", REL + "slideLayout", "../slideLayouts/slideLayout1.xml", ""), ("rId2", REL + "theme", "../theme/theme1.xml", "")])
    arqs["ppt/slideLayouts/slideLayout1.xml"] = (
        f'{cab}<p:sldLayout {NS} preserve="1"><p:cSld name="Em branco"><p:spTree>{_GRUPO}</p:spTree></p:cSld>'
        '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>')
    arqs["ppt/slideLayouts/_rels/slideLayout1.xml.rels"] = _rels([("rId1", REL + "slideMaster", "../slideMasters/slideMaster1.xml", "")])
    arqs["ppt/theme/theme1.xml"] = _tema()
    arqs["ppt/presProps.xml"] = f"{cab}<p:presentationPr {NS}/>"
    arqs["ppt/viewProps.xml"] = f"{cab}<p:viewPr {NS}/>"
    arqs["ppt/tableStyles.xml"] = (f'{cab}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
                                   'def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>')
    arqs["docProps/core.xml"] = (f'{cab}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
                                 'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
                                 f'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{_txt(titulo)}</dc:title>'
                                 '<dc:creator>Lumeris Financeiro</dc:creator></cp:coreProperties>')
    arqs["docProps/app.xml"] = (f'{cab}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
                                f'<Application>Lumeris Financeiro</Application><Slides>{n_sl}</Slides></Properties>')
    arqs["_rels/.rels"] = _rels([
        ("rId1", REL + "officeDocument", "ppt/presentation.xml", ""),
        ("rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml", ""),
        ("rId3", REL + "extended-properties", "docProps/app.xml", "")])
    tipo = "application/vnd.openxmlformats-officedocument."
    arqs["[Content_Types].xml"] = (
        f'{cab}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/>'
        f'<Override PartName="/ppt/presentation.xml" ContentType="{tipo}presentationml.presentation.main+xml"/>'
        f'<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="{tipo}presentationml.slideMaster+xml"/>'
        f'<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="{tipo}presentationml.slideLayout+xml"/>'
        f'<Override PartName="/ppt/theme/theme1.xml" ContentType="{tipo}theme+xml"/>'
        f'<Override PartName="/ppt/presProps.xml" ContentType="{tipo}presentationml.presProps+xml"/>'
        f'<Override PartName="/ppt/viewProps.xml" ContentType="{tipo}presentationml.viewProps+xml"/>'
        f'<Override PartName="/ppt/tableStyles.xml" ContentType="{tipo}presentationml.tableStyles+xml"/>'
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        f'<Override PartName="/docProps/app.xml" ContentType="{tipo}extended-properties+xml"/>'
        f'{"".join(slides_ct)}</Types>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", arqs.pop("[Content_Types].xml"))
        for nome, conteudo in arqs.items():
            z.writestr(nome, conteudo)
        for nome, dados in midias.items():
            z.writestr(f"ppt/media/{nome}", dados, compress_type=zipfile.ZIP_STORED)
    return buf.getvalue()


__all__ = ["PaginaPPT", "montar", "png_qr"]
