"""Desenho do PDF da entrega técnica (17/11/2026), na identidade da Lumeris: preto, amarelo e a "órbita" da marca,
A4 paisagem como a apresentação que o engenheiro já fazia. Dados: entrega_tecnica.obter().

30/11/2026 (design 2, mesmo padrão das notas — nota_marca.py): cores da marca (preto #0D0C0A, amarelo #FBBF07, amarelo
escuro #9A7000 para texto sobre branco), logos transparentes de cada empresa (pasta marca/), sem caixa preta em volta,
rodapé leve, fotos preenchendo o quadro. Capa escura na Lumeris e clara na Iluminar; página final escura nas duas."""
from __future__ import annotations

import datetime as dt
import re
from pathlib import Path

from . import qrcode_mini
from .pdfdoc import PAISAGEM, Imagem, PaginaRica, montar as montar_pdf
from .util import num

W, H = PAISAGEM
AM, AM_TXT, PRETO, CINZA, CLARO, BRANCO = "#FBBF07", "#9A7000", "#0D0C0A", "#76766D", "#F3F4F0", "#FFFFFF"
LINHA, TEXTO = "#E2E0D8", "#2B2B2B"
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
X0, X1, Y0, Y1 = 48, W - 48, 112, H - 72
DESIGN = 3                     # sobe quando o visual muda: as entregas já geradas são refeitas uma vez (entrega_tecnica)
PASTA_MARCA = Path(__file__).resolve().parent / "marca"
# logo para fundo claro / fundo escuro e se a capa é escura (decisão 30/11/2026: Iluminar com capa clara)
MARCAS = {"LUMERIS": {"claro": "lumeris-claro.png", "escuro": "lumeris-escuro.png", "capa_escura": True},
          "ILUMINAR": {"claro": "iluminar-claro.png", "escuro": "iluminar-escuro.png", "capa_escura": False}}
_LOGO = {}


def _logo(empresa, fundo="claro"):
    m = MARCAS.get(str(empresa or "").upper())
    if not m:
        return None
    arq = m[fundo]
    if arq not in _LOGO:
        f = PASTA_MARCA / arq
        try:
            _LOGO[arq] = Imagem(f.read_bytes()) if f.exists() else None
        except (OSError, ValueError):
            _LOGO[arq] = None
    return _LOGO[arq]


def _br(v, casas=2):
    s = f"{num(v):,.{casas}f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def _data_ext(iso):
    try:
        d = dt.date.fromisoformat(str(iso)[:10])
    except ValueError:
        return ""
    return f"{d.day} de {MESES[d.month - 1]} de {d.year}"


def _somar_meses(d: dt.date, m: int) -> dt.date:
    a, mm = divmod(d.month - 1 + m, 12)
    return dt.date(d.year + a, mm + 1, min(d.day, 28))


def _nome_empresa(contato):
    n = re.sub(r"\b(LTDA|ME|EPP|EIRELI|S/?A)\b\.?", "", contato.get("nome") or "", flags=re.I).strip(" -.")
    return n.title() if n.isupper() else n


# ------------------------------------------------------------------ peças comuns
def _marca(p, x, y, wmax, hmax, empresa, fundo="claro", alinhar="e", nome=""):
    """Logo transparente da empresa dentro da caixa (wmax × hmax), sem distorcer; sem logo, o nome em texto."""
    img = _logo(empresa, fundo)
    cor = BRANCO if fundo == "escuro" else PRETO
    if img:
        h = min(hmax, wmax / img.proporcao)
        w = h * img.proporcao
        xx = x if alinhar == "e" else x + wmax - w
        return p.imagem(img, xx, y + (hmax - h) / 2, w, h)
    xx = x if alinhar == "e" else x + wmax
    p.escrever(xx, y + hmax * 0.6, (nome or str(empresa or "")).upper(), min(hmax * 0.4, 20), True, cor, alinhar, maxw=wmax)


