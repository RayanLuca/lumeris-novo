"""Notas EMITIDAS fora do sistema trazidas para Notas emitidas (25/11/2026).

- NFS-e (Lumeris pelo Nacional e Iluminar por Sorocaba, que usa a mesma API e DPS): vêm sozinhas na mesma busca do
  Ambiente Nacional (ADN) que já traz as NFS-e recebidas — botão "Buscar notas" e a rotina de 10 em 10 minutos.
  Antes o ADN mandava as emitidas e o sistema as ignorava.
- NF-e (SEFAZ-SP): a Distribuição DF-e da SEFAZ não devolve as notas que a própria empresa emitiu; entram pelo botão
  "Importar XML" de Notas emitidas (vários arquivos de uma vez). O XML do evento de cancelamento também pode ser importado:
  a nota passa para cancelada.
- Entram como "Emitida no site" (emitida_fora), com o XML guardado; o PDF sai do XML como nas demais.
- A mesma nota não entra duas vezes (pela chave de acesso). Se a nota já foi registrada à mão pelo "Registrar emitida"
  (mesmo número, empresa e tipo, sem XML), o XML é anexado a ela em vez de criar outra.
"""
from __future__ import annotations

import base64
import re

from . import db
from .fiscal_cadastros import _dir, empresa_cfg, evento
from .fiscal_regras import EMPRESAS, _agora, _js, so_digitos
from .util import num


def _empresa_do_cnpj(con, cnpj):
    cnpj = so_digitos(cnpj)
    for emp in EMPRESAS:
        if cnpj and so_digitos(empresa_cfg(con, emp).get("cnpj")) == cnpj:
            return emp
    return None


def _tot(xml, campo):
    """Campo do total da NF-e (ICMSTot), lido do XML."""
    m = re.search(r"<ICMSTot>.*?<" + campo + r">([\d.]+)</" + campo + ">", xml, re.S)
    return m.group(1) if m else 0


def _ler(xml: str) -> dict:
    """Reconhece NF-e (com ou sem nfeProc), NFS-e do leiaute nacional e o evento de cancelamento da NF-e."""
    if "infNFSe" in xml:
        from .danfse import ler_xml
        d = ler_xml(xml)
        return {"tipo": "NFSE", "chave": d["chave"], "numero": d["numero"], "serie": None,
                "emissao": (d.get("dh_emi") or d.get("dh_proc") or "")[:10], "emit_doc": d["emit"]["doc"],
                "tomador": {"nome": d["toma"]["nome"] or "", "cpf_cnpj": so_digitos(d["toma"]["doc"])},
                "total": num(d.get("v_serv")), "amb": d.get("amb"),
                # mesmos campos das notas emitidas pelo sistema: a lista e o detalhe mostram ISS, retenções e líquido
                "valores": {"iss": round(num(d.get("v_iss")), 2), "total_retencoes": round(num(d.get("v_ret")), 2),
                            "liquido": round(num(d.get("v_liq")) or num(d.get("v_serv")), 2)}}
    if "procEventoNFe" in xml or "<evento" in xml and "infEvento" in xml:
        from .nfe import xml_seguro
        raiz = xml_seguro(xml.encode("utf-8"))
        ns = {"n": "http://www.portalfiscal.inf.br/nfe"}
        tp = raiz.findtext(".//n:infEvento/n:tpEvento", "", ns)
        chave = raiz.findtext(".//n:infEvento/n:chNFe", "", ns)
        cstat = raiz.findtext(".//n:retEvento//n:cStat", "", ns) or raiz.findtext(".//n:infEvento/n:cStat", "", ns)
        return {"tipo": "EVENTO", "evento": tp, "chave": chave, "cstat": cstat, "emit_doc": chave[6:20] if len(chave) == 44 else ""}
    if "infNFe" in xml:
        from .nfe import ler_xml
        n = ler_xml(xml)
        amb = re.search(r"<tpAmb>(\d)</tpAmb>", xml)
        return {"tipo": "NFE", "chave": n.get("chave"), "numero": n.get("numero"), "serie": n.get("serie"),
                "emissao": n.get("emissao"), "emit_doc": n.get("cnpj"),
                "tomador": {"nome": n.get("dest_nome") or "", "cpf_cnpj": so_digitos(n.get("dest_cnpj"))},
                "total": num(n.get("total_nota")), "amb": amb.group(1) if amb else None,
                "autorizada": "<protNFe" in xml, "valores": {"icms": round(num(_tot(xml, "vICMS")), 2)}}
    raise ValueError("Arquivo não reconhecido como NF-e ou NFS-e.")


