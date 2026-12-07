"""NFS-e RECEBIDAS (serviços tomados) pelo ADN — Ambiente de Dados Nacional da NFS-e (19/11/2026).

API de contribuintes: GET {base}/DFe/{NSU} com o certificado A1 (mTLS) devolve um lote (até 50) de documentos a partir do
último NSU, cada um com o XML em GZip+Base64 (manual dos contribuintes, APIs ADN). Bases:
  produção           https://adn.nfse.gov.br/contribuintes
  produção restrita  https://adn.producaorestrita.nfse.gov.br/contribuintes
Só entram as NFS-e em que a empresa é TOMADORA (as que ela mesma emitiu também aparecem no ADN e são ignoradas).
Prefeituras fora do Sistema Nacional (ex.: Sorocaba/DSF) não mandam para o ADN: essas continuam por importação manual.
A partir de 2027 a NFS-e de serviço tomado traz CBS/IBS, que viram crédito na apuração (fiscal_reforma)."""
from __future__ import annotations

import base64
import datetime as dt
import gzip
import json
import re

from . import db, sefaz
from .util import num

BASE = {"producao": "https://adn.nfse.gov.br/contribuintes",
        "homologacao": "https://adn.producaorestrita.nfse.gov.br/contribuintes"}
CHAVE_NSU = "adn_ultimo_nsu_{}"
CHAVE_EMITIDAS = "adn_emitidas_desde_inicio_{}"      # já recomeçou do NSU 0 para trazer as emitidas antigas


def _campo(d, *nomes):
    """Campo do JSON sem depender de maiúsculas (a API devolve NSU / Nsu / nsu conforme a versão)."""
    if not isinstance(d, dict):
        return None
    baixo = {str(k).lower(): v for k, v in d.items()}
    for n in nomes:
        if n.lower() in baixo:
            return baixo[n.lower()]
    return None


def _xml(b64):
    raw = base64.b64decode(b64)
    try:
        raw = gzip.decompress(raw)
    except OSError:
        pass
    return raw.decode("utf-8", errors="ignore")


def ler_nfse(xml: str) -> dict:
    """Campos da NFS-e (leiaute nacional) usados na nota recebida e no crédito de CBS/IBS."""
    from .danfse import ler_xml
    d = ler_xml(xml)
    return {"chave": d["chave"], "numero": d["numero"], "emissao": (d.get("dh_emi") or d.get("dh_proc") or "")[:10],
            "prestador": d["emit"]["nome"], "prestador_doc": re.sub(r"\D", "", d["emit"]["doc"] or ""),
            "tomador_doc": re.sub(r"\D", "", d["toma"]["doc"] or ""), "valor": num(d.get("v_serv")),
            "descricao": d.get("descricao"), "ibs": num(d.get("ibs")), "cbs": num(d.get("cbs")),
            "simples": d.get("simples")}


def salvar(con, emp, cnpj, xml, origem="adn") -> dict | None:
    """Grava a NFS-e recebida (só se a empresa for a tomadora). Devolve o registro novo, ou None se não interessa/repetida."""
    from .fiscal_cadastros import _dir, evento
    from .fiscal_regras import _agora, _js
    n = ler_nfse(xml)
    if n["chave"] and n["prestador_doc"] == cnpj:   # emitida pela própria empresa: vai para Notas emitidas (25/11/2026)
        from .fiscal_emitidas_import import registrar_xml
        r = registrar_xml(con, xml, origem="adn")
        return {"id": r["id"], "emitida": True, "nova": r["acao"] in ("nova", "anexada"), **n}
    if not n["chave"] or n["tomador_doc"] != cnpj:
        return None
    if con.execute("SELECT 1 FROM fiscal_recebidas WHERE chave=?", (n["chave"],)).fetchone():
        return None
    p = _dir("recebidas", emp.lower()) / f"nfse_{n['chave']}.xml"
    p.write_text(xml, encoding="utf-8")
    dados = {"descricao": n["descricao"], "ibs": n["ibs"], "cbs": n["cbs"], "ibs_cred_presumido": 0.0, "cbs_cred_presumido": 0.0,
             "tem_ibs_cbs": bool(n["ibs"] or n["cbs"]), "fornecedor_simples": bool(n["simples"]), "rev_credito": 2}
    with db.WRITE_LOCK:
        rid = con.execute("INSERT INTO fiscal_recebidas (empresa, numero, serie, emissao, emitente, emitente_cnpj, valor, xml_path, dados, "
                          "tipo, chave, situacao, manifestacao, origem, criado_em) VALUES (?,?,?,?,?,?,?,?,?, 'NFSE', ?, 'completa', 'pendente', ?, ?)",
                          (emp, n["numero"], None, n["emissao"], n["prestador"], n["prestador_doc"], n["valor"], str(p), _js(dados),
                           n["chave"], origem, _agora())).lastrowid
        con.commit()
    evento(con, None, rid, "xml", "NFS-e de serviço tomado recebida do Ambiente Nacional (ADN).")
    from .estoque_fornecedores import sincronizar
    sincronizar(con)                     # fornecedor novo entra no cadastro na hora (4/12/2026)
    return {"id": rid, **n}