def _pagina(titulo, ctx, sub=None):
    p = ctx["pagina"]()
    p.caixa(X0, 0, 64, 5, AM)                                      # marca amarela no topo, como nas notas
    _marca(p, X1 - 120, 40, 120, 30, ctx["empresa"], "claro", "d", ctx["empresa_nome"])
    p.caixa(X0, 47, 5, 27, AM)
    p.escrever(X0 + 16, 68, titulo, 23, True, PRETO, maxw=W - 300)
    p.escrever(X0 + 16, 88, sub or f"Entrega técnica · {ctx['codigo']} · {ctx['cliente']}", 9.5, False, CINZA, maxw=W - 300)
    p.traco(X0, 99, X1, 99, LINHA, 0.6)
    # rodapé leve: traço amarelo curto, identificação em cinza e o número da página
    ctx["n"] += 1
    p.traco(X0, H - 40, X1, H - 40, LINHA, 0.6)
    p.caixa(X0, H - 27, 18, 2.5, AM)
    p.escrever(X0 + 26, H - 23.5, f"{ctx['empresa_nome']} · Entrega técnica · {ctx['codigo']} · {ctx['cliente']}", 8, False,
               CINZA, maxw=X1 - X0 - 80)
    p.escrever(X1, H - 23.5, f"{ctx['n']:02d}", 9, True, PRETO, "d")
    return p


def _foto(p, img, x, y, w, h, legenda=""):
    """Foto preenchendo o quadro inteiro (corta as bordas que sobram), legenda pequena embaixo."""
    p.caixa(x, y, w, h, CLARO)
    if img:
        p.imagem(img, x, y, w, h, cobrir=True)
    else:
        p.escrever(x + w / 2, y + h / 2, "foto não encontrada", 9, False, CINZA, "c")
    if legenda:
        p.caixa(x, y + h + 7, 10, 2, AM)
        p.escrever(x + 15, y + h + 12, legenda, 9, True, TEXTO, maxw=w - 15)


def _destaque(p, x, y, w, linhas, tam=11):
    if not linhas:
        return y
    h = 16 + len(linhas) * tam * 1.55
    p.caixa(x, y, 4, h, AM)
    p.caixa(x + 4, y, w - 4, h, CLARO)
    for k, (rot, val) in enumerate(linhas):
        yy = y + 12 + tam + k * tam * 1.55
        if rot:
            p.escrever(x + 14, yy, rot, tam, True, PRETO)
            p.escrever(x + 18 + p_largura(rot, tam, True), yy, val, tam, False, PRETO, maxw=w - 30 - p_largura(rot, tam, True))
        else:
            t = tam                             # coluna estreita: diminui a letra antes de cortar o texto
            while t > 8 and p_largura(val, t, True) > w - 26:
                t -= 0.5
            p.escrever(x + 14, yy, val, t, True, PRETO, maxw=w - 26)
    return y + h


def p_largura(t, tam, negrito=False):
    from .danfe import largura
    return largura(t, tam, negrito)


# ------------------------------------------------------------------ páginas
def _capa(ctx, res):
    escura = (MARCAS.get(str(ctx["empresa"]).upper()) or {"capa_escura": True})["capa_escura"]
    fundo, txt, destaque, rotulo, orbita2 = ((PRETO, BRANCO, AM, "#9A9A92", "#3A3A36") if escura
                                             else (BRANCO, PRETO, AM_TXT, CINZA, LINHA))
    p = ctx["pagina"]()
    p.caixa(0, 0, W, H, fundo)
    p.curva([(500, 40), (930, 0), (960, 600), (540, 560)], AM, 16)
    p.curva([(560, 90), (870, 70), (880, 520), (590, 500)], orbita2, 3)
    _marca(p, 60, 50, 260, 90 if escura else 100, ctx["empresa"], "escuro" if escura else "claro", nome=ctx["empresa_nome"])
    p.escrever(60, 300, "ENTREGA", 46, True, txt)
    p.escrever(60, 350, "TÉCNICA", 46, True, destaque)
    if res["kwp"]:
        p.escrever(60, 385, f"Sistema fotovoltaico de {_br(res['kwp'])} kWp", 17, False, txt)
    for k, (rot, val) in enumerate((("CLIENTE", ctx["cliente"]), ("PROPOSTA", ctx["codigo"]), ("CONCLUSÃO", _data_ext(ctx["data"])))):
        x = 60 + k * 215
        p.caixa(x, 432, 3, 38, AM)
        p.escrever(x + 12, 446, rot, 8.5, True, rotulo)
        p.escrever(x + 12, 466, val or "—", 13.5, True, txt, maxw=195)
    p.caixa(0, H - 8, W, 8, AM)
    return p