def registrar_xml(con, xml: str, origem="importacao") -> dict:
    """Grava uma nota emitida pelas empresas a partir do XML. Devolve {"id", "acao": nova|anexada|repetida|cancelada}.
    ValueError se o XML não for de nota emitida pela Iluminar/Lumeris."""
    n = _ler(xml)
    emp = _empresa_do_cnpj(con, n.get("emit_doc"))
    if not emp:
        raise ValueError("Esta nota não foi emitida pela Iluminar nem pela Lumeris (confira o CNPJ do emitente). "
                         "Nota de fornecedor entra em Notas recebidas.")
    if not n.get("chave"):
        raise ValueError("XML sem chave de acesso.")
    if n["tipo"] == "EVENTO":
        return _cancelamento(con, emp, n, xml)
    if n.get("amb") == "2":
        raise ValueError("Nota de homologação (teste, sem valor fiscal): não entra em Notas emitidas.")
    if n["tipo"] == "NFE" and not n.get("autorizada"):
        raise ValueError("XML da NF-e sem a autorização da SEFAZ (protNFe): importe o XML autorizado.")
    ja = con.execute("SELECT id FROM fiscal_notas WHERE chave=?", (n["chave"],)).fetchone()
    if ja:
        return {"id": ja["id"], "acao": "repetida", "numero": n["numero"], "empresa": emp}
    nome = f"{(n['emissao'] or '')[:7]}_{n['tipo'].lower()}_{re.sub(r'[^0-9A-Za-z]', '', str(n['numero'] or ''))}_{n['chave']}.xml"
    p = _dir("emitidas", emp.lower()) / nome
    p.write_text(xml, encoding="utf-8")
    with db.WRITE_LOCK:
        # registrada à mão antes ("Registrar emitida"), sem XML: o XML completa aquela nota
        manual = con.execute("SELECT id FROM fiscal_notas WHERE empresa=? AND tipo=? AND status='emitida_fora' AND ltrim(numero,'0')=? "
                             "AND (chave IS NULL OR chave='') AND (xml_path IS NULL OR xml_path='')",
                             (emp, n["tipo"], str(n["numero"] or "").lstrip("0"))).fetchone()
        if manual:
            con.execute("UPDATE fiscal_notas SET chave=?, xml_path=?, serie=COALESCE(serie, ?), atualizado_em=? WHERE id=?",
                        (n["chave"], str(p), n["serie"], _agora(), manual["id"]))
            con.commit()
            nid, acao = manual["id"], "anexada"
        else:
            cfg = empresa_cfg(con, emp)
            padrao = "sefaz" if n["tipo"] == "NFE" else (cfg.get("nfse_padrao") or "nacional")
            nid = con.execute("INSERT INTO fiscal_notas (empresa, tipo, padrao, status, numero, serie, chave, data_emissao, competencia, "
                              "tomador, servico, itens, valores, xml_path, criado_em, atualizado_em) "
                              "VALUES (?,?,?,'emitida_fora',?,?,?,?,?,?,?,?,?,?,?,?)",
                              (emp, n["tipo"], padrao, n["numero"], n["serie"], n["chave"], n["emissao"] or None, n["emissao"] or None,
                               _js(n["tomador"]), _js({}), _js([]), _js({"total": round(n["total"], 2), **n.get("valores", {})}),
                               str(p), _agora(), _agora())).lastrowid
            con.commit()
            acao = "nova"
    quem = "Ambiente Nacional (ADN)" if origem == "adn" else "importação de XML"
    evento(con, nid, None, "importada", f"Nota emitida fora do sistema trazida pela {quem}: nº {n['numero']}.")
    return {"id": nid, "acao": acao, "numero": n["numero"], "empresa": emp}


def _cancelamento(con, emp, n, xml):
    if n.get("evento") != "110111":
        raise ValueError("Evento da NF-e que não é cancelamento (ex.: carta de correção): nada a importar.")
    if n.get("cstat") not in ("135", "155"):
        raise ValueError("Cancelamento sem o registro da SEFAZ (cStat 135): importe o XML do evento homologado.")
    r = con.execute("SELECT id, numero, status FROM fiscal_notas WHERE chave=?", (n["chave"],)).fetchone()
    if not r:
        raise ValueError("Cancelamento de uma NF-e que ainda não está no sistema: importe primeiro o XML da nota.")
    if r["status"] == "cancelada":
        return {"id": r["id"], "acao": "repetida", "numero": r["numero"], "empresa": emp}
    (_dir("emitidas", emp.lower()) / f"nfe_cancelamento_{n['chave']}.xml").write_text(xml, encoding="utf-8")
    with db.WRITE_LOCK:
        con.execute("UPDATE fiscal_notas SET status='cancelada', atualizado_em=? WHERE id=?", (_agora(), r["id"]))
        con.commit()
    evento(con, r["id"], None, "cancelada", "Cancelamento homologado pela SEFAZ, trazido pela importação do XML do evento.")
    return {"id": r["id"], "acao": "cancelada", "numero": r["numero"], "empresa": emp}


def importar_lote(con, arquivos) -> dict:
    """Botão "Importar XML" de Notas emitidas: cada arquivo independente; os com problema voltam com o motivo."""
    res, erros = [], []
    for a in arquivos or []:
        nome = (a.get("nome") or "arquivo")[:120]
        try:
            raw = base64.b64decode((a.get("base64") or "").split(",", 1)[-1])
            xml = raw.decode("utf-8-sig", errors="strict") if raw[:3] != b"\x1f\x8b\x08" else __import__("gzip").decompress(raw).decode("utf-8")
            res.append({"arquivo": nome, **registrar_xml(con, xml)})
        except (ValueError, UnicodeDecodeError, OSError, AttributeError, KeyError) as e:
            erros.append({"arquivo": nome, "erro": str(e) or "Arquivo inválido."})
    conta = {k: sum(1 for r in res if r["acao"] == k) for k in ("nova", "anexada", "repetida", "cancelada")}
    partes = [f"{conta['nova']} nova(s)"] + [f"{v} {k}(s)" for k, v in (("anexada", conta["anexada"]), ("cancelada", conta["cancelada"]),
                                                                       ("já existia", conta["repetida"])) if v]
    return {"itens": res, "erros": erros, **conta,
            "mensagem": "Notas emitidas importadas: " + ", ".join(partes) + (f"; {len(erros)} com problema." if erros else ".")}