def distribuir(con, emp, ambiente="producao", rest=None, max_lotes=20) -> dict:
    """Busca as NFS-e novas no ADN a partir do último NSU guardado. `rest(metodo, url, corpo)` simula nos testes."""
    cfg, cnpj, arq, senha = sefaz._credenciais(con, emp)
    chamar = rest or (lambda m, u, c: sefaz.chamar_rest(arq, senha, m, u, c))
    chave_nsu = CHAVE_NSU.format(emp)
    r = con.execute("SELECT valor FROM params WHERE chave=?", (chave_nsu,)).fetchone()
    nsu = int(num(r["valor"])) if r and r["valor"] else 0
    # 25/11/2026: as emitidas passaram a ser guardadas; uma vez por empresa a busca recomeça do NSU 0 para trazer as que
    # já tinham passado (as recebidas repetidas são ignoradas pela chave)
    refeito = bool((con.execute("SELECT valor FROM params WHERE chave=?", (CHAVE_EMITIDAS.format(emp),)).fetchone() or [None])[0])
    if not refeito:
        nsu = 0
    novas, emitidas, lidos = [], [], 0
    for _ in range(max_lotes):
        # sem cnpjConsulta o ADN rejeita (400 "InscricaoCertificado") — produção restrita, 19/11/2026
        codigo, corpo = chamar("GET", f"{BASE[ambiente]}/DFe/{nsu}?cnpjConsulta={cnpj}&lote=true", None)
        try:
            d = json.loads(corpo or "{}")
        except ValueError:
            d = {}
        status = str(_campo(d, "StatusProcessamento") or "").upper()
        if codigo == 404 or "NENHUM" in status:  # nada novo
            break
        if codigo != 200:
            erros = "; ".join(str(_campo(e, "Descricao", "Mensagem") or e) for e in (_campo(d, "Erros") or []))
            raise ValueError(f"O Ambiente Nacional (ADN) recusou a consulta (HTTP {codigo}{', ' + status if status else ''}"
                             f"{': ' + erros if erros else ''}). Tente mais tarde.")
        lote = _campo(d, "LoteDFe", "loteDFe", "documentos") or []
        if not lote:
            break
        for doc in lote:
            lidos += 1
            nsu = max(nsu, int(num(_campo(doc, "NSU"))))
            tipo = str(_campo(doc, "TipoDocumento") or "NFSE").upper()
            b64 = _campo(doc, "ArquivoXml", "arquivoXml")
            if not b64 or "EVENTO" in tipo:
                continue
            try:
                x = salvar(con, emp, cnpj, _xml(b64))
            except (ValueError, AttributeError, KeyError, OSError):
                continue
            if x and x.get("emitida"):
                if x["nova"]:
                    emitidas.append(x["id"])
            elif x:
                novas.append(x["id"])
        db.set_params(con, {chave_nsu: str(nsu)})
        if len(lote) < 50:
            break
    if not refeito:                              # recomeçou do 0: a próxima busca segue de onde esta parou
        db.set_params(con, {chave_nsu: str(nsu), CHAVE_EMITIDAS.format(emp): "1"})
    return {"novas": len(novas), "emitidas": len(emitidas), "lidos": lidos, "ultimo_nsu": nsu,
            "quando": dt.datetime.now().isoformat(timespec="seconds"),
            "mensagem": f"Ambiente Nacional: {len(novas)} NFS-e de serviço tomado nova(s)"
                        + (f" e {len(emitidas)} NFS-e emitida(s) pela empresa trazida(s) para Notas emitidas." if emitidas else ".")}
