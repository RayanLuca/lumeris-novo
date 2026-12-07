"""Leitor de nota fiscal de compra (DANFE em PDF ou XML da NF-e) e sugestão de item do estoque.

O navegador extrai o texto do PDF (direto, ou por OCR quando o PDF é uma imagem) e manda para cá em linhas:
    paginas = [ [ [[x, "texto", largura], ...],  ...linhas ],  ...páginas ]
Aqui o texto vira cabeçalho (fornecedor, número, data, totais, vencimentos) e itens (código, descrição, qtd, valor).
O XML é exato; o PDF depende do layout e da leitura, por isso tudo o que não fecha vira aviso para conferência.
"""
from __future__ import annotations

import datetime as dt
import math
import re
import unicodedata
import xml.etree.ElementTree as ET

from .util import num


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", s).strip().upper()


# ------------------------------------------------------------------ números e datas
_BORDA = "[]()|{}!;:'\"“”‘’"


def _limpo(t: str) -> str:
    return str(t or "").strip().strip(_BORDA).rstrip(",.").strip(_BORDA)


def _parece_numero(t: str) -> bool:
    return bool(re.fullmatch(r"-?\d[\d.,]*", _limpo(t)))


def _estilo(tokens) -> str:
    """'br' = vírgula decimal (1.234,56); 'us' = ponto decimal (1,234.56). Vale o que aparece mais na nota."""
    br = us = 0
    for t in tokens:
        t = _limpo(t)
        if re.fullmatch(r"-?[\d.]*\d,\d{2,6}", t):
            br += 1
        elif re.fullmatch(r"-?[\d,]*\d\.\d{2}", t) or re.fullmatch(r"-?\d+\.\d{4,6}", t):
            us += 1
    return "us" if us > br else "br"


def _valor(t, estilo="br"):
    t = _limpo(t)
    if not re.fullmatch(r"-?\d[\d.,]*", t):
        return None
    t = t.replace(".", "").replace(",", ".") if estilo == "br" else t.replace(",", "")
    try:
        return float(t)
    except ValueError:
        return None


_DATA = re.compile(r"(\d{2})[/.](\d{2})[/.](\d{4})")


def _data(t):
    m = _DATA.search(str(t or ""))
    if not m:
        return None
    try:
        return dt.date(int(m.group(3)), int(m.group(2)), int(m.group(1))).isoformat()
    except ValueError:
        return None


def _dv_chave(ch: str) -> bool:
    if not re.fullmatch(r"\d{44}", ch or ""):
        return False
    soma = sum(int(d) * (2 + i % 8) for i, d in enumerate(reversed(ch[:43])))
    dv = 11 - soma % 11
    return int(ch[43]) == (0 if dv >= 10 else dv)


def _cnpj_fmt(c):
    c = re.sub(r"\D", "", str(c or ""))
    return f"{c[:2]}.{c[2:5]}.{c[5:8]}/{c[8:12]}-{c[12:]}" if len(c) == 14 else (c or None)


# ------------------------------------------------------------------ texto do PDF em linhas de palavras
def _linhas(paginas):
    """Cada linha vira [(x, palavra)], com as células de várias palavras abertas (x estimado pela largura).
    Devolve também a posição de cada linha: [(página, y)]."""
    out, pos = [], []
    for p, pg in enumerate(paginas or []):
        for k, ln in enumerate(pg or []):
            toks, y = [], None
            for cel in ln or []:
                try:
                    x, s = float(cel[0]), str(cel[1])
                    w = float(cel[2]) if len(cel) > 2 and cel[2] else 0.0
                    if y is None and len(cel) > 3 and cel[3] is not None:
                        y = float(cel[3])
                except (TypeError, ValueError, IndexError):
                    continue
                n = max(len(s), 1)
                for m in re.finditer(r"\S+", s):
                    if re.search(r"[0-9A-Za-zÀ-ÿ]", m.group()):
                        toks.append((round(x + w * m.start() / n, 1), m.group()))
            if toks:
                toks.sort(key=lambda t: t[0])
                out.append(toks)
                pos.append((p, y if y is not None else k * 9.0))
    return out, pos


def _txt(ln):
    return " ".join(t for _, t in ln)


