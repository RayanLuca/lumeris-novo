"""Visual da marca nas notas EMITIDAS (DANFE e DANFSe), 25/11/2026.

Só muda a aparência: os quadros e campos obrigatórios do DANFE (MOC, anexo II) e do DANFSe continuam os mesmos.
Usado apenas para a empresa que tem logo em MARCAS; notas recebidas (de fornecedores) seguem no visual neutro.
Cores da marca Lumeris (skill comunicacao-lumeris): preto #0D0C0A e amarelo #FBBF07 — amarelo só em faixas,
marcadores e números sobre preto (sobre branco ele não é legível como texto)."""
from __future__ import annotations

from pathlib import Path

from .danfe import A4
from .pdfdoc import Imagem, PaginaRica, rgb

PASTA = Path(__file__).resolve().parent / "marca"
PRETO, AMARELO, CINZA, BORDA, PAPEL = "#0D0C0A", "#FBBF07", "#76766D", "#A3A197", "#F3F4F0"
MARCAS = {"LUMERIS": {"logo": "lumeris-logo.jpg", "nome": "Lumeris Engenharia"},
          "ILUMINAR": {"logo": "iluminar-logo.jpg", "nome": "Iluminar Engenharia"}}     # mesmas cores (decisão 25/11/2026)
_cache: dict = {}


def tema(empresa):
    """Dados da marca da empresa (logo carregado) ou None — sem marca, o PDF sai no visual neutro."""
    m = MARCAS.get(str(empresa or "").upper())
    if not m:
        return None
    if m["logo"] not in _cache:
        arq = PASTA / m["logo"]
        _cache[m["logo"]] = Imagem(arq.read_bytes()) if arq.exists() else None
    return {**m, "imagem": _cache[m["logo"]]}


class PaginaMarca(PaginaRica):
    """Página A4 retrato com a marca: bordas cinza finas, fundo de cabeçalho claro, cores da marca."""
    def __init__(self, marca):
        super().__init__(A4)
        self.tema = marca

    def ret(self, x, y, w, h, cinza=None, linha=0.6):
        if cinza is not None:
            self.caixa(x, y, w, h, PAPEL)
        if linha:
            c = rgb(BORDA)
            self.ops.append(f"{c[0]:.3f} {c[1]:.3f} {c[2]:.3f} RG {min(linha, 0.5):.2f} w {x:.2f} {self._y(y + h):.2f} "
                            f"{w:.2f} {h:.2f} re S 0 G")

    def faixa_topo(self, x, w):
        self.caixa(x, 8, w, 4, AMARELO)

    def logo(self, x, y, w, h):
        img = self.tema.get("imagem")
        if img:
            self.imagem(img, x, y, w, h)
        else:
            self.escrever(x + w / 2, y + h / 2 + 5, self.tema["nome"], 13, True, PRETO, "c")

    def qr_url(self, x, y, lado, url):
        from .qrcode_mini import gerar
        self.qr(x, y, lado, gerar(url), PRETO)
        self.link(x, y, lado, lado, url)

    def destaque(self, x, y, w, h, rotulo, valor, tam=10):
        """Caixa preta com o valor em amarelo (valor total da nota)."""
        self.caixa(x, y, w, h, PRETO)
        self.escrever(x + 3, y + 7, rotulo.upper(), 5.2, cor="#FFFFFF", maxw=w - 5)
        self.escrever(x + w - 4, y + h - 5, valor, tam, True, AMARELO, "d", maxw=w - 6)

    def rodape(self, x, w, texto):
        y = A4[1] - 11
        self.caixa(x, y - 7, 18, 2, AMARELO)
        self.escrever(x + 22, y - 4.5, texto, 5.6, cor=CINZA, maxw=w - 24)


def url_nfe(chave):
    return ("https://www.nfe.fazenda.gov.br/portal/consultaRecaptcha.aspx?tipoConsulta=resumo&tipoConteudo=7PhJ+gAVw2g=&nfe="
            + chave)


def url_nfse(chave):
    return f"https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave={chave}"
