"""PDF com cores, fotos e links, sem biblioteca externa (17/11/2026) — usado na entrega técnica.

Estende a página do DANFE (danfe.Pagina: texto Helvetica, linhas, retângulos) com: tamanho de página próprio
(paisagem), cor RGB, imagens (JPEG direto como DCTDecode; PNG decodificado aqui, com transparência via SMask), links
clicáveis e QR Code desenhado em quadradinhos. Páginas do DANFE/DANFSe podem entrar no mesmo arquivo (retrato)."""
from __future__ import annotations

import struct
import zlib

from .danfe import A4, Pagina, _pdf_txt, largura

PAISAGEM = (A4[1], A4[0])


# ------------------------------------------------------------------ imagens
def info_jpeg(b: bytes):
    """(largura, altura, componentes) do JPEG, lendo o marcador SOF."""
    if b[:2] != b"\xff\xd8":
        raise ValueError("Não é um JPEG.")
    i = 2
    while i < len(b) - 9:
        if b[i] != 0xFF:
            i += 1
            continue
        m = b[i + 1]
        if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
            i += 2
            continue
        ln = struct.unpack(">H", b[i + 2:i + 4])[0]
        if 0xC0 <= m <= 0xCF and m not in (0xC4, 0xC8, 0xCC):
            h, w = struct.unpack(">HH", b[i + 5:i + 9])
            return w, h, b[i + 9]
        i += 2 + ln
    raise ValueError("JPEG sem tamanho (SOF).")