_INICIO_ROTULO = {"BASE", "VALOR", "VAL.", "VAL", "VLR", "VLR.", "DESCONTO", "OUTRAS", "V."}
_ROTULOS = (("total", r"TOTAL DA NOTA|TOTAL NOTA"), ("produtos", r"TOTAL DOS PROD|TOTAL PROD|TOTAL DE PROD"), ("frete", r"\bFRETE"),
            ("seguro", r"\bSEGURO"), ("desconto", r"^DESCONTO"), ("outras", r"^OUTRAS"), ("ipi", r"\bIPI\b"),
            ("st", r"^V\w*\.? (DO |DE )?ICMS S"))


def _totais(linhas, estilo):
    """Linha de rótulos (VALOR DO FRETE | DESCONTO | …) seguida da linha de valores: cada valor é do rótulo à sua esquerda."""
    out = {}
    for i, ln in enumerate(linhas):
        segs = []
        for x, t in ln:
            if _norm(t) in _INICIO_ROTULO or not segs:
                segs.append([x, _norm(t)])
            else:
                segs[-1][1] += " " + _norm(t)
        chaves = []
        for x, s in segs:
            if "IMPOSTOS" in s or s.startswith("BASE") or "APROX" in s:
                chaves.append((x, None))
                continue
            chaves.append((x, next((k for k, rx in _ROTULOS if re.search(rx, s)), None)))
        if not any(k for _, k in chaves):
            continue
        for prox in linhas[i + 1:i + 3]:
            nums = [(x, _valor(t, estilo)) for x, t in prox if _parece_numero(t) and re.search(r"[.,]\d{2}\D*$", t)]
            if not nums:
                continue
            for x, v in nums:
                dono = None
                for cx, k in chaves:
                    if cx <= x + 8:
                        dono = k
                if dono and dono not in out and v is not None:
                    out[dono] = v
            break
    return out


_CFOP = re.compile(r"[1-7]\d{3}")
_FIM_ITENS = re.compile(r"ISSQN|DADOS ADICIONAIS|INFORMA[CÇ][OÕ]ES COMPL|RESERVADO AO FISCO", re.I)


def _linha_item(ln, estilo):
    """Linha de produto: … código, descrição, NCM (8 dígitos), CST, CFOP, unidade, quantidade, unitário, total …"""
    for i, (x, t) in enumerate(ln):
        if not re.fullmatch(r"\d{8}", _limpo(t)) or i == 0:
            continue
        j = next((k for k in range(i + 1, min(i + 5, len(ln))) if _CFOP.fullmatch(_limpo(ln[k][1]))), None)
        if j is None:
            continue
        resto = [t2 for _, t2 in ln[j + 1:]]
        un = ""
        if resto and not _parece_numero(resto[0]):
            un = re.sub(r"[^A-Za-z0-9]", "", resto[0]).upper()[:6]
            resto = resto[1:]
        vals = [v for v in (_valor(t2, estilo) for t2 in resto if _parece_numero(t2)) if v is not None]
        if len(vals) < 2:
            continue
        antes = ln[:i]
        cod = _limpo(antes[0][1]) if len(antes) >= 2 else ""
        desc_toks = antes[1:] if len(antes) >= 2 else antes
        desc = " ".join(t2 for _, t2 in desc_toks).strip().lstrip("[|").strip()
        return {"codigo": cod, "descricao": desc, "ncm": _limpo(t), "cfop": _limpo(ln[j][1]), "un": un, "_vals": vals,
                "_xd": (antes[0][0] + 10) if len(antes) >= 2 else antes[0][0] - 5, "_xn": x}
    return None


def _fecha(q, u, t):
    return bool(q and u and t) and abs(q * u - t) <= max(0.021, abs(t) * 0.006)