def _resumo(ctx, d, res):
    r = d["resumo"]
    p = _pagina("Seu sistema em números", ctx)
    cards = []
    if res["kwp"]:
        cards.append((_br(res["kwp"]), "kWp", "potência instalada"))
    if num(r.get("placas")):
        cards.append((f"{int(num(r['placas']))}", "módulos", f"de {int(num(r.get('potencia_modulo')))} W" if num(r.get("potencia_modulo")) else "fotovoltaicos"))
    if res["geracao_mensal"]:
        cards.append((_br(res["geracao_mensal"], 0), "kWh/mês", "geração estimada"))
    if res["economia_mensal"]:
        cards.append(("R$ " + _br(res["economia_mensal"], 0), "por mês", "economia estimada"))
    cw = (X1 - X0 - 18 * (max(len(cards), 1) - 1)) / max(len(cards), 1)
    for k, (num_txt, un, rot) in enumerate(cards):
        x = X0 + k * (cw + 18)
        p.caixa(x, 125, cw, 150, PRETO)
        p.caixa(x, 125, cw, 6, AM)
        p.escrever(x + cw / 2, 205, num_txt, 34 if len(num_txt) < 8 else 26, True, AM, "c", maxw=cw - 16)
        p.escrever(x + cw / 2, 230, un, 13, True, BRANCO, "c")
        p.escrever(x + cw / 2, 254, rot, 10, False, "#BDBDBD", "c")
    linhas = []
    if r.get("modulo"):
        linhas.append(("Módulos: ", str(r["modulo"])))
    if r.get("inversor"):
        linhas.append(("Inversor: ", str(r["inversor"])))
    if res["economia_anual"]:
        linhas.append(("Economia estimada no ano: ", "R$ " + _br(res["economia_anual"], 0)))
    y = _destaque(p, X0, 300, X1 - X0, linhas, 12)
    p.paragrafo(X0, y + 18, "Valores de geração e economia são estimativas, calculadas com a irradiação solar média da região "
                f"({_br(ctx['hsp'], 1)} kWh/kWp por dia), rendimento de {int(ctx['pr'] * 100)}% e a tarifa de R$ {_br(num(r.get('tarifa')), 2)}/kWh. "
                "A geração real varia com o clima e a estação do ano.", 9.5, X1 - X0, CINZA)
    return [p]