def decodificar_png(b: bytes):
    """(largura, altura, RGB, alfa ou None) de um PNG 8 bits sem entrelaçamento (logos)."""
    if b[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Não é um PNG.")
    pos, idat, plte, trns = 8, b"", None, None
    w = h = prof = tipo = entrel = None
    while pos < len(b):
        ln = struct.unpack(">I", b[pos:pos + 4])[0]
        t, corpo = b[pos + 4:pos + 8], b[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if t == b"IHDR":
            w, h = struct.unpack(">II", corpo[:8])
            prof, tipo, _, _, entrel = corpo[8:13]
        elif t == b"PLTE":
            plte = corpo
        elif t == b"tRNS":
            trns = corpo
        elif t == b"IDAT":
            idat += corpo
        elif t == b"IEND":
            break
    if prof != 8 or entrel:
        raise ValueError("PNG não suportado (use 8 bits sem entrelaçamento).")
    ch = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[tipo]
    raw, stride = zlib.decompress(idat), w * ch
    px, ant, i = bytearray(), bytearray(stride), 0
    for _ in range(h):
        f, lin = raw[i], bytearray(raw[i + 1:i + 1 + stride])
        i += 1 + stride
        if f == 1:
            for k in range(ch, stride):
                lin[k] = (lin[k] + lin[k - ch]) & 255
        elif f == 2:
            for k in range(stride):
                lin[k] = (lin[k] + ant[k]) & 255
        elif f == 3:
            for k in range(stride):
                lin[k] = (lin[k] + ((lin[k - ch] if k >= ch else 0) + ant[k]) // 2) & 255
        elif f == 4:
            for k in range(stride):
                a, bb, c = (lin[k - ch] if k >= ch else 0), ant[k], (ant[k - ch] if k >= ch else 0)
                p = a + bb - c
                pa, pb, pc = abs(p - a), abs(p - bb), abs(p - c)
                lin[k] = (lin[k] + (a if pa <= pb and pa <= pc else bb if pb <= pc else c)) & 255
        px += lin
        ant = lin
    rgb, alfa = bytearray(), bytearray()
    for k in range(0, len(px), ch):
        if tipo == 3:
            idx = px[k]
            rgb += plte[idx * 3:idx * 3 + 3]
            alfa.append(trns[idx] if trns and idx < len(trns) else 255)
        elif tipo in (0, 4):
            rgb += bytes((px[k],) * 3)
            alfa.append(px[k + 1] if tipo == 4 else 255)
        else:
            rgb += px[k:k + 3]
            alfa.append(px[k + 3] if tipo == 6 else 255)
    return w, h, bytes(rgb), (bytes(alfa) if any(a != 255 for a in alfa) else None)


class Imagem:
    """Imagem pronta para o PDF (o mesmo objeto pode aparecer em várias páginas)."""
    def __init__(self, dados: bytes):
        self.original = dados                  # o arquivo como veio (o PowerPoint usa direto: pptxdoc.py)
        if dados[:2] == b"\xff\xd8":
            self.w, self.h, comp = info_jpeg(dados)
            self.tipo, self.dados, self.cores = "jpeg", dados, {1: "/DeviceGray", 4: "/DeviceCMYK"}.get(comp, "/DeviceRGB")
            self.alfa = None
        else:
            self.w, self.h, rgb, alfa = decodificar_png(dados)
            self.tipo, self.dados, self.cores, self.alfa = "rgb", zlib.compress(rgb), "/DeviceRGB", (zlib.compress(alfa) if alfa else None)
        self.nome = f"Im{id(self)}"

    @property
    def proporcao(self):
        return self.w / self.h if self.h else 1


# ------------------------------------------------------------------ página
def rgb(hexa):
    h = hexa.lstrip("#")
    return tuple(int(h[k:k + 2], 16) / 255 for k in (0, 2, 4))


class PaginaRica(Pagina):
    def __init__(self, tamanho=PAISAGEM):
        super().__init__()
        self.tamanho, self.imagens, self.links = tamanho, {}, []

    def _y(self, y):
        return self.tamanho[1] - y

    def caixa(self, x, y, w, h, cor, borda=None, larg=0.8):
        c = rgb(cor)
        self.ops.append(f"{c[0]:.3f} {c[1]:.3f} {c[2]:.3f} rg {x:.2f} {self._y(y + h):.2f} {w:.2f} {h:.2f} re f 0 g")
        if borda:
            b = rgb(borda)
            self.ops.append(f"{b[0]:.3f} {b[1]:.3f} {b[2]:.3f} RG {larg:.2f} w {x:.2f} {self._y(y + h):.2f} {w:.2f} {h:.2f} re S 0 G")

    def traco(self, x1, y1, x2, y2, cor="#000000", larg=1.0):
        c = rgb(cor)
        self.ops.append(f"{c[0]:.3f} {c[1]:.3f} {c[2]:.3f} RG {larg:.2f} w {x1:.2f} {self._y(y1):.2f} m {x2:.2f} {self._y(y2):.2f} l S 0 G")

    def curva(self, pontos, cor, larg=6.0):
        """Arco de Bézier (a "órbita" amarela da marca): pontos = [(x0,y0),(c1),(c2),(x1,y1)]."""
        c = rgb(cor)
        (x0, y0), (a, b), (d, e), (x1, y1) = pontos
        self.ops.append(f"{c[0]:.3f} {c[1]:.3f} {c[2]:.3f} RG {larg:.2f} w 1 J {x0:.2f} {self._y(y0):.2f} m "
                        f"{a:.2f} {self._y(b):.2f} {d:.2f} {self._y(e):.2f} {x1:.2f} {self._y(y1):.2f} c S 0 G 0 J")

    def escrever(self, x, y, txt, tam=10, negrito=False, cor="#1E1E1E", alinhar="e", maxw=None):
        c = rgb(cor)
        self.ops.append(f"{c[0]:.3f} {c[1]:.3f} {c[2]:.3f} rg")
        self.texto(x, y, txt, tam, negrito, alinhar, maxw)
        self.ops.append("0 g")

    def paragrafo(self, x, y, txt, tam, maxw, cor="#333333", entre=1.45, negrito=False, max_linhas=None) -> float:
        """Texto com quebra de linha; devolve o y logo abaixo do último."""
        from .danfe import quebrar
        linhas = quebrar(txt, tam, maxw, negrito)
        if max_linhas and len(linhas) > max_linhas:
            linhas = linhas[:max_linhas]
            linhas[-1] = linhas[-1].rstrip(" .,;") + "…"
        for k, ln in enumerate(linhas):
            self.escrever(x, y + tam + k * tam * entre, ln, tam, negrito, cor)
        return y + tam + len(linhas) * tam * entre

    def imagem(self, img: Imagem, x, y, w, h, cobrir=False, moldura=None):
        """Desenha a imagem em (x, y, w, h): `cobrir` corta para preencher a caixa; senão cabe inteira, centralizada."""
        self.imagens[img.nome] = img
        pw, ph = w, h
        if cobrir:
            esc = max(w / img.w, h / img.h)
        else:
            esc = min(w / img.w, h / img.h)
        dw, dh = img.w * esc, img.h * esc
        dx, dy = x + (w - dw) / 2, y + (h - dh) / 2
        if moldura:
            self.caixa(x - 3, y - 3, pw + 6, ph + 6, moldura) if cobrir else self.caixa(dx - 3, dy - 3, dw + 6, dh + 6, moldura)
        recorte = f"q {x:.2f} {self._y(y + h):.2f} {w:.2f} {h:.2f} re W n " if cobrir else "q "
        self.ops.append(recorte + f"{dw:.2f} 0 0 {dh:.2f} {dx:.2f} {self._y(dy + dh):.2f} cm /{img.nome} Do Q")
        return dx, dy, dw, dh

    def circulo(self, cx, cy, r, cor, borda=None, larg=2.0):
        k = 0.5523 * r
        y = self._y(cy)
        caminho = (f"{cx + r:.2f} {y:.2f} m {cx + r:.2f} {y + k:.2f} {cx + k:.2f} {y + r:.2f} {cx:.2f} {y + r:.2f} c "
                   f"{cx - k:.2f} {y + r:.2f} {cx - r:.2f} {y + k:.2f} {cx - r:.2f} {y:.2f} c "
                   f"{cx - r:.2f} {y - k:.2f} {cx - k:.2f} {y - r:.2f} {cx:.2f} {y - r:.2f} c "
                   f"{cx + k:.2f} {y - r:.2f} {cx + r:.2f} {y - k:.2f} {cx + r:.2f} {y:.2f} c")
        c = rgb(cor)
        if borda:
            b = rgb(borda)
            self.ops.append(f"{c[0]:.3f} {c[1]:.3f} {c[2]:.3f} rg {b[0]:.3f} {b[1]:.3f} {b[2]:.3f} RG {larg:.2f} w {caminho} B 0 g 0 G")
        else:
            self.ops.append(f"{c[0]:.3f} {c[1]:.3f} {c[2]:.3f} rg {caminho} f 0 g")

    def link(self, x, y, w, h, url):
        self.links.append((x, self._y(y + h), x + w, self._y(y), url))

    def qr(self, x, y, lado, matriz, cor="#000000"):
        n = len(matriz)
        m = lado / n
        c = rgb(cor)
        partes = [f"{c[0]:.3f} {c[1]:.3f} {c[2]:.3f} rg"]
        for i, linha in enumerate(matriz):
            for j, v in enumerate(linha):
                if v:
                    partes.append(f"{x + j * m:.2f} {self._y(y + (i + 1) * m):.2f} {m + 0.05:.2f} {m + 0.05:.2f} re")
        partes.append("f 0 g")
        self.ops.append(" ".join(partes))


def montar(paginas, titulo="Documento") -> bytes:
    """PDF com páginas ricas (paisagem, imagens, links) e páginas simples do DANFE/DANFSe (retrato)."""
    objs = []

    def add(b):
        objs.append(b if isinstance(b, bytes) else b.encode("latin-1"))
        return len(objs)

    f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>")
    xobj = {}
    for p in paginas:
        for nome, img in getattr(p, "imagens", {}).items():
            if nome in xobj:
                continue
            smask = ""
            if img.alfa:
                sid = add(b"<< /Type /XObject /Subtype /Image /Width " + str(img.w).encode() + b" /Height " + str(img.h).encode()
                          + b" /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length " + str(len(img.alfa)).encode()
                          + b" >>\nstream\n" + img.alfa + b"\nendstream")
                smask = f" /SMask {sid} 0 R"
            filtro = "/DCTDecode" if img.tipo == "jpeg" else "/FlateDecode"
            xobj[nome] = add(f"<< /Type /XObject /Subtype /Image /Width {img.w} /Height {img.h} /ColorSpace {img.cores} "
                             f"/BitsPerComponent 8 /Filter {filtro}{smask} /Length {len(img.dados)} >>\nstream\n".encode() + img.dados + b"\nendstream")
    pai = len(objs) + 1 + sum(2 + len(getattr(p, "links", [])) for p in paginas)
    kids = []
    for p in paginas:
        c = p.conteudo()
        cid = add(b"<< /Length " + str(len(c)).encode() + b" >>\nstream\n" + c + b"\nendstream")
        tam = getattr(p, "tamanho", A4)
        anots = []
        for (x0, y0, x1, y1, url) in getattr(p, "links", []):
            anots.append(add(b"<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [" + f"{x0:.2f} {y0:.2f} {x1:.2f} {y1:.2f}".encode()
                             + b"] /A << /S /URI /URI (" + _pdf_txt(url) + b") >> >>"))
        recursos = f"/Font << /F1 {f1} 0 R /F2 {f2} 0 R >>"
        usadas = getattr(p, "imagens", {})
        if usadas:
            recursos += " /XObject << " + " ".join(f"/{n} {xobj[n]} 0 R" for n in usadas) + " >>"
        kids.append(add(f"<< /Type /Page /Parent {pai} 0 R /MediaBox [0 0 {tam[0]:.2f} {tam[1]:.2f}] /Contents {cid} 0 R "
                        f"/Resources << {recursos} >>" + (f" /Annots [{' '.join(f'{a} 0 R' for a in anots)}]" if anots else "") + " >>"))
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


__all__ = ["PAISAGEM", "Imagem", "PaginaRica", "montar", "largura", "rgb"]