def _resolver_valores(it):
    """Escolhe quantidade, unitário e total entre os números da linha (os três primeiros, se a conta fechar)."""
    v = it.pop("_vals")
    q, u, t = (v + [None, None, None])[:3]
    ok = _fecha(q, u, t)
    if not ok:
        for a in range(min(len(v), 4)):
            for b in range(a + 1, min(len(v), 5)):
                for c in range(b + 1, min(len(v), 6)):
                    if v[a] and _fecha(v[a], v[b], v[c]):
                        q, u, t, ok = v[a], v[b], v[c], True
                        break
                if ok:
                    break
            if ok:
                break
    if not ok and len(v) >= 2 and v[0] and v[1] and (len(v) == 2 or abs(v[1] / v[0] - round(v[1] / v[0])) < 0.006):
        u, t = v[0], v[1]                                             # a quantidade não foi lida: sai de total ÷ unitário
        q = round(t / u, 4) if len(v) == 2 else float(round(t / u))
        it["qtd_calculada"] = True
    it.update(qtd=q, v_unit=u, v_total=t if t is not None else (round(q * u, 2) if q and u else None), conferir=not ok)
    return it


def ler_texto(paginas) -> dict:
    """DANFE em linhas de texto -> nota (dict). Levanta ValueError se não parecer uma nota fiscal."""
    linhas, pos = _linhas(paginas)
    todos = [t for ln in linhas for _, t in ln]
    texto = _norm(" ".join(todos))
    if len(todos) < 25 or not re.search(r"DANFE|NOTA FISCAL|NF-E|CHAVE DE ACESSO", texto):
        raise ValueError("Não reconheci uma nota fiscal neste arquivo. Confira se é o DANFE (PDF) ou use o XML da nota.")
    estilo = _estilo(todos)
    avisos = []
    nota = {"origem": "pdf", "chave": None, "cnpj": None, "numero": None, "serie": None, "fornecedor": None, "emissao": None,
            "dest_nome": None, "dest_cnpj": None, "empresa": None}

    # chave de acesso (44 dígitos): dela saem CNPJ do emitente, série e número, sem depender do layout
    cands = []
    for ln in linhas:
        for m in re.finditer(r"(?:\d{4}\s?){11}", _txt(ln)):
            cands.append(re.sub(r"\s", "", m.group()))
        for m in re.finditer(r"\d{44}", _txt(ln)):
            cands.append(m.group())
    chave = next((c for c in cands if _dv_chave(c)), None)
    if chave:
        nota.update(chave=chave, cnpj=_cnpj_fmt(chave[6:20]), serie=str(int(chave[22:25])), numero=str(int(chave[25:34])))
    else:
        if cands:
            avisos.append("A chave de acesso não foi lida com segurança: confira o número da nota e o fornecedor.")
        m = re.search(r"\bN[º°O.]{0,2}\s*[:.]?\s*(\d[\d.]{2,13})\b", texto)
        if m:
            nota["numero"] = str(int(re.sub(r"\D", "", m.group(1))))
    cnpjs = []
    for c in re.findall(r"\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}", " ".join(todos)):
        if c not in cnpjs:
            cnpjs.append(c)
    if not nota["cnpj"] and cnpjs:
        nota["cnpj"] = cnpjs[0]

    for ln in linhas[:40]:
        m = re.search(r"RECEBEMOS DE (.+?) OS PRODUTOS", _norm(_txt(ln)))
        if m:
            nota["fornecedor"] = m.group(1).strip(" .,-")
            break

    # destinatário: linha seguinte ao rótulo "NOME / RAZÃO SOCIAL" depois de DESTINATÁRIO
    dest = next((i for i, ln in enumerate(linhas) if "DESTINAT" in _norm(_txt(ln))), None)
    if dest is not None:
        for i in range(dest, min(dest + 8, len(linhas) - 1)):
            n = _norm(_txt(linhas[i]))
            if "RAZ" in n and "SOCIAL" in n:
                for prox in linhas[i + 1:i + 3]:
                    t = _txt(prox)
                    m = re.search(r"\d{2}\.\d{3}\.\d{3}/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}", t)
                    nome = (t[:m.start()] if m else t).strip()
                    if nome and not re.search(r"ENDERE|MUNIC", _norm(nome)):
                        nota["dest_nome"], nota["dest_cnpj"] = _norm(nome)[:80], (m.group() if m else None)
                        break
                break
    dn = nota["dest_nome"] or ""
    nota["empresa"] = "LUMERIS" if "LUMERIS" in dn else ("ILUMINAR" if "ILUMINAR" in dn else None)
    if dn and not nota["empresa"]:
        avisos.append(f"A nota está em nome de {dn.title()}, não da empresa. Confira se o material vai mesmo para o estoque.")

    # data de emissão: a data logo abaixo do rótulo
    for i, ln in enumerate(linhas):
        k = next((k for k, (_, t) in enumerate(ln) if "EMISS" in _norm(t)), None)
        if k is None:
            continue
        x0 = ln[k][0]
        while k > 0 and _norm(ln[k - 1][1]) in ("DATA", "DE", "DA", "DT") and x0 - ln[k - 1][0] < 60:
            k -= 1
            x0 = ln[k][0]
        for prox in [ln] + linhas[i + 1:i + 4]:
            d = next((_data(t) for x, t in prox if x >= x0 - 30 and _data(t)), None)
            if d:
                nota["emissao"] = d
                break
        if nota["emissao"]:
            break
    if not nota["emissao"]:
        nota["emissao"] = next((_data(t) for t in todos if _data(t)), None)
        if nota["emissao"]:
            avisos.append("Não achei o campo da data de emissão: usei a primeira data da nota. Confira.")

    tot = _totais(linhas, estilo)

    # vencimentos (FATURA / DUPLICATA): pares data + valor antes do cálculo do imposto
    dups = []
    ini = next((i for i, ln in enumerate(linhas) if re.search(r"\bFATURA|DUPLICATA", _norm(_txt(ln)))), None)
    if ini is not None:
        for ln in linhas[ini:ini + 12]:
            if re.search(r"C.?LCULO DO IMPOSTO|BASE DE C", _norm(_txt(ln))) and ln is not linhas[ini]:
                break
            for k, (x, t) in enumerate(ln):
                d = _data(t)
                if not d:
                    continue
                v = next((_valor(t2, estilo) for _, t2 in ln[k + 1:k + 3] if _parece_numero(t2) and re.search(r"[.,]\d{2}\D*$", t2)), None)
                if v:
                    dups.append({"vencimento": d, "valor": round(v, 2)})

    itens, onde = [], {}
    for k, ln in enumerate(linhas):
        it = _linha_item(ln, estilo)
        if it:
            it.update(_k=k, _antes=[], _depois=[])
            itens.append(_resolver_valores(it))
            onde[k] = it
    # descrição em mais de uma linha: cada linha solta na coluna da descrição vai para o item mais próximo (acima ou abaixo)
    for k, ln in enumerate(linhas):
        t = _txt(ln)
        if k in onde or re.fullmatch(r"[-\s_.]+", t) or _FIM_ITENS.search(t):
            continue
        perto = None
        for it in itens:
            pk = pos[it["_k"]]
            dy = abs(pk[1] - pos[k][1])
            if pk[0] == pos[k][0] and dy <= 16 and abs(it["_k"] - k) <= 3 and (perto is None or dy < perto[0]):
                perto = (dy, it)
        if perto and all(perto[1]["_xd"] <= x < perto[1]["_xn"] - 2 for x, _ in ln):
            it = perto[1]
            (it["_antes"] if k < it["_k"] else it["_depois"]).append(t)
    for it in itens:
        partes = it.pop("_antes")[-2:] + [it["descricao"]] + it.pop("_depois")[:2]
        d = ""
        for p in partes:
            if p and len(d) + len(p) <= 170:
                d = (d + " " + p).strip()
        it["descricao"] = re.sub(r"\s+", " ", d or it["descricao"]).strip().lstrip("[|").strip()
        for c in ("_xd", "_xn", "_k"):
            it.pop(c, None)
    if not itens:
        raise ValueError("Li o cabeçalho da nota, mas não consegui separar os itens. Use o XML da nota ou lance pela busca de itens.")

    return _fechar(nota, itens, tot, dups, avisos)


