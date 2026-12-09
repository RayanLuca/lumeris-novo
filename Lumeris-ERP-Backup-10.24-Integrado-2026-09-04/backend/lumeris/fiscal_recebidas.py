"""Bloco Fiscal – notas recebidas (compras contra os CNPJs das empresas): guardar e importar o XML, lista com filtros,
manifestação do destinatário, gerar as contas a pagar e buscar notas novas na SEFAZ (distribuição).
Separado do fiscal.py em 16/11/2026 sem mudar comportamento; o fiscal.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import base64
import datetime as dt
from pathlib import Path

from . import db
from .util import norm_empresa, num, parse_date
from .fiscal_regras import EMPRESAS, MANIFESTACOES, _agora, _jl, _js, so_digitos
from .fiscal_cadastros import _dir, empresa_cfg, evento
from .fiscal_provedores import adaptador


# campos do crédito de CBS/IBS guardados em fiscal_recebidas.dados (rev_credito 2 = já lê regime do fornecedor e gTribSN)
CAMPOS_CREDITO = ("ibs", "cbs", "ibs_cred_presumido", "cbs_cred_presumido", "ibs_cbs_base", "tem_ibs_cbs", "ibs_cbs_das",
                  "crt_fornecedor", "fornecedor_simples", "rev_credito")


# ------------------------------------------------------------------ notas recebidas
def salvar_xml_recebido(con, texto, origem="xml", emp=None):
    """Grava o XML completo de uma NF-e recebida. Se a nota já existe só como resumo (vindo da SEFAZ), completa o registro.
    A empresa sai do CNPJ do destinatário."""
    from . import nfe
    n = nfe.ler_xml(texto)
    if not n.get("chave"):
        raise ValueError("XML sem chave de acesso.")
    dest = so_digitos(n.get("dest_cnpj"))
    emp = next((e for e in EMPRESAS if dest and so_digitos(empresa_cfg(con, e).get("cnpj")) == dest), None) or emp or n.get("empresa")
    atual = con.execute("SELECT id, situacao FROM fiscal_recebidas WHERE chave=?", (n["chave"],)).fetchone()
    if atual and atual["situacao"] not in ("resumo",):
        return {"duplicada": True, "chave": n["chave"], "id": atual["id"]}
    p = _dir("recebidas", (emp or "outras").lower()) / f"{n['chave']}.xml"
    p.write_text(texto, encoding="utf-8")
    resumo = {k: n.get(k) for k in ("itens", "duplicatas", "total_produtos", "frete", "desconto", "ipi", "st", "avisos", "dest_nome", "dest_cnpj",
                                    *CAMPOS_CREDITO)}
    vals = (emp, n.get("numero"), n.get("serie"), n.get("emissao"), n.get("fornecedor"), so_digitos(n.get("cnpj")), n.get("total_nota"), str(p), _js(resumo))
    with db.WRITE_LOCK:
        if atual:
            con.execute("UPDATE fiscal_recebidas SET empresa=?, numero=?, serie=?, emissao=?, emitente=?, emitente_cnpj=?, valor=?, xml_path=?, dados=?, "
                        "situacao='completa' WHERE id=?", vals + (atual["id"],))
            rid = atual["id"]
        else:
            rid = con.execute("INSERT INTO fiscal_recebidas (empresa, numero, serie, emissao, emitente, emitente_cnpj, valor, xml_path, dados, "
                              "tipo, chave, situacao, manifestacao, origem, criado_em) VALUES (?,?,?,?,?,?,?,?,?, 'NFE', ?, 'completa', 'pendente', ?, ?)",
                              vals + (n["chave"], origem, _agora())).lastrowid
        con.commit()
    evento(con, None, rid, "xml", "XML completo recebido" + (" da SEFAZ." if origem == "sefaz" else "."))
    from .estoque_fornecedores import sincronizar
    sincronizar(con)                     # fornecedor novo entra no cadastro na hora (4/12/2026)
    return {"id": rid, "chave": n["chave"], "empresa": emp, "atualizada": bool(atual)}


def importar_xml(con, nome, conteudo_b64):
    """Importa o XML de uma NF-e recebida (compra), enviado à mão."""
    texto = base64.b64decode(conteudo_b64 or "").decode("utf-8", errors="ignore")
    r = salvar_xml_recebido(con, texto, "xml")
    if not r.get("duplicada"):
        evento(con, None, r["id"], "importada", f"XML importado ({nome}).")
    return r


def importar_lote(con, arquivos):
    """Vários XMLs de uma vez: cada arquivo é independente. Os válidos entram; os com problema voltam em "erros" com o
    motivo. Se nenhum entrou nem já existia, o erro do primeiro arquivo é devolvido como antes (um arquivo só, ruim)."""
    itens, erros = [], []
    for a in arquivos or []:
        try:
            itens.append(importar_xml(con, a.get("nome"), a.get("base64")))
        except ValueError as e:
            erros.append({"nome": a.get("nome") or "(sem nome)", "erro": str(e)})
    if erros and not itens:
        raise ValueError(erros[0]["erro"] if len(erros) == 1 else
                         "Nenhum arquivo foi importado: " + " · ".join(f'{x["nome"]}: {x["erro"]}' for x in erros[:5]))
    return {"importadas": sum(1 for r in itens if r.get("id") and not r.get("duplicada")),
            "duplicadas": sum(1 for r in itens if r.get("duplicada")), "itens": itens, "erros": erros}


def ciencia_automatica(con, emp) -> bool:
    return bool(empresa_cfg(con, emp).get("ciencia_auto", True))


def recebidas(con, filtros=None):
    f = filtros or {}
    sql, a = "SELECT * FROM fiscal_recebidas WHERE 1=1", []
    for k in ("empresa", "manifestacao"):
        if f.get(k):
            sql += f" AND {k}=?"
            a.append(f[k])
    out = []
    lancadas = {so_digitos(r[0]): r[1] for r in con.execute("SELECT chave, id FROM estoque_nf WHERE chave IS NOT NULL")} if _tem_tabela(con, "estoque_nf") else {}
    for r in con.execute(sql + " ORDER BY emissao DESC, id DESC", a):
        d = dict(r)
        d["dados"] = _jl(d.get("dados"), {})
        d["manifestacao_rotulo"] = MANIFESTACOES.get(d["manifestacao"], d["manifestacao"])
        d["no_estoque"] = so_digitos(d["chave"]) in lancadas
        if d["no_estoque"]:                       # lançada (pela fila ou à mão com o mesmo XML/PDF)
            d["estoque_status"] = "lancada"
        d["estoque_divergencia"] = _jl(d.get("estoque_divergencia"), None)
        out.append(d)
    return out


# ------------------------------------------------------------------ nota recebida -> conferência do estoque (18/11/2026)
def enviar_estoque(con, rid, enviar=True):
    """O financeiro marca a nota recebida como compra de estoque: ela entra na fila "Aguardando conferência" do Estoque,
    onde o almoxarifado confere o que chegou e dá a entrada (lida do XML, sem OCR). enviar=False tira da fila."""
    r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ValueError("Nota não encontrada.")
    lancada = r["estoque_status"] == "lancada" or bool(
        _tem_tabela(con, "estoque_nf") and con.execute("SELECT 1 FROM estoque_nf WHERE chave=?", (r["chave"],)).fetchone())
    if lancada:
        raise ValueError("Esta nota já deu entrada no estoque.")
    if enviar:
        if r["tipo"] == "NFSE":
            raise ValueError("NFS-e é de serviço: não tem material para dar entrada no estoque.")
        if r["situacao"] == "cancelada":
            raise ValueError("Nota cancelada pelo emitente não vai para o estoque.")
        if not r["xml_path"] or not Path(r["xml_path"]).exists():
            raise ValueError("Esta nota ainda não tem o XML completo (só o resumo da SEFAZ). Dê ciência ou importe o XML antes de enviar ao estoque.")
        with db.WRITE_LOCK:
            con.execute("UPDATE fiscal_recebidas SET estoque_status='aguardando', estoque_enviada_em=? WHERE id=?", (_agora(), rid))
            con.commit()
        evento(con, None, rid, "estoque", "Enviada ao estoque para conferência e entrada.")
    else:
        with db.WRITE_LOCK:
            con.execute("UPDATE fiscal_recebidas SET estoque_status=NULL, estoque_enviada_em=NULL WHERE id=?", (rid,))
            con.commit()
        evento(con, None, rid, "estoque", "Retirada da fila do estoque.")
    return {"ok": True}


def fila_estoque(con):
    """Notas recebidas aguardando a conferência do almoxarifado (a tela do operador mostra fornecedor, nº e itens)."""
    out = []
    for r in con.execute("SELECT * FROM fiscal_recebidas WHERE estoque_status='aguardando' ORDER BY estoque_enviada_em, id"):
        d = _jl(r["dados"], {})
        its = d.get("itens") or []
        out.append({"id": r["id"], "numero": r["numero"], "fornecedor": r["emitente"], "emissao": r["emissao"], "empresa": r["empresa"],
                    "enviada_em": r["estoque_enviada_em"], "itens": len(its),
                    "resumo": ", ".join(str(i.get("descricao") or "")[:40] for i in its[:3]) + ("…" if len(its) > 3 else "")})
    return out


def _tem_tabela(con, nome):
    if not con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (nome,)).fetchone():
        return False
    return "chave" in {r[1] for r in con.execute(f"PRAGMA table_info({nome})")}


def _nome_arquivo(emissao, numero, emitente, ext):
    """2026-11-13_NF 9537_REICON SP.pdf – ordena por data na pasta do Drive."""
    import re
    emit = re.sub(r"[^0-9A-Za-zÀ-ÿ&.\- ]+", "", str(emitente or "")).strip()[:50] or "emitente"
    return f"{str(emissao or '')[:10]}_NF {numero or 's-n'}_{emit}.{ext}"


def pdf_recebida(con, rid):
    """PDF da nota recebida (DANFE) gerado do XML; sem XML completo, uma página com o resumo da SEFAZ.
    Devolve (bytes, nome do arquivo)."""
    from . import danfe
    r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ValueError("Nota não encontrada.")
    r = dict(r)
    cancelada = r.get("situacao") == "cancelada"
    if r.get("xml_path") and Path(r["xml_path"]).exists() and r.get("tipo") == "NFSE":     # serviço tomado (ADN): DANFSe
        from . import danfse
        pdf = danfse.gerar(Path(r["xml_path"]).read_text(encoding="utf-8"), cancelada)
    elif r.get("xml_path") and Path(r["xml_path"]).exists():
        pdf = danfe.gerar(Path(r["xml_path"]).read_text(encoding="utf-8"), cancelada)
    else:
        pdf = danfe.gerar_resumo(r, cancelada)
    return pdf, _nome_arquivo(r.get("emissao"), r.get("numero"), r.get("emitente"), "pdf")


def xml_recebida(con, rid):
    r = con.execute("SELECT xml_path FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()
    if not r or not r["xml_path"] or not Path(r["xml_path"]).exists():
        raise ValueError("XML não encontrado.")
    return Path(r["xml_path"]).read_text(encoding="utf-8")


def manifestar(con, rid, tipo, justificativa=None):
    """Manifestação do destinatário. Com integração de recebimento ativa vai para a SEFAZ; sem ela, fica só registrada aqui."""
    if tipo not in MANIFESTACOES or tipo == "pendente":
        raise ValueError("Manifestação inválida.")
    if tipo == "nao_realizada" and len((justificativa or "").strip()) < 15:
        raise ValueError("Para 'Operação não realizada' escreva a justificativa (mínimo 15 caracteres).")
    r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ValueError("Nota não encontrada.")
    ad = adaptador(con, r["empresa"] or "ILUMINAR", "recebimento")
    if ad is not None:
        ad.manifestar({"chave": r["chave"], "tipo": tipo, "justificativa": justificativa})
    with db.WRITE_LOCK:
        con.execute("UPDATE fiscal_recebidas SET manifestacao=? WHERE id=?", (tipo, rid))
        con.commit()
    evento(con, None, rid, "manifestacao", MANIFESTACOES[tipo] + ("" if ad else " (registrada aqui; envio à SEFAZ quando a integração estiver ativa)"))


def gerar_contas(con, rid, codigo_dre=None):
    """Cria as contas a pagar (Custos) a partir das duplicatas da nota recebida (uma por parcela), no mês do vencimento."""
    r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ValueError("Nota não encontrada.")
    if r["custo_ids"]:
        raise ValueError("As contas a pagar desta nota já foram geradas.")
    if _tem_tabela(con, "estoque_nf"):          # entrada no estoque já criou ou ligou a conta: não gera de novo (18/11/2026)
        e = con.execute("SELECT custo_ids FROM estoque_nf WHERE chave=? AND COALESCE(custo_ids, '') NOT IN ('', '[]')", (r["chave"],)).fetchone()
        if e:
            raise ValueError("As contas a pagar desta nota já foram criadas na entrada do estoque.")
    dados = _jl(r["dados"], {})
    dups = dados.get("duplicatas") or [{"vencimento": r["emissao"], "valor": r["valor"]}]
    ids = []
    cod = int(codigo_dre) if str(codigo_dre or "").isdigit() else None
    with db.transacao_imediata(con):
        # reserva: só quem marcar a nota (que ainda não tem contas) cria as contas; a outra requisição igual não afeta linha
        if con.execute("UPDATE fiscal_recebidas SET custo_ids='gerando' WHERE id=? AND COALESCE(custo_ids, '')=''", (rid,)).rowcount != 1:
            raise ValueError("As contas a pagar desta nota já foram geradas.")
        for i, d in enumerate(dups, 1):
            venc = parse_date(d.get("vencimento")) or parse_date(r["emissao"]) or dt.date.today()
            ids.append(con.execute(
                "INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento, fornecedor, categoria, parcela, observacao) "
                "VALUES (?,?,?,?,?,?, 'AGENDADO', ?,?,?,?,?)",
                (venc.year, venc.month, cod, f'NF {r["numero"] or ""} · {r["emitente"] or ""}'.strip(), r["empresa"] or "ILUMINAR",
                 num(d.get("valor")), venc.isoformat(), r["emitente"], "Compras",
                 f"{i}/{len(dups)}" if len(dups) > 1 else None, f'Chave {r["chave"]}')).lastrowid)
        con.execute("UPDATE fiscal_recebidas SET custo_ids=? WHERE id=?", (",".join(map(str, ids)), rid))
    evento(con, None, rid, "contas", f"{len(ids)} conta(s) a pagar criadas em Custos.")
    return {"criadas": len(ids)}


def distribuir(con, emp):
    """Busca notas novas contra o CNPJ (Distribuição DF-e da SEFAZ / ADN / provedor). Regra da SEFAZ: sem documento novo,
    só consultar de novo depois de 1 hora."""
    emp = norm_empresa(emp, "ILUMINAR")
    ad = adaptador(con, emp, "recebimento")
    if ad is None:
        raise ValueError("Ative a integração de recebimento desta empresa (Configuração fiscal) para buscar as notas automaticamente. "
                         "Enquanto isso, importe os XML.")
    r = ad.distribuir(None)
    # NFS-e de serviços tomados pelo Ambiente Nacional (ADN), com o mesmo certificado — 19/11/2026. Falha aqui não
    # atrapalha a busca de NF-e: vira aviso.
    try:
        from . import adn
        from .fiscal_cadastros import integracoes
        integ = next((i for i in integracoes(con) if i["empresa"] == emp and i["servico"] == "recebimento"), {}) or {}
        a = adn.distribuir(con, emp, integ.get("ambiente") or "producao")
        r = {**(r or {}), "nfse_novas": a["novas"],
             "mensagem": ((r or {}).get("mensagem") or "") + (" " if (r or {}).get("mensagem") else "") + a["mensagem"]}
    except Exception as e:                 # noqa: BLE001 — o ADN é complemento; a NF-e já foi buscada
        r = {**(r or {}), "aviso_nfse": f"NFS-e do Ambiente Nacional não buscadas agora: {e}"}
    return r

def marcar_credito(con, rid, vedado, motivo=None):
    """Marca a compra como SEM direito a crédito de CBS/IBS (uso ou consumo pessoal, LC 214/2025 art. 57: bens para sócios
    ou empregados, recreação, bebida etc.) ou desfaz a marca. O que é usado na atividade dá crédito (art. 57 §3º)."""
    r = con.execute("SELECT dados FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ValueError("Nota recebida não encontrada.")
    d = _jl(r["dados"], {})
    if vedado:
        if len(str(motivo or "").strip()) < 5:
            raise ValueError("Diga por que esta compra não dá crédito (ex.: presente para funcionário, uso pessoal do sócio).")
        d["credito_vedado"] = str(motivo).strip()
    else:
        d.pop("credito_vedado", None)
    with db.WRITE_LOCK:
        con.execute("UPDATE fiscal_recebidas SET dados=? WHERE id=?", (_js(d), rid))
        con.commit()
    evento(con, None, rid, "credito", f"Crédito de CBS/IBS: {'SEM direito – ' + d['credito_vedado'] if vedado else 'com direito'}.")
    return {"ok": True}


# ------------------------------------------------------------------ créditos de CBS e IBS das compras (19/11/2026)
SEM_CREDITO = ("desconhecida", "nao_realizada")          # manifestação dizendo que a compra não aconteceu


def da_direito_a_credito(cfg) -> bool:
    """Regime regular (Lucro Real/Presumido) toma crédito de CBS/IBS. Simples Nacional só se optar por recolher IBS/CBS
    "por fora" (LC 214/2025; opção na Configuração fiscal da empresa)."""
    return str(cfg.get("crt") or "") != "1" or bool(cfg.get("ibs_cbs_por_fora"))


def creditos_ibs_cbs(con) -> list:
    """Crédito de CBS e IBS de cada nota de compra (notas recebidas), no mês da emissão: o destacado + o crédito presumido.
    Ficam fora: nota cancelada, manifestada como desconhecida/operação não realizada, e empresa sem direito a crédito.
    Notas importadas antes desta versão são lidas do XML guardado uma vez e o resultado fica gravado."""
    from . import nfe
    out, cfgs, completar = [], {}, []
    for r in con.execute("SELECT id, empresa, numero, emissao, emitente, situacao, manifestacao, xml_path, dados FROM fiscal_recebidas"):
        if r["situacao"] == "cancelada" or r["manifestacao"] in SEM_CREDITO or not r["empresa"] or not r["emissao"]:
            continue
        d = _jl(r["dados"], {})
        if d.get("rev_credito") != 2 and r["xml_path"] and Path(r["xml_path"]).exists():
            try:
                n = nfe.ler_xml(Path(r["xml_path"]).read_text(encoding="utf-8"))
                for k in CAMPOS_CREDITO:
                    d[k] = n.get(k)
                completar.append((_js(d), r["id"]))
            except (OSError, ValueError):
                continue
        if not d.get("tem_ibs_cbs"):
            continue
        cfg = cfgs.setdefault(r["empresa"], empresa_cfg(con, r["empresa"]))
        vedado = d.get("credito_vedado")           # uso/consumo pessoal (LC 214 art. 57), marcado na nota recebida
        out.append({"id": r["id"], "empresa": r["empresa"], "data": r["emissao"][:10], "numero": r["numero"], "fornecedor": r["emitente"],
                    "cbs": round(num(d.get("cbs")) + num(d.get("cbs_cred_presumido")), 2),
                    "ibs": round(num(d.get("ibs")) + num(d.get("ibs_cred_presumido")), 2),
                    "credito": da_direito_a_credito(cfg) and not vedado, "vedado": vedado or None,
                    "fornecedor_simples": bool(d.get("fornecedor_simples")), "das": bool(d.get("ibs_cbs_das"))})
    if completar:
        with db.WRITE_LOCK:
            con.executemany("UPDATE fiscal_recebidas SET dados=? WHERE id=?", completar)
            con.commit()
    return out