def _secao(ctx, s, fotos, resumo):
    paginas = []
    grupos = [fotos[i:i + 4] for i in range(0, len(fotos), 4)] or [[]]
    for gi, grupo in enumerate(grupos):
        p = _pagina(s["titulo"] + (" (continuação)" if gi else ""), ctx)
        n = len(grupo)
        if gi:                                  # continuação: só as fotos, em grade 2 × 2
            cw, ch = (X1 - X0 - 20) / 2, 172
            for k, (img, leg) in enumerate(grupo):
                _foto(p, img, X0 + (k % 2) * (cw + 20), Y0 + 6 + (k // 2) * (ch + 32), cw, ch, leg)
            paginas.append(p)
            continue
        if n == 0:                              # só texto: letra maior, em coluna confortável de ler
            p.caixa(X0, Y0 + 6, 5, 120, AM)
            y = p.paragrafo(X0 + 24, Y0 + 4, s.get("texto") or "", 16, 560, "#2B2B2B", 1.5, max_linhas=14)
            extra = s.get("extra") or {}
            linhas = [(r, extra[k]) for k, r in (("app", "Aplicativo: "), ("acesso", "Acesso: ")) if s.get("chave") == "monitoramento" and extra.get(k)]
            _destaque(p, X0 + 24, y + 22, 560, linhas, 13)
            paginas.append(p)
            continue
        def em_pe(img):
            return bool(img) and img.h > img.w * 1.05
        if n == 1:                              # o quadro segue o formato da foto (em pé ou deitada)
            fw = 290 if em_pe(grupo[0][0]) else 440
            _foto(p, grupo[0][0], X0, Y0 + 6, fw, 370, grupo[0][1])
            tx, tw = X0 + fw + 32, X1 - X0 - fw - 32
        elif n == 2 and not any(em_pe(g[0]) for g in grupo):
            for k in range(2):                  # duas deitadas: uma sobre a outra
                _foto(p, grupo[k][0], X0, Y0 + 6 + k * 196, 400, 168, grupo[k][1])
            tx, tw = X0 + 432, X1 - X0 - 432
        elif n == 2:
            for k in range(2):
                _foto(p, grupo[k][0], X0 + k * 262, Y0 + 6, 246, 370, grupo[k][1])
            tx, tw = X0 + 540, X1 - X0 - 540
        else:
            for k, (img, leg) in enumerate(grupo):
                _foto(p, img, X0 + (k % 2) * 228, Y0 + 6 + (k // 2) * 200, 212, 168, leg)
            tx, tw = X0 + 474, X1 - X0 - 474
        p.caixa(tx, Y0 + 8, 3, 22, AM)
        tx, tw = tx + 14, tw - 14
        y = p.paragrafo(tx, Y0 + 4, s.get("texto") or "", 12.5, tw, "#2B2B2B", max_linhas=16)
        extra = s.get("extra") or {}
        linhas = []
        if s.get("chave") == "paineis" and resumo["kwp"]:
            linhas.append(("", f"{int(num(ctx['placas']))} módulos de {int(num(ctx['pot']))} W = {_br(resumo['kwp'])} kWp"))
        if s.get("chave") == "monitoramento":
            if extra.get("app"):
                linhas.append(("Aplicativo: ", extra["app"]))
            if extra.get("acesso"):
                linhas.append(("Acesso: ", extra["acesso"]))
        _destaque(p, tx, y + 16, tw, linhas, 11.5)
        paginas.append(p)
    return paginas


def _materiais(ctx, itens):
    paginas = []
    por_col, larg_col = 17, (X1 - X0 - 24) / 2
    for i in range(0, max(len(itens), 1), por_col * 2):
        p = _pagina("Materiais utilizados", ctx)
        bloco = itens[i:i + por_col * 2]
        for c in range(2):
            col = bloco[c * por_col:(c + 1) * por_col]
            if not col:
                continue
            x = X0 + c * (larg_col + 24)
            p.caixa(x, Y0, larg_col, 24, PRETO)
            p.escrever(x + 12, Y0 + 16, "ITEM", 9.5, True, AM)
            p.escrever(x + larg_col - 12, Y0 + 16, "QUANTIDADE", 9.5, True, AM, "d")
            for k, it in enumerate(col):
                y = Y0 + 24 + k * 21
                if k % 2:
                    p.caixa(x, y, larg_col, 21, CLARO)
                p.escrever(x + 12, y + 14.5, it["nome"], 10, False, PRETO, maxw=larg_col - 130)
                q = num(it.get("qtd"))
                qt = (_br(q, 0) if q == int(q) else _br(q, 2)) + (f" {it.get('un')}" if it.get("un") else "")
                p.escrever(x + larg_col - 12, y + 14.5, qt, 10, True, PRETO, "d")
        if not itens:
            p.escrever(X0, Y0 + 20, "Nenhum material registrado para este projeto.", 11, False, CINZA)
        paginas.append(p)
    return paginas


def _garantias(ctx, d):
    """Garantias e números de série (19/11/2026): equipamento, prazo e nº de série, numa tabela."""
    gs = [g for g in d.get("garantias") or [] if str(g.get("item") or "").strip()]
    if not gs:
        return []
    p = _pagina("Garantias", ctx, "Prazos de garantia e números de série dos equipamentos do seu sistema")
    larg = X1 - X0
    cols = [(X0, 300, "EQUIPAMENTO"), (X0 + 300, 130, "GARANTIA"), (X0 + 430, larg - 430, "NÚMERO DE SÉRIE")]
    p.caixa(X0, Y0, larg, 26, PRETO)
    for x, _, rot in cols:
        p.escrever(x + 12, Y0 + 17, rot, 9.5, True, AM)
    y = Y0 + 26
    for k, g in enumerate(gs[:12]):
        h = 30
        if k % 2:
            p.caixa(X0, y, larg, h, CLARO)
        p.escrever(cols[0][0] + 12, y + 19, g["item"], 11, True, PRETO, maxw=cols[0][1] - 20)
        p.escrever(cols[1][0] + 12, y + 19, g.get("prazo") or "—", 11, False, PRETO, maxw=cols[1][1] - 20)
        p.escrever(cols[2][0] + 12, y + 19, g.get("serie") or "—", 9.5, False, CINZA, maxw=cols[2][1] - 20)
        y += h
    p.paragrafo(X0, y + 22, "A garantia dos equipamentos é do fabricante, contada a partir da instalação. Guarde este documento e "
                "as notas fiscais: são pedidos para acionar a garantia. A garantia da instalação cobre a mão de obra e os "
                "serviços executados pela nossa equipe.", 10, larg, CINZA)
    return [p]


def _manutencao(ctx, d):
    p = _pagina("Calendário de manutenção", ctx, "Sugestão de manutenção preventiva para o seu sistema render sempre o máximo")
    try:
        base = dt.date.fromisoformat(str(d["data"])[:10])
    except ValueError:
        base = dt.date.today()
    meses = int(num(d.get("manutencao_meses")) or 6)
    datas = [_somar_meses(base, meses * k) for k in range(1, 5)]
    y = 190
    p.traco(X0 + 40, y, X1 - 40, y, "#D6D6D6", 3)
    passo = (X1 - X0 - 80) / 3
    for k, dd in enumerate(datas):
        cx = X0 + 40 + k * passo
        p.circulo(cx, y, 20, AM if k == 0 else PRETO)
        p.escrever(cx, y + 5, f"{k + 1}ª", 12, True, PRETO if k == 0 else AM, "c")
        p.escrever(cx, y + 44, f"{MESES[dd.month - 1].capitalize()} de {dd.year}", 12, True, PRETO, "c")
        p.escrever(cx, y + 60, "revisão e limpeza", 9.5, False, CINZA, "c")
    p.escrever(X0, 300, "O que é feito em cada visita", 14, True, PRETO)
    for k, item in enumerate(ctx["checklist"]):
        col, lin = k % 2, k // 2
        x, yy = X0 + col * 360, 324 + lin * 30
        p.caixa(x, yy, 16, 16, AM)
        p.traco(x + 4, yy + 8, x + 7, yy + 12, PRETO, 1.8)
        p.traco(x + 7, yy + 12, x + 13, yy + 4, PRETO, 1.8)
        p.escrever(x + 26, yy + 12.5, item, 11.5, False, PRETO, maxw=320)
    p.paragrafo(X0, 440, f"Datas sugeridas a partir da conclusão da obra ({_data_ext(d['data'])}), a cada {meses} meses. "
                "Sistemas limpos e revisados geram mais e duram mais. Fale com a nossa equipe para agendar.", 10, X1 - X0, CINZA)
    return [p]


def _fiscais(ctx, notas, anexas, foto_fn, xmls):
    from . import danfe, danfse
    paginas, lista, so_no_pdf = [], [], False
    for n in notas:
        if n.get("tem_xml") and xmls.get(n["id"]):
            if ctx["ppt"]:                          # DANFE/DANFSe é desenho de PDF: no PPT a nota só aparece na lista
                if Path(xmls[n["id"]]).is_file():
                    lista.append(n["rotulo"])
                    so_no_pdf = True
                continue
            try:
                xml = Path(xmls[n["id"]]).read_text(encoding="utf-8")
                pgs = danfe.paginas(xml) if n["tipo"] == "NFE" else danfse.paginas(xml)
                lista.append(n["rotulo"])
                paginas.extend(pgs)
            except (OSError, ValueError, KeyError, AttributeError):
                continue
    for a in anexas:
        imgs = []
        for f in a.get("paginas") or []:
            try:
                imgs.append(foto_fn(f))           # só imagens da própria entrega, com nome gerado pelo sistema
            except ValueError:
                continue
        if not imgs:
            continue
        lista.append(a.get("titulo") or "Nota fiscal")
        for f in imgs:
            img = Imagem(f.read_bytes())
            retrato = img.h >= img.w
            # no PPT todos os slides têm o mesmo tamanho (paisagem): a nota em pé fica inteira, centralizada
            pg = ctx["pagina"]((PAISAGEM[1], PAISAGEM[0]) if retrato and not ctx["ppt"] else PAISAGEM)
            pg.imagem(img, 18, 18, pg.tamanho[0] - 36, pg.tamanho[1] - 36)
            paginas.append(pg)
    if not paginas and not lista:
        return []
    capa = _pagina("Documentos fiscais", ctx, "As notas fiscais do seu projeto, na versão em PDF desta entrega" if so_no_pdf
                   else "As notas fiscais do seu projeto, nas próximas páginas")
    for k, rot in enumerate(lista):
        y = Y0 + 10 + k * 46
        capa.caixa(X0, y, 360, 36, CLARO)
        capa.caixa(X0, y, 5, 36, AM)
        capa.escrever(X0 + 18, y + 23, rot, 13, True, PRETO, maxw=330)
    return [capa] + paginas


def _conclusao(ctx, d, foto_fn):
    p = _pagina("Conclusão", ctx)
    y = p.paragrafo(X0, Y0, d.get("conclusao") or "", 13, X1 - X0, "#2B2B2B")
    recs = [r for r in d.get("recomendacoes") or [] if str(r).strip()]
    if recs:
        p.escrever(X0, y + 30, "Recomendações", 14, True, PRETO)
        y += 44
        for k, r in enumerate(recs[:5]):
            p.circulo(X0 + 11, y + 11, 11, AM)
            p.escrever(X0 + 11, y + 15, str(k + 1), 10, True, PRETO, "c")
            y = max(p.paragrafo(X0 + 32, y + 1, r, 11.5, X1 - X0 - 40, "#2B2B2B"), y + 24) + 8
    yy = max(y + 20, 400)
    p.escrever(X0, yy + 40, f"Sorocaba, {_data_ext(d.get('data'))}", 12, False, PRETO)
    xs = X1 - 300
    try:
        assin = foto_fn(d["assinatura"]) if d.get("assinatura") else None
    except ValueError:
        assin = None
    if assin:
        img = Imagem(assin.read_bytes())
        p.imagem(img, xs + 40, yy - 20, 220, 56)
    p.traco(xs, yy + 40, X1, yy + 40, PRETO, 0.8)
    p.escrever(xs + 150, yy + 54, ctx["empresa_nome"], 10, True, PRETO, "c")
    if d.get("engenheiro"):
        p.escrever(xs + 150, yy + 67, d["engenheiro"] + (f" · CREA {d['crea']}" if d.get("crea") else ""), 9.5, False, CINZA, "c")
    return [p]


def _aceite(ctx, d, foto_fn):
    """Aceite feito no app de campo (2/12/2026): declaração, assinatura da cliente (ou o motivo da ausência) e a de quem
    fez a entrega. Sem aceite, a página não entra."""
    a = d.get("aceite") or {}
    if not a or not a.get("assinatura_tecnico"):
        return []
    p = _pagina("Aceite do cliente", ctx)
    y = Y0
    p.caixa(X0, y, 4, 70, AM)
    p.caixa(X0 + 4, y, X1 - X0 - 4, 70, CLARO)
    p.paragrafo(X0 + 20, y + 18, a.get("declaracao") or "", 13, X1 - X0 - 40, PRETO)
    em = str(a.get("em") or "")
    quando = f"{_data_ext(em)}, às {em[11:16]}" if len(em) >= 16 else _data_ext(em)
    p.escrever(X0, y + 100, f"Entrega feita em {quando}." if quando else "", 11, False, CINZA)

    def assinatura(x, nome_arq, linha1, linha2):
        larg, alt, ya = 330, 120, 250
        try:
            img = Imagem(foto_fn(nome_arq).read_bytes()) if nome_arq else None
        except (ValueError, OSError):
            img = None
        if img:
            h = min(alt, larg / img.proporcao)
            w = h * img.proporcao
            p.imagem(img, x + (larg - w) / 2, ya + alt - h, w, h)
        p.traco(x, ya + alt + 6, x + larg, ya + alt + 6, PRETO, 0.8)
        p.escrever(x + larg / 2, ya + alt + 24, linha1, 11.5, True, PRETO, "c", maxw=larg)
        p.escrever(x + larg / 2, ya + alt + 40, linha2, 9.5, False, CINZA, "c", maxw=larg)

    xe, xd = X0 + 20, X1 - 350
    if a.get("ausente"):
        p.caixa(xe, 250, 330, 120, CLARO)
        p.caixa(xe, 250, 4, 120, AM)
        p.escrever(xe + 18, 280, "Cliente ausente no momento da entrega", 12, True, PRETO, maxw=300)
        p.paragrafo(xe + 18, 296, f"Motivo: {a.get('motivo') or '-'}", 10.5, 300, TEXTO)
    else:
        assinatura(xe, a.get("assinatura_cliente"), a.get("cliente_nome") or ctx["cliente"], "Cliente")
    assinatura(xd, a.get("assinatura_tecnico"), a.get("tecnico_nome") or "", f"Responsável pela entrega · {ctx['empresa_nome']}")
    return [p]


def _obrigado(ctx, contato):
    p = ctx["pagina"]()
    p.caixa(0, 0, W, H, PRETO)
    p.curva([(480, 30), (900, -10), (930, 620), (520, 580)], AM, 12)
    p.curva([(540, 80), (850, 60), (870, 540), (570, 520)], "#3A3A36", 3)
    p.escrever(60, 150, "Obrigado por escolher a", 30, True, BRANCO)
    p.escrever(60, 190, f"{ctx['empresa_nome']}!", 30, True, AM, maxw=470)
    p.paragrafo(60, 220, "Parabéns por investir em energia limpa e em economia. Conte com a gente para manter o seu sistema "
                "gerando sempre o máximo.", 14, 420, "#D9D7CF")
    y = 330
    for rot, val in (("Telefone", _fone(contato.get("telefone"))), ("E-mail", contato.get("email")), ("Site", contato.get("site")),
                     ("Instagram", contato.get("instagram"))):
        if val:
            p.caixa(60, y - 8, 3, 30, AM)
            p.escrever(72, y, rot.upper(), 8.5, True, "#9A9A92")
            p.escrever(72, y + 17, val, 13, True, BRANCO, maxw=400)
            y += 40
    wpp = re.sub(r"\D", "", contato.get("whatsapp") or "")
    if wpp:
        if not wpp.startswith("55"):
            wpp = "55" + wpp
        url = f"https://wa.me/{wpp}"
        lado = 190
        x, yq = W - lado - 110, 150
        p.caixa(x - 18, yq - 18, lado + 36, lado + 80, BRANCO)
        p.caixa(x - 18, yq - 18, lado + 36, 4, AM)
        p.qr(x, yq, lado, qrcode_mini.gerar(url), PRETO)
        p.link(x, yq, lado, lado, url)
        p.escrever(x + lado / 2, yq + lado + 26, "Fale com a gente no WhatsApp", 11.5, True, PRETO, "c")
        p.escrever(x + lado / 2, yq + lado + 44, _fone(wpp[2:]), 11, False, CINZA, "c")
    topo = max(y + 6, H - 140)                  # logo embaixo, sem encostar nos contatos
    _marca(p, 60, topo, 220, min(100, H - 30 - topo), ctx["empresa"], "escuro", nome=ctx["empresa_nome"])
    p.caixa(0, H - 8, W, 8, AM)
    return p


def _fone(v):
    d = re.sub(r"\D", "", v or "")
    if len(d) == 11:
        return f"({d[:2]}) {d[2:7]}-{d[7:]}"
    if len(d) == 10:
        return f"({d[:2]}) {d[2:6]}-{d[6:]}"
    return v or ""


# ------------------------------------------------------------------ montagem
def montar(con, tudo, foto_fn, formato="pdf") -> bytes:
    """foto_fn(nome) -> Path: única porta para as imagens (entrega_tecnica.caminho_foto, nome conferido).
    formato "pdf" ou "pptx" (30/11/2026): o mesmo desenho; no PPT os textos ficam editáveis e as notas do XML só na lista."""
    from .entrega_tecnica import resumo_calculado
    from .pptxdoc import PaginaPPT, montar as montar_pptx
    ppt = formato == "pptx"
    d, proj, contato = tudo["dados"], tudo["projeto"], tudo["contato"]
    res = resumo_calculado(d["resumo"])
    ctx = {"ppt": ppt, "pagina": PaginaPPT if ppt else PaginaRica,
           "codigo": proj["codigo"], "cliente": proj["cliente"], "empresa": proj["empresa"], "data": d.get("data"), "n": 0,
           "empresa_nome": _nome_empresa(contato) or proj["empresa"].title(), "hsp": tudo["estimativa"]["hsp"],
           "pr": tudo["estimativa"]["pr"], "checklist": tudo["checklist"], "placas": d["resumo"].get("placas"),
           "pot": d["resumo"].get("potencia_modulo")}
    paginas = [_capa(ctx, res)]
    if res["kwp"] or d["resumo"].get("inversor"):
        paginas += _resumo(ctx, d, res)
    cache = {}

    def foto(nome):
        if nome not in cache:
            try:
                cache[nome] = Imagem(foto_fn(nome).read_bytes())
            except (ValueError, OSError):
                cache[nome] = None
        return cache[nome]
    for s in d.get("secoes") or []:
        if s.get("oculta"):
            continue
        fotos = [(foto(f["arquivo"]), f.get("legenda") or "") for f in s.get("fotos") or [] if f.get("arquivo")]
        if not fotos and not (s.get("texto") or "").strip():
            continue
        paginas += _secao(ctx, s, fotos, res)
    ocultos = set(d.get("materiais_ocultos") or [])
    itens = [m for m in tudo["materiais_estoque"] if str(m["item_id"]) not in ocultos] + \
            [m for m in d.get("materiais_extra") or [] if str(m.get("nome") or "").strip() and num(m.get("qtd")) > 0]
    paginas += _materiais(ctx, itens)
    paginas += _garantias(ctx, d)
    paginas += _manutencao(ctx, d)
    ocultas = set(str(x) for x in d.get("nfs_ocultas") or [])
    paginas += _fiscais(ctx, [n for n in tudo["notas"] if str(n["id"]) not in ocultas], d.get("nfs_anexas") or [], foto_fn, tudo.get("notas_xml") or {})
    paginas += _conclusao(ctx, d, foto_fn)
    paginas += _aceite(ctx, d, foto_fn)
    paginas.append(_obrigado(ctx, contato))
    titulo = f"Entrega Técnica {proj['codigo']} - {proj['cliente']}"
    return montar_pptx(paginas, titulo) if ppt else montar_pdf(paginas, titulo)