def _fechar(nota, itens, tot, dups, avisos):
    """Confere os totais e rateia desconto, frete, IPI e ST: o custo dos itens soma o valor total da nota."""
    soma = round(sum(num(i.get("v_total")) for i in itens), 2)
    prod = tot.get("produtos")
    total = tot.get("total")
    comp = None
    if prod is not None:
        comp = round(prod - num(tot.get("desconto")) + num(tot.get("frete")) + num(tot.get("seguro")) + num(tot.get("outras"))
                     + num(tot.get("ipi")) + num(tot.get("st")), 2)
    if total is None:
        total = comp if comp is not None else soma
        avisos.append("Não achei o valor total da nota: usei a soma dos itens. Confira com a nota.")
    elif comp is not None and abs(comp - total) > 0.06:
        avisos.append(f"Os totais do rodapé não fecham (produtos, desconto, frete e impostos dão {comp:.2f}; a nota diz {total:.2f}). Confira.")
    if prod is not None and abs(soma - prod) > max(0.06, prod * 0.002):
        avisos.append(f"A soma dos itens lidos ({soma:.2f}) é diferente do total dos produtos da nota ({prod:.2f}): "
                      "pode faltar item ou ter valor lido errado. Confira as linhas.")
    if any(i.get("conferir") for i in itens):
        avisos.append("Em alguma linha a quantidade não foi lida (calculei por total ÷ unitário) ou não bate com o total: confira as marcadas.")
    base = prod if (prod and abs(soma - prod) <= max(0.06, prod * 0.002)) else soma
    fator = (total / base) if base and total else 1.0
    resto = round(total, 2)
    for k, it in enumerate(itens):
        vt = num(it.get("v_total"))
        ct = round(vt * fator, 2) if k < len(itens) - 1 or base != soma else resto
        resto = round(resto - ct, 2)
        it["custo_total"] = ct
        q = num(it.get("qtd"))
        it["custo_unit"] = round(ct / q, 6) if q else None
        it["n"] = k + 1
    sd = round(sum(d["valor"] for d in dups), 2)
    if dups and abs(sd - total) > max(0.06, total * 0.01):
        avisos.append(f"Os vencimentos lidos somam {sd:.2f}, diferente do total da nota: confira as parcelas.")
    nota.update(itens=itens, total_produtos=prod if prod is not None else soma, total_nota=round(total, 2),
                desconto=num(tot.get("desconto")), frete=num(tot.get("frete")), ipi=num(tot.get("ipi")), st=num(tot.get("st")),
                outras=round(num(tot.get("outras")) + num(tot.get("seguro")), 2), duplicatas=dups, avisos=avisos,
                rateio=abs(fator - 1) > 1e-6)
    return nota


# ------------------------------------------------------------------ XML da NF-e
_DTD = re.compile(rb"<!\s*(DOCTYPE|ENTITY)", re.I)


def xml_seguro(texto):
    """Lê XML recusando DOCTYPE/ENTITY: NF-e e respostas da SEFAZ nunca têm, e é por aí que vêm os ataques de entidade
    (expansão "billion laughs", entidades externas)."""
    dados = texto.encode("utf-8") if isinstance(texto, str) else bytes(texto or b"")
    if _DTD.search(dados):
        raise ValueError("XML recusado: contém DOCTYPE/ENTITY, o que não existe numa NF-e verdadeira.")
    return ET.fromstring(dados)


def ibs_cbs_da_nota(inf) -> dict:
    """IBS e CBS destacados na NF-e (reforma tributária, NT 2025.002): total/IBSCBSTot (gIBS/vIBS, gCBS/vCBS e o crédito
    presumido vCredPres de cada um). Sem o total, soma os itens (det/imposto/IBSCBS). É a base do crédito na compra."""
    def soma(no, *cam):
        return round(sum(num(e.text) for c in cam for e in no.iter(c)), 2) if no is not None else 0.0
    # regime do fornecedor (CRT 1/2/4 = Simples) e, de 2027 em diante, o IBS/CBS que o Simples recolhe no DAS (gTribSN,
    # NT 2026.005): é só isso que o comprador credita (LC 214/2025 art. 47 §9º) — 19/11/2026
    crt = (inf.findtext("emit/CRT") or "").strip()
    reg = {"crt_fornecedor": crt, "fornecedor_simples": crt in ("1", "2", "4"), "rev_credito": 2}
    tot = inf.find("total/IBSCBSTot")
    if tot is not None:
        gi, gc, sn = tot.find("gIBS"), tot.find("gCBS"), tot.find("gTribSN")
        ibs = num(gi.findtext("vIBS")) if gi is not None else 0.0
        cbs = num(gc.findtext("vCBS")) if gc is not None else 0.0
        pres_ibs = num(gi.findtext("vCredPres")) if gi is not None else 0.0
        pres_cbs = num(gc.findtext("vCredPres")) if gc is not None else 0.0
        if sn is not None and gi is None and gc is None:          # Simples no DAS: só a composição do DAS
            ibs, cbs = num(sn.findtext("vIBSSN")), num(sn.findtext("vCBSSN"))
        return {"ibs": round(ibs, 2), "cbs": round(cbs, 2), "ibs_cred_presumido": round(pres_ibs, 2), "cbs_cred_presumido": round(pres_cbs, 2),
                "ibs_cbs_base": num(tot.findtext("vBCIBSCBS")), "tem_ibs_cbs": True, "ibs_cbs_das": sn is not None and gi is None, **reg}
    itens = [d.find("imposto/IBSCBS") for d in inf.findall("det")]
    itens = [x for x in itens if x is not None]
    if not itens:
        return {"ibs": 0.0, "cbs": 0.0, "ibs_cred_presumido": 0.0, "cbs_cred_presumido": 0.0, "ibs_cbs_base": 0.0, "tem_ibs_cbs": False, **reg}
    return {"ibs": round(sum(soma(x, "vIBSUF", "vIBSMun", "vIBSSN") for x in itens), 2),
            "cbs": round(sum(soma(x, "vCBS", "vCBSSN") for x in itens), 2),
            "ibs_cred_presumido": 0.0, "cbs_cred_presumido": 0.0, "ibs_cbs_base": round(sum(soma(x, "vBC") for x in itens), 2),
            "tem_ibs_cbs": True, **reg}


def ler_xml(texto: str) -> dict:
    try:
        raiz = xml_seguro(texto)
    except ET.ParseError:
        raise ValueError("O arquivo XML não pôde ser lido. Confira se é o XML da NF-e.")
    for el in raiz.iter():                                 # tira o namespace para simplificar as buscas
        el.tag = el.tag.split("}")[-1]
    inf = next(raiz.iter("infNFe"), None)
    if inf is None:
        raise ValueError("Este XML não é de uma NF-e (não achei o bloco infNFe).")
    g = lambda no, cam: (no.findtext(cam) or "").strip() if no is not None else ""          # noqa: E731
    ide, emit, dest, tot = inf.find("ide"), inf.find("emit"), inf.find("dest"), inf.find("total/ICMSTot")
    chave = re.sub(r"\D", "", inf.get("Id") or "")
    dn = _norm(g(dest, "xNome"))
    nota = {"origem": "xml", "chave": chave or None, "cnpj": _cnpj_fmt(g(emit, "CNPJ") or g(emit, "CPF")), "numero": g(ide, "nNF") or None,
            "serie": g(ide, "serie") or None, "fornecedor": _norm(g(emit, "xFant") or g(emit, "xNome")) or None,
            "emissao": (g(ide, "dhEmi") or g(ide, "dEmi"))[:10] or None, "dest_nome": dn or None,
            "dest_cnpj": _cnpj_fmt(g(dest, "CNPJ") or g(dest, "CPF")),
            "empresa": "LUMERIS" if "LUMERIS" in dn else ("ILUMINAR" if "ILUMINAR" in dn else None)}
    avisos = []
    if dn and not nota["empresa"]:
        avisos.append(f"A nota está em nome de {dn.title()}, não da empresa. Confira se o material vai mesmo para o estoque.")
    itens = []
    for det in inf.findall("det"):
        p = det.find("prod")
        vt = num(g(p, "vProd"))
        extra = -num(g(p, "vDesc")) + num(g(p, "vFrete")) + num(g(p, "vSeg")) + num(g(p, "vOutro"))
        imp = det.find("imposto")
        if imp is not None:
            extra += sum(num(e.text) for tag in ("vIPI", "vICMSST", "vFCPST", "vII") for e in imp.iter(tag))
        q = num(g(p, "qCom"))
        ct = round(vt + extra, 2)
        itens.append({"n": len(itens) + 1, "codigo": g(p, "cProd"), "descricao": g(p, "xProd"), "ncm": g(p, "NCM"), "cfop": g(p, "CFOP"),
                      "un": g(p, "uCom").upper(), "qtd": q, "v_unit": num(g(p, "vUnCom")), "v_total": vt, "conferir": False,
                      "custo_total": ct, "custo_unit": round(ct / q, 6) if q else None})
    if not itens:
        raise ValueError("O XML não tem itens de produto.")
    total = num(g(tot, "vNF")) or round(sum(i["custo_total"] for i in itens), 2)
    dif = round(total - sum(i["custo_total"] for i in itens), 2)
    if abs(dif) >= 0.01:                                   # arredondamento ou imposto só no total: vai para o maior item
        maior = max(itens, key=lambda i: i["custo_total"])
        maior["custo_total"] = round(maior["custo_total"] + dif, 2)
        maior["custo_unit"] = round(maior["custo_total"] / maior["qtd"], 6) if maior["qtd"] else None
    dups = [{"vencimento": g(d, "dVenc")[:10], "valor": num(g(d, "vDup"))} for d in inf.findall("cobr/dup") if g(d, "dVenc")]
    nota.update(**ibs_cbs_da_nota(inf))
    nota.update(itens=itens, total_produtos=num(g(tot, "vProd")), total_nota=round(total, 2), desconto=num(g(tot, "vDesc")),
                frete=num(g(tot, "vFrete")), ipi=num(g(tot, "vIPI")), st=num(g(tot, "vST")),
                outras=round(num(g(tot, "vOutro")) + num(g(tot, "vSeg")), 2), duplicatas=dups, avisos=avisos,
                rateio=any(abs(i["custo_total"] - i["v_total"]) > 0.005 for i in itens))
    return nota


# ------------------------------------------------------------------ sugestão do item do estoque
CORES = {"PT": "PRETO", "PR": "PRETO", "PRETA": "PRETO", "VM": "VERMELHO", "VERMELHA": "VERMELHO", "AZ": "AZUL", "VD": "VERDE",
         "AM": "AMARELO", "AMARELA": "AMARELO", "BR": "BRANCO", "BC": "BRANCO", "BCO": "BRANCO", "BRANCA": "BRANCO", "CZ": "CINZA"}
NOMES_COR = set(CORES.values())
SINONIMOS = {"SB": ("STRING", "BOX"), "REISOLAR": ("SOLAR",), "FOTOVOLTAICO": ("SOLAR",), "PLUG": ("PLUGUE",), "DISJ": ("DISJUNTOR",),
             "ABRAC": ("ABRACADEIRA",), "TERM": ("TERMINAL",), "ELETROD": ("ELETRODUTO",), "PARAF": ("PARAFUSO",), "CONEC": ("CONECTOR",),
             "BIPOLAR": ("BI",), "TRIPOLAR": ("TRI",), "SCHNRIDER": ("SCHNEIDER",)}
VAZIAS = {"DE", "DO", "DA", "DOS", "DAS", "COM", "PARA", "POR", "EM", "NO", "NA", "MM", "MM2", "MT", "MTS", "METRO", "METROS", "UN",
          "UND", "PC", "PCT", "PCS", "COD", "REF", "FLEX", "FLEXIVEL", "ANTI", "CHAMA", "TIPO", "PAR", "KIT", "ATE", "FURO", "RL"}


def tokens(s) -> set:
    """Palavras que identificam o item: sem acento, cores por extenso, medidas normalizadas (6,00 mm² -> 6)."""
    s = _norm(s)
    s = re.sub(r"\bPCT\.?\s*\d+\b", " ", s)                       # tamanho do pacote não identifica o item
    s = re.sub(r"\b1\s*X\s*(?=\d)", " ", s)                       # "1x6,00" = um condutor de 6 mm
    out = set()
    for t in re.findall(r"\d+/\d+|\d+(?:[.,]\d+)?[A-Z]*|[A-Z]+[0-9]*[A-Z0-9]*", s):
        m = re.fullmatch(r"(\d+)(?:[.,](\d+))?(MM2?|M|MT|MTS)?", t)
        if m:
            dec = (m.group(2) or "").rstrip("0")
            out.add(m.group(1).lstrip("0") + ("." + dec if dec else "") or "0")
            continue
        t = CORES.get(t, t)
        if t in SINONIMOS:
            out.update(SINONIMOS[t])
        elif len(t) > 1 and t not in VAZIAS:
            out.add(t)
    return out


def _critico(t) -> bool:
    return t in NOMES_COR or bool(re.fullmatch(r"\d+(\.\d+)?|\d+/\d+", t))


def _forn_chave(s):
    p = [w for w in re.findall(r"[A-Z0-9]+", _norm(s)) if len(w) > 2 and w not in ("LTDA", "IND", "COM", "COMERCIO", "INDUSTRIA")]
    return p[0] if p else ""


def sugerir(con, nota: dict, itens_estoque: list) -> list:
    """Para cada linha da nota: o item do estoque mais provável, a confiança e até 3 alternativas.
    Ordem: 1) o que já foi escolhido antes para esse código do fornecedor (aprendido); 2) semelhança do nome,
    reforçada por preço parecido e por já ter comprado o item desse fornecedor."""
    ativos = [i for i in itens_estoque if i.get("ativo") != 0]
    tk = {i["id"]: tokens(i["nome"]) for i in ativos}
    df = {}
    for s in tk.values():
        for t in s:
            df[t] = df.get(t, 0) + 1
    n = max(len(ativos), 1)
    idf = {t: math.log(1 + n / c) for t, c in df.items()}
    cnpj = re.sub(r"\D", "", nota.get("cnpj") or "")
    mapa = {}
    if cnpj:
        for r in con.execute("SELECT cod_forn, descricao, item_id, fator FROM estoque_nf_mapa WHERE cnpj=?", (cnpj,)):
            mapa[(r["cod_forn"] or "", "")] = r
            mapa[("", _norm(r["descricao"]))] = r
    fk = _forn_chave(nota.get("fornecedor"))
    ja = set()
    if fk:
        ja = {r["item_id"] for r in con.execute("SELECT DISTINCT item_id, fornecedor FROM estoque_entradas") if _forn_chave(r["fornecedor"]) == fk}
    por_id = {i["id"]: i for i in ativos}
    out = []
    for ln in nota.get("itens") or []:
        r = mapa.get((ln.get("codigo") or "", "")) if ln.get("codigo") else None
        r = r or mapa.get(("", _norm(ln.get("descricao"))))
        if r is not None and (r["item_id"] is None or r["item_id"] in por_id):
            out.append({"n": ln["n"], "acao": "item" if r["item_id"] else "fora", "item_id": r["item_id"], "confianca": "aprendido",
                        "fator": num(r["fator"]) or 1.0, "candidatos": []})
            continue
        tn = tokens(ln.get("descricao"))
        cands = []
        for i in ativos:
            ti = tk[i["id"]]
            peso = sum(idf[t] for t in ti)
            comum = ti & tn
            if not peso or not comum or (len(comum) < 2 and len(ti) > 1):
                continue
            s = sum(idf[t] for t in comum) / peso
            if any(_critico(t) for t in ti - tn):                 # bitola ou cor do item não aparece na nota
                s *= 0.6
            cu, cm = num(ln.get("custo_unit")), num(i.get("custo_medio"))
            if cu > 0 and cm > 0:
                rz = max(cu, cm) / min(cu, cm)
                s += 0.08 if rz <= 1.35 else (-0.15 if rz >= 4 else 0)
            if i["id"] in ja:
                s += 0.08
            cands.append((round(min(s, 1.0), 3), i["id"]))
        cands.sort(key=lambda c: (-c[0], por_id[c[1]]["nome"]))
        top = cands[:3]
        melhor = top[0] if top else None
        folga = (melhor[0] - top[1][0]) if len(top) > 1 else 1.0
        conf = None
        if melhor and melhor[0] >= 0.8 and folga >= 0.05 and len(tk[melhor[1]]) >= 3:      # nome curto demais não dá certeza
            conf = "alta"
        elif melhor and melhor[0] >= 0.6:
            conf = "media"
        out.append({"n": ln["n"], "acao": "item" if conf else "indefinido", "item_id": melhor[1] if conf else None, "confianca": conf, "fator": 1.0,
                    "candidatos": [{"item_id": iid, "nome": por_id[iid]["nome"], "pontos": p} for p, iid in top]})
    return out
