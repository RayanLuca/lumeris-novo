"""Produtos da NF-e e regras fiscais (modelo Conta Azul) — 17/11/2026.

Cada produto vendável do estoque (Elétrica, Módulos, Estrutura) tem dados GERAIS, iguais para as duas empresas
(NCM, CEST, origem, unidade, GTIN e valor de venda sugerido) e, por empresa, a REGRA FISCAL: CST/CSOSN e alíquota do
ICMS, CST e alíquota de PIS e de COFINS e, opcional, um CFOP próprio no lugar do 5102/6102 da venda (ex.: 5405/6404
quando a mercadoria veio com substituição tributária).

De onde vem cada campo da regra (vale o primeiro que tiver valor):
  1. exceção gravada no próprio produto  (fiscal_produtos.dados["empresas"][EMP]);
  2. regra por NCM da empresa             (fiscal_regras) — vale a de prefixo mais longo (8538 cobre 85381000);
  3. padrão da empresa                    — só PIS/COFINS. O CST do ICMS nunca vem do padrão: precisa de regra.
A NF-e só passa na conferência quando a regra do produto está completa (pendencias()).

Sugestões: as notas de compra recebidas da SEFAZ (fiscal_recebidas) trazem NCM, CEST, GTIN, origem e o CST que o
fornecedor usou. O item do estoque é ligado à linha da nota pela entrada no estoque (mesma NF e mesmo preço) ou, sem
isso, por nome parecido (confiança menor, a tela mostra a descrição do fornecedor para conferir)."""
from __future__ import annotations

import base64
import io
import re
import unicodedata
from pathlib import Path

from . import db
from .util import norm_empresa, num
from .fiscal_regras import CATEGORIAS_VENDA, EMPRESAS, _agora, _cat, _jl, _js, so_digitos

GERAIS = ("ncm", "cest", "un", "origem", "gtin", "valor_venda")
REGRA = ("cst", "aliq_icms", "pis_cst", "pis_aliq", "cofins_cst", "cofins_aliq", "cfop_dentro", "cfop_fora", "cbenef",
         "ibs_cst", "cclasstrib", "cativ_sn")      # reforma (19/11/2026): opcionais; vazio = 000 / 000001 / padrão da empresa
CST_COM_BENEFICIO = ("20", "40")          # SEFAZ-SP rejeita (930) CST com benefício sem o código cBenef (ex.: SP010300, módulos FV)
NUMERICOS = ("aliq_icms", "pis_aliq", "cofins_aliq", "valor_venda")
CST_ST = ("10", "30", "60", "70", "201", "202", "203", "500")          # mercadoria com substituição tributária
CST_COM_ALIQ = ("00", "20")                                            # ICMS próprio destacado: precisa da alíquota
ROTULOS = {"ncm": "NCM", "cest": "CEST", "un": "unidade", "origem": "origem", "gtin": "GTIN", "valor_venda": "valor de venda",
           "cst": "CST/CSOSN do ICMS", "aliq_icms": "alíquota do ICMS", "pis_cst": "CST do PIS", "pis_aliq": "alíquota do PIS",
           "cofins_cst": "CST da COFINS", "cofins_aliq": "alíquota da COFINS", "cfop_dentro": "CFOP dentro de SP", "cfop_fora": "CFOP fora de SP",
           "cbenef": "código de benefício fiscal (cBenef)", "ibs_cst": "CST do IBS/CBS", "cclasstrib": "cClassTrib do IBS/CBS",
           "cativ_sn": "atividade do Simples (cAtivSN)"}


def _vazio(v):
    return v is None or str(v).strip() == ""


def simples(cfg) -> bool:
    return str(cfg.get("crt") or "") == "1"


def padrao_pis_cofins(cfg) -> dict:
    """PIS/COFINS padrão da empresa (os mesmos valores que a emissão sempre usou)."""
    s = simples(cfg)
    return {"pis_cst": cfg.get("nfe_pis_cst") or ("49" if s else "01"),
            "pis_aliq": num(cfg.get("nfe_pis_aliq")) if not _vazio(cfg.get("nfe_pis_aliq")) else (0.0 if s else 1.65),
            "cofins_cst": cfg.get("nfe_cofins_cst") or ("49" if s else "01"),
            "cofins_aliq": num(cfg.get("nfe_cofins_aliq")) if not _vazio(cfg.get("nfe_cofins_aliq")) else (0.0 if s else 7.6)}


# ------------------------------------------------------------------ ICMS interestadual (Res. Senado 22/1989 e 13/2012)
SUL_SUDESTE_SEM_ES = {"SP", "RJ", "MG", "PR", "SC", "RS"}


def aliq_icms_operacao(aliq_interna, uf_emit, uf_dest, origem) -> float:
    """Alíquota do ICMS próprio da operação: dentro do estado vale a interna (da regra); para outro estado, 4% para
    importados (origem 1, 2, 3 ou 8), senão 7% saindo do Sul/Sudeste (sem ES) para N, NE, CO e ES, e 12% nos demais casos."""
    uf_emit, uf_dest = (uf_emit or "SP").upper(), (uf_dest or uf_emit or "SP").upper()
    if uf_emit == uf_dest:
        return num(aliq_interna)
    if str(origem or "0") in ("1", "2", "3", "8"):
        return 4.0
    if uf_emit in SUL_SUDESTE_SEM_ES and uf_dest not in SUL_SUDESTE_SEM_ES:
        return 7.0
    return 12.0


# ------------------------------------------------------------------ limpeza e conferência dos valores digitados
def _limpar(campo, v, simples_emp=None):
    """Valor normalizado do campo, ou ValueError com a explicação. Vazio devolve None."""
    if _vazio(v):
        return None
    nome = ROTULOS[campo]
    if campo in NUMERICOS:
        x = num(v)
        if x < 0 or (campo != "valor_venda" and x > 100):
            raise ValueError(f"{nome.capitalize()}: valor inválido ({v}).")
        return x
    if campo == "un":
        return str(v).strip().upper()[:6]
    if campo == "cbenef":
        c = re.sub(r"\s", "", str(v)).upper()
        if not re.fullmatch(r"[A-Z]{2}[A-Z0-9]{6}", c):
            raise ValueError("Código de benefício fiscal (cBenef): 8 caracteres, ex.: SP010300.")
        return c
    d = so_digitos(v)
    if campo == "ncm" and len(d) != 8:
        raise ValueError("NCM deve ter 8 dígitos.")
    if campo == "cest" and (len(d) != 7 or not d.strip("0")):
        raise ValueError("CEST deve ter 7 dígitos (e não pode ser 0000000).")
    if campo == "origem" and (len(d) != 1 or d == "9"):
        raise ValueError("Origem da mercadoria: use um dígito de 0 a 8 (0 = nacional).")
    if campo == "gtin" and len(d) not in (8, 12, 13, 14):
        raise ValueError("GTIN (código de barras) deve ter 8, 12, 13 ou 14 dígitos.")
    if campo == "cst":
        if simples_emp is True and len(d) != 3:
            raise ValueError("Empresa do Simples usa CSOSN (3 dígitos, ex.: 102 ou 500).")
        if simples_emp is False and len(d) != 2:
            raise ValueError("Empresa do regime normal usa CST do ICMS (2 dígitos, ex.: 00 ou 60).")
    if campo == "ibs_cst" and len(d) != 3:
        raise ValueError("CST do IBS/CBS: 3 dígitos (ex.: 000 tributação integral, 200 com redução).")
    if campo == "cclasstrib" and len(d) != 6:
        raise ValueError("cClassTrib: 6 dígitos (ex.: 000001), da tabela da NT 2025.002.")
    if campo in ("ibs_cst", "cclasstrib"):          # só código que existe na tabela oficial da Receita (23/11/2026)
        from .fiscal_tabelas import checar_campo
        checar_campo(campo, d)
    if campo == "cativ_sn" and d not in ("01", "02", "03", "04", "90"):
        raise ValueError("Atividade do Simples (cAtivSN): 01, 02, 03, 04 ou 90.")
    if campo in ("pis_cst", "cofins_cst") and len(d) != 2:
        raise ValueError(f"{nome}: 2 dígitos (ex.: 01, 04, 06, 49).")
    if campo in ("cfop_dentro", "cfop_fora"):
        if len(d) != 4:
            raise ValueError(f"{nome}: 4 dígitos.")
        if campo == "cfop_dentro" and d[0] != "5":
            raise ValueError(f"CFOP dentro de SP começa com 5 (ex.: 5102, 5405); {d} não serve.")
        if campo == "cfop_fora" and d[0] != "6":
            raise ValueError(f"CFOP fora de SP começa com 6 (ex.: 6102, 6404); {d} não serve.")
    return d


def _limpar_regra(d, simples_emp) -> dict:
    return {k: _limpar(k, d.get(k), simples_emp) for k in REGRA if k in d}


# ------------------------------------------------------------------ regras por NCM
def regras(con, emp=None) -> list:
    sql, args = "SELECT * FROM fiscal_regras", ()
    if emp:
        sql, args = sql + " WHERE empresa=?", (norm_empresa(emp, "ILUMINAR"),)
    return [{"id": r["id"], "empresa": r["empresa"], "ncm": r["ncm"], "nome": r["nome"] or "", "dados": _jl(r["dados"], {}),
             "atualizado_em": r["atualizado_em"]} for r in con.execute(sql + " ORDER BY empresa, ncm", args)]


def salvar_regra(con, d, rid=None):
    from .fiscal_cadastros import empresa_cfg
    emp = norm_empresa(d.get("empresa"), "ILUMINAR")
    ncm = so_digitos(d.get("ncm"))
    if not 2 <= len(ncm) <= 8:
        raise ValueError("NCM da regra: de 2 a 8 dígitos (o começo do NCM vale para todos os produtos que começam assim).")
    dados = {k: v for k, v in _limpar_regra(d.get("dados") or d, simples(empresa_cfg(con, emp))).items() if v is not None}
    if not dados:
        raise ValueError("Preencha pelo menos um campo da regra (ex.: CST do ICMS).")
    nome = (d.get("nome") or "").strip()[:80] or f"NCM {ncm}"
    with db.WRITE_LOCK:
        outra = con.execute("SELECT id FROM fiscal_regras WHERE empresa=? AND ncm=?", (emp, ncm)).fetchone()
        if outra and outra["id"] != rid:
            raise ValueError(f"Já existe regra da {emp.title()} para o NCM {ncm}: edite a existente.")
        if rid:
            if con.execute("UPDATE fiscal_regras SET empresa=?, ncm=?, nome=?, dados=?, atualizado_em=? WHERE id=?",
                           (emp, ncm, nome, _js(dados), _agora(), rid)).rowcount != 1:
                raise ValueError("Regra não encontrada.")
        else:
            rid = con.execute("INSERT INTO fiscal_regras (empresa, ncm, nome, dados, atualizado_em) VALUES (?,?,?,?,?)",
                              (emp, ncm, nome, _js(dados), _agora())).lastrowid
        con.commit()
    return rid


def excluir_regra(con, rid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM fiscal_regras WHERE id=?", (rid,))
        con.commit()


# ------------------------------------------------------------------ produto: dados e regra resolvida
def _dados_produto(con, item_id) -> dict:
    r = con.execute("SELECT dados FROM fiscal_produtos WHERE item_id=?", (int(item_id),)).fetchone()
    return _normalizar(_jl(r["dados"], {}) if r else {})


def _normalizar(d) -> dict:
    """Formato antigo: cst/aliq_icms no topo eram da Iluminar."""
    d = dict(d or {})
    emp = {k: dict(v or {}) for k, v in (d.get("empresas") or {}).items()}
    if d.get("cst") and not (emp.get("ILUMINAR") or {}).get("cst"):
        emp.setdefault("ILUMINAR", {}).update({"cst": d.get("cst"), "aliq_icms": d.get("aliq_icms")})
    d["empresas"] = emp
    return d


def _regras_ncm(ncm, lista) -> list:
    """Regras que casam com o NCM, da mais específica (prefixo mais longo) para a mais geral."""
    ncm = so_digitos(ncm)
    return sorted((r for r in lista if ncm and ncm.startswith(r["ncm"])), key=lambda r: -len(r["ncm"]))


def resolver(dados, emp, cfg, lista_regras) -> dict:
    """Regra fiscal efetiva de um produto numa empresa: valores, de onde veio cada um e o que falta.
    Campo a campo: exceção do produto > regra do NCM mais específica que tiver o campo > padrão da empresa."""
    dados = _normalizar(dados)
    exc = {k: v for k, v in (dados["empresas"].get(emp) or {}).items() if not _vazio(v)}
    rns = _regras_ncm(dados.get("ncm"), [r for r in lista_regras if r["empresa"] == emp])
    pad = padrao_pis_cofins(cfg)
    val, fonte = {}, {}
    for k in GERAIS:
        val[k] = dados.get(k)
    val["un"] = val["un"] or "UN"
    val["origem"] = "0" if _vazio(val["origem"]) else val["origem"]
    for k in REGRA:
        rn = next((r for r in rns if not _vazio(r["dados"].get(k))), None)
        if k in exc:
            val[k], fonte[k] = exc[k], "produto"
        elif rn:
            val[k], fonte[k] = rn["dados"][k], f"NCM {rn['ncm']}"
        elif k in pad:
            val[k], fonte[k] = pad[k], "empresa"
        else:
            val[k] = None
    return {"valores": val, "fonte": fonte, "regra_ncm": rns[0]["id"] if rns else None,
            "pendencias": pendencias(val, simples(cfg))}


def pendencias(v, simples_emp) -> list:
    falta = []
    if len(so_digitos(v.get("ncm"))) != 8:
        falta.append("NCM")
    cst = so_digitos(v.get("cst"))
    if not cst:
        falta.append("CSOSN do ICMS" if simples_emp else "CST do ICMS")
    elif len(cst) != (3 if simples_emp else 2):
        falta.append("CSOSN de 3 dígitos" if simples_emp else "CST de 2 dígitos")
    if cst in CST_COM_ALIQ and num(v.get("aliq_icms")) <= 0:
        falta.append("alíquota do ICMS")
    if cst in CST_ST and len(so_digitos(v.get("cest"))) != 7:
        falta.append("CEST (obrigatório com substituição tributária)")
    if not simples_emp and cst in CST_COM_BENEFICIO and not str(v.get("cbenef") or "").strip():
        falta.append("código de benefício fiscal (cBenef, ex.: SP010300 p/ módulo FV)")
    return falta


def regra_do_item(con, item_id, emp, cfg=None) -> dict | None:
    """Regra resolvida do produto do estoque (None se o item não existe)."""
    from .fiscal_cadastros import empresa_cfg
    if not str(item_id or "").isdigit() or not con.execute("SELECT 1 FROM estoque_itens WHERE id=?", (int(item_id),)).fetchone():
        return None
    emp = norm_empresa(emp, "ILUMINAR")
    return resolver(_dados_produto(con, item_id), emp, cfg or empresa_cfg(con, emp), regras(con, emp))


def produtos(con, com_sugestoes=True) -> dict:
    """Tela Produtos: produtos vendáveis com dados gerais, exceções, regra resolvida por empresa e sugestão das compras."""
    from . import estoque
    from .fiscal_cadastros import empresa_cfg
    cfgs = {e: empresa_cfg(con, e) for e in EMPRESAS}
    lr = regras(con)
    fz = {r["item_id"]: _normalizar(_jl(r["dados"], {})) for r in con.execute("SELECT * FROM fiscal_produtos")}
    sug = sugestoes(con) if com_sugestoes else {}
    out = []
    for i in estoque.itens(con):
        if not i["ativo"] or _cat(i["categoria"]) not in CATEGORIAS_VENDA:
            continue
        d = fz.get(i["id"], {"empresas": {}})
        out.append({"id": i["id"], "codigo": i["codigo"], "nome": i["nome"], "categoria": i["categoria"], "saldo": i["saldo"],
                    "custo_medio": i["custo_medio"], "dados": d, "regra": {e: resolver(d, e, cfgs[e], lr) for e in EMPRESAS},
                    "sugestao": sug.get(i["id"])})
    return {"produtos": out, "regras": lr,
            "empresas": {e: {"simples": simples(cfgs[e]), "padrao": padrao_pis_cofins(cfgs[e]), "regime": cfgs[e].get("regime")} for e in EMPRESAS}}


def salvar_produto(con, item_ids, d, parcial=False):
    """Grava dados gerais e exceções por empresa. parcial=True (edição de vários / planilha): campo vazio não mexe;
    parcial=False (um produto, tela completa): campo vazio apaga a exceção / o dado."""
    from .fiscal_cadastros import empresa_cfg
    ids = [int(x) for x in (item_ids if isinstance(item_ids, (list, tuple)) else [item_ids])]
    if not ids:
        raise ValueError("Escolha pelo menos um produto.")
    achados = {r["id"] for r in con.execute(f"SELECT id FROM estoque_itens WHERE id IN ({','.join('?' * len(ids))})", ids)}
    if len(achados) != len(set(ids)):
        raise ValueError("Produto não encontrado no estoque.")
    gerais = {k: _limpar(k, d.get(k)) for k in GERAIS if k in d}
    exc = {}
    for emp, v in (d.get("empresas") or {}).items():
        e = norm_empresa(emp, None)
        if e in EMPRESAS:
            exc[e] = _limpar_regra(v or {}, simples(empresa_cfg(con, e)))
    with db.WRITE_LOCK:
        for iid in ids:
            atual = _dados_produto(con, iid)
            for k, v in gerais.items():
                if v is not None or not parcial:
                    atual[k] = v
            for e, campos in exc.items():
                alvo = atual["empresas"].setdefault(e, {})
                for k, v in campos.items():
                    if v is not None:
                        alvo[k] = v
                    elif not parcial:
                        alvo.pop(k, None)
            if not parcial and atual.get("cst"):           # formato antigo migra para dentro de "empresas"
                atual.pop("cst", None), atual.pop("aliq_icms", None)
            atual = {k: v for k, v in atual.items() if v is not None}
            con.execute("INSERT INTO fiscal_produtos (item_id, dados, atualizado_em) VALUES (?,?,?) ON CONFLICT(item_id) DO UPDATE "
                        "SET dados=excluded.dados, atualizado_em=excluded.atualizado_em", (iid, _js(atual), _agora()))
        con.commit()
    return len(ids)


# ------------------------------------------------------------------ sugestões a partir das notas de compra
_CACHE = {"chave": None, "valor": {}}
_PALAVRAS_FRACAS = {"DE", "DA", "DO", "COM", "PARA", "PC", "UN", "CX", "EM", "E", "C", "S", "P"}


def _tokens(s):
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().upper()
    return {t for t in re.findall(r"[A-Z0-9]+(?:[.,/][0-9]+)?", s) if len(t) > 1 and t not in _PALAVRAS_FRACAS}


def _tag(det, nome):
    m = re.search(rf"<{nome}>([^<]*)</{nome}>", det)
    return m.group(1).strip() if m else ""


def _linhas_xml(caminho) -> dict:
    """nItem -> dados fiscais da linha (CEST, GTIN, origem, CST/CSOSN do fornecedor). Sem arquivo: {}."""
    try:
        x = Path(caminho).read_text(encoding="utf-8", errors="ignore")
    except (OSError, TypeError, ValueError):
        return {}
    out = {}
    for m in re.finditer(r'<det nItem="(\d+)">(.*?)</det>', x, re.S):
        det = m.group(2)
        cst = re.search(r"<ICMS\w*>.*?<orig>(\d)</orig>.*?<(?:CST|CSOSN)>(\d+)</", det, re.S)
        gtin = _tag(det, "cEAN")
        cest = _tag(det, "CEST")
        out[int(m.group(1))] = {"cest": cest if cest.strip("0") else "", "gtin": gtin if gtin.isdigit() else "", "ncm": _tag(det, "NCM"),
                                "cfop": _tag(det, "CFOP"), "origem": cst.group(1) if cst else "", "cst": cst.group(2) if cst else "",
                                "st_un": _st_por_unidade(det)}
    return out


def _st_por_unidade(det) -> dict | None:
    """ICMS-ST da linha da nota de compra, por unidade comprada (para o grupo de ST retido na venda — rejeição 938).
    Fornecedor substituto (CST 10/30/70, CSOSN 201/202/203): base e valor da ST que ele reteve; fornecedor que já
    recebeu com ST (CST 60, CSOSN 500): repassa os valores retidos informados por ele."""
    icms = re.search(r"<ICMS>(.*?)</ICMS>", det, re.S)
    q = num(_tag(det, "qCom"))
    if not icms or q <= 0:
        return None
    g = icms.group(1)
    t = lambda nome: num(_tag(g, nome))        # noqa: E731
    if _tag(g, "vICMSSTRet") or _tag(g, "vBCSTRet"):
        v = {"v_bc_st_ret": t("vBCSTRet"), "p_st": t("pST"), "v_icms_substituto": t("vICMSSubstituto"), "v_icms_st_ret": t("vICMSSTRet")}
    elif _tag(g, "vICMSST"):
        v = {"v_bc_st_ret": t("vBCST"), "p_st": t("pICMSST") + t("pFCPST"), "v_icms_substituto": t("vICMS"), "v_icms_st_ret": t("vICMSST")}
    else:
        return None
    if v["v_icms_st_ret"] <= 0 and v["v_bc_st_ret"] <= 0:
        return None
    return {**{k: (x if k == "p_st" else x / q) for k, x in v.items()}}


def com_st_retido(con, item) -> tuple[dict, dict | None]:
    """Item da venda com o grupo de ST retido preenchido pela compra (quantidade vendida x valor por unidade).
    Valores já informados no item ficam. Devolve (item, origem) — origem None = sem nota de compra com ST (vai zero)."""
    if str(item.get("v_icms_st_ret") or "").strip():
        return item, {"nf": "informado na nota"}
    r = st_retido_compra(con, item.get("item_id"))
    if not r:
        return item, None
    q = num(item.get("qtd"))
    return ({**item, "v_bc_st_ret": round(r["v_bc_st_ret"] * q, 2), "p_st": r["p_st"],
             "v_icms_substituto": round(r["v_icms_substituto"] * q, 2), "v_icms_st_ret": round(r["v_icms_st_ret"] * q, 2)}, r)


def st_retido_compra(con, item_id) -> dict | None:
    """ST retido por unidade, da nota de compra ligada com segurança ao produto (mesma NF e preço da entrada no estoque).
    {v_bc_st_ret, p_st, v_icms_substituto, v_icms_st_ret, nf, fornecedor} ou None."""
    s = sugestoes(con).get(int(item_id)) if str(item_id or "").isdigit() else None
    if not s or s.get("confianca") != "nota" or not s.get("st_un"):
        return None
    return {**s["st_un"], "nf": s.get("nf"), "fornecedor": s.get("fornecedor")}


def sugestoes(con) -> dict:
    """item_id -> sugestão vinda da nota de compra mais recente ligada ao item."""
    chave = tuple(con.execute("SELECT (SELECT COUNT(*) FROM fiscal_recebidas), (SELECT MAX(id) FROM fiscal_recebidas), "
                              "(SELECT COUNT(*) FROM estoque_entradas), (SELECT MAX(id) FROM estoque_entradas), "
                              "(SELECT COUNT(*) FROM estoque_itens)").fetchone())
    if _CACHE["chave"] == chave:
        return _CACHE["valor"]
    linhas, por_nf = [], {}
    for r in con.execute("SELECT id, numero, emitente, emissao, xml_path, dados FROM fiscal_recebidas ORDER BY emissao"):
        d = _jl(r["dados"], {})
        if not d.get("itens"):
            continue
        xml = _linhas_xml(r["xml_path"]) if r["xml_path"] else {}
        for it in d["itens"]:
            extra = xml.get(int(it.get("n") or 0), {})
            ln = {"descricao": it.get("descricao") or "", "ncm": so_digitos(it.get("ncm")) or extra.get("ncm", ""),
                  "cest": extra.get("cest", ""), "gtin": extra.get("gtin", ""), "origem": extra.get("origem", ""),
                  "cst_compra": extra.get("cst", ""), "cfop_compra": so_digitos(it.get("cfop")) or extra.get("cfop", ""),
                  "st_un": extra.get("st_un"),
                  "fornecedor": r["emitente"] or "", "nf": r["numero"] or "", "emissao": r["emissao"] or "",
                  "v_unit": num(it.get("v_unit")), "custo_unit": num(it.get("custo_unit")), "_tok": _tokens(it.get("descricao"))}
            linhas.append(ln)
            por_nf.setdefault(str(int(so_digitos(r["numero"]) or 0)), []).append(ln)
    out = {}
    # 1) pela entrada no estoque: mesma NF e mesmo preço unitário
    for e in con.execute("SELECT item_id, nf, preco_unit FROM estoque_entradas WHERE nf IS NOT NULL AND nf<>'' ORDER BY data, id"):
        nf = so_digitos(e["nf"])
        for ln in por_nf.get(str(int(nf)) if nf else "-", []):
            if min(abs(ln["custo_unit"] - num(e["preco_unit"])), abs(ln["v_unit"] - num(e["preco_unit"]))) < 0.02 and ln["ncm"]:
                out[e["item_id"]] = {**ln, "confianca": "nota"}
                break
    # 2) por nome parecido (só itens vendáveis ainda sem ligação)
    for i in con.execute("SELECT id, nome, categoria FROM estoque_itens WHERE ativo=1"):
        if i["id"] in out or _cat(i["categoria"]) not in CATEGORIAS_VENDA:
            continue
        t = _tokens(i["nome"])
        if len(t) < 2:
            continue
        nota, melhor = 0.0, None
        for ln in linhas:
            comum = len(t & ln["_tok"])
            if comum >= 2 and ln["ncm"]:
                s = comum / len(t | ln["_tok"])
                if s > nota:
                    nota, melhor = s, ln
        if melhor and nota >= 0.45:
            out[i["id"]] = {**melhor, "confianca": "parecido"}
    for v in out.values():
        v.pop("_tok", None)
        v.pop("v_unit", None)
        v.pop("custo_unit", None)
        v["st"] = v["cst_compra"] in CST_ST or v["cfop_compra"][1:] in ("401", "403", "405")
    _CACHE.update(chave=chave, valor=out)
    return out


def aplicar_sugestoes(con) -> int:
    """Um clique na tela: grava NCM, CEST, GTIN e origem vindos da nota de compra nos produtos ainda SEM NCM e ligados com
    segurança (mesma NF e mesmo preço da entrada no estoque). Nome parecido não entra; CST/alíquotas nunca entram."""
    fz = {r["item_id"]: _jl(r["dados"], {}) for r in con.execute("SELECT * FROM fiscal_produtos")}
    vendaveis = {i["id"] for i in con.execute("SELECT id, categoria FROM estoque_itens WHERE ativo=1") if _cat(i["categoria"]) in CATEGORIAS_VENDA}
    n = 0
    for iid, s in sugestoes(con).items():
        if iid in vendaveis and s.get("confianca") == "nota" and not (fz.get(iid) or {}).get("ncm"):
            d = {k: s[k] for k in ("ncm", "cest", "gtin", "origem") if s.get(k)}
            try:
                salvar_produto(con, [iid], d, parcial=True)
                n += 1
            except ValueError:
                pass
    return n


def sugestao_regra(s, simples_emp) -> dict:
    """Campos que a sugestão preenche no formulário (o usuário confere antes de salvar)."""
    if not s:
        return {}
    g = {k: s.get(k) for k in ("ncm", "cest", "gtin", "origem") if s.get(k)}
    if s.get("st"):
        g["empresa"] = {"cst": "500" if simples_emp else "60", "cfop_dentro": "5405", "cfop_fora": "6404"}
    return g


# ------------------------------------------------------------------ planilha para o contador (ida e volta)
COLS_PROD = [("id", "ID (não mexer)"), ("codigo", "Código"), ("nome", "Produto"), ("categoria", "Categoria"),
             ("ncm", "NCM"), ("cest", "CEST"), ("origem", "Origem (0-8)"), ("un", "Unidade"), ("gtin", "GTIN"), ("valor_venda", "Valor de venda")]
COLS_REGRA = [("cst", "CST/CSOSN"), ("aliq_icms", "ICMS %"), ("pis_cst", "PIS CST"), ("pis_aliq", "PIS %"),
              ("cofins_cst", "COFINS CST"), ("cofins_aliq", "COFINS %"), ("cfop_dentro", "CFOP SP"), ("cfop_fora", "CFOP fora"), ("cbenef", "cBenef")]


def planilha(con) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    p = produtos(con)
    amarelo, cinza = PatternFill("solid", fgColor="FFF2B3"), PatternFill("solid", fgColor="E8E9E2")
    negrito = Font(bold=True)
    wb = Workbook()
    ws = wb.active
    ws.title = "Instruções"
    for linha in ["Regras fiscais dos produtos — Lumeris Financeiro",
                  "",
                  "1. Aba 'Regras por NCM': uma linha por NCM e empresa. A regra vale para todos os produtos cujo NCM começa com o NCM da linha",
                  "   (ex.: 8538 vale para 85381000 e 85389090). É o jeito mais rápido: preencha aqui o que vale para o NCM inteiro.",
                  "2. Aba 'Produtos': NCM, CEST, origem etc. de cada produto e, só quando o produto for diferente da regra do NCM, as colunas da empresa.",
                  "3. Células AMARELAS foram sugeridas pelas notas de compra (NCM/CEST/GTIN do fornecedor). Confira antes de devolver.",
                  "4. Célula vazia não altera nada no sistema. Não mude a coluna ID nem a ordem das colunas.",
                  "5. PIS/COFINS vazios usam o padrão da empresa: Iluminar (Lucro Real) CST 01 1,65% / 7,6%; Lumeris (Simples) CST 49 0%.",
                  "6. CFOP SP / fora: só preencha se o produto NÃO usar o CFOP normal da venda (5102/6102) — ex.: 5405/6404 com substituição tributária.",
                  "7. Iluminar = regime normal (CST de 2 dígitos). Lumeris = Simples Nacional (CSOSN de 3 dígitos)."]:
        ws.append([linha])
    ws["A1"].font = Font(bold=True, size=13)
    ws.column_dimensions["A"].width = 140
    # aba regras por NCM: as existentes + NCMs dos produtos ainda sem regra
    wr = wb.create_sheet("Regras por NCM")
    wr.append(["Empresa", "NCM (início)", "Nome da regra"] + [r for _, r in COLS_REGRA])
    existentes = {(r["empresa"], r["ncm"]) for r in p["regras"]}
    for r in p["regras"]:
        wr.append([r["empresa"].title(), r["ncm"], r["nome"]] + [r["dados"].get(k) for k, _ in COLS_REGRA])
    ncms = {}
    for pr in p["produtos"]:
        n = pr["dados"].get("ncm") or (pr["sugestao"] or {}).get("ncm")
        if n:
            ncms.setdefault(n, []).append(pr["nome"])
    for n in sorted(ncms):
        for e in EMPRESAS:
            if not any(n.startswith(x) for (emp, x) in existentes if emp == e):
                wr.append([e.title(), n, f"{ncms[n][0][:40]}" + (f" e +{len(ncms[n]) - 1}" if len(ncms[n]) > 1 else "")])
    # aba produtos
    wp = wb.create_sheet("Produtos")
    cab = [r for _, r in COLS_PROD] + [f"{e.title()} {r}" for e in EMPRESAS for _, r in COLS_REGRA] + ["Sugestão (nota de compra)"]
    wp.append(cab)
    for pr in p["produtos"]:
        d, s = pr["dados"], pr["sugestao"] or {}
        linha, suger = [], set()
        for k, _ in COLS_PROD:
            v = pr.get(k) if k in ("id", "codigo", "nome", "categoria") else d.get(k)
            if _vazio(v) and k in ("ncm", "cest", "gtin", "origem") and s.get(k):
                v = s[k]
                suger.add(len(linha))
            linha.append(v)
        for e in EMPRESAS:
            exc = d["empresas"].get(e) or {}
            linha += [exc.get(k) for k, _ in COLS_REGRA]
        linha.append(f'{s.get("fornecedor", "")[:30]} NF {s.get("nf", "")}: {s.get("descricao", "")[:60]} · CST {s.get("cst_compra") or "?"} · CFOP {s.get("cfop_compra") or "?"}'
                     + (" · VEIO COM ST" if s.get("st") else "") + (" (nome parecido, confira)" if s.get("confianca") == "parecido" else "") if s else "")
        wp.append(linha)
        for c in suger:
            wp.cell(row=wp.max_row, column=c + 1).fill = amarelo
    for w in (wr, wp):
        for c in w[1]:
            c.font, c.fill, c.alignment = negrito, cinza, Alignment(wrap_text=True, vertical="top")
        w.freeze_panes = "A2" if w is wr else "D2"
        for col in w.columns:
            w.column_dimensions[col[0].column_letter].width = 12
    wp.column_dimensions["C"].width, wp.column_dimensions[wp.cell(row=1, column=len(cab)).column_letter].width = 46, 70
    wr.column_dimensions["C"].width = 40
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


_ZEROS = {"ncm": 8, "cst": 2, "pis_cst": 2, "cofins_cst": 2}


def _cel(campo, v):
    """Célula do Excel -> texto como foi digitado: 85381000.0 vira '85381000' e o Excel que comeu o zero à esquerda
    (CST 00 -> 0, NCM 01012100 -> 1012100) ganha o zero de volta."""
    if isinstance(v, float) and v.is_integer() and campo not in NUMERICOS:
        v = int(v)
    if isinstance(v, int) and campo in _ZEROS:
        return str(v).zfill(_ZEROS[campo])
    return v


def importar_planilha(con, conteudo_b64) -> dict:
    """Lê a planilha devolvida. Tudo ou nada: com qualquer erro, nada é gravado e a lista de erros volta para a tela."""
    from openpyxl import load_workbook
    from .fiscal_cadastros import empresa_cfg
    try:
        wb = load_workbook(io.BytesIO(base64.b64decode(conteudo_b64 or "")), data_only=True, read_only=True)
    except Exception:  # noqa: BLE001 — qualquer arquivo que não seja xlsx
        raise ValueError("Não consegui abrir o arquivo. Envie a planilha .xlsx baixada pelo botão Planilha.")
    if "Produtos" not in wb.sheetnames or "Regras por NCM" not in wb.sheetnames:
        raise ValueError("Esta não é a planilha de produtos do sistema (faltam as abas 'Produtos' e 'Regras por NCM').")
    erros, regras_novas, prods = [], [], []
    simp = {e: simples(empresa_cfg(con, e)) for e in EMPRESAS}
    nomes_emp = {e.title(): e for e in EMPRESAS} | {e: e for e in EMPRESAS}
    atuais = {(r["empresa"], r["ncm"]): r["id"] for r in regras(con)}
    for k, row in enumerate(wb["Regras por NCM"].iter_rows(min_row=2, values_only=True), 2):
        row = list(row) + [None] * 12
        emp, ncm, nome = nomes_emp.get(str(row[0] or "").strip()), so_digitos(_cel("ncm_regra", row[1])), row[2]
        vals = {c: _cel(c, row[3 + i]) for i, (c, _) in enumerate(COLS_REGRA)}
        if not any(not _vazio(v) for v in vals.values()):
            continue                                  # linha sem regra preenchida: ignora
        try:
            if not emp:
                raise ValueError(f"empresa '{row[0]}' desconhecida (use Iluminar ou Lumeris).")
            if not 2 <= len(ncm) <= 8:
                raise ValueError("NCM de 2 a 8 dígitos.")
            limpo = {c: v for c, v in _limpar_regra(vals, simp[emp]).items() if v is not None}
            regras_novas.append((atuais.get((emp, ncm)), {"empresa": emp, "ncm": ncm, "nome": nome, "dados": limpo}))
        except ValueError as e:
            erros.append(f"Regras por NCM, linha {k}: {e}")
    validos = {r["id"] for r in con.execute("SELECT id FROM estoque_itens")}
    for k, row in enumerate(wb["Produtos"].iter_rows(min_row=2, values_only=True), 2):
        row = list(row) + [None] * 40
        if _vazio(row[0]):
            continue
        try:
            iid = int(num(row[0]))
            if iid not in validos:
                raise ValueError(f"ID {row[0]} não existe no estoque.")
            g = {c: _cel(c, row[i]) for i, (c, _) in enumerate(COLS_PROD) if c in GERAIS}
            for c in g:
                _limpar(c, g[c])
            empresas, base = {}, len(COLS_PROD)
            for j, e in enumerate(EMPRESAS):
                v = {c: _cel(c, row[base + j * len(COLS_REGRA) + i]) for i, (c, _) in enumerate(COLS_REGRA)}
                _limpar_regra(v, simp[e])
                empresas[e] = v
            prods.append((iid, {**g, "empresas": empresas}))
        except ValueError as e:
            erros.append(f"Produtos, linha {k} ({row[2] or ''}): {e}")
    if erros:
        return {"ok": False, "erros": erros[:60], "total_erros": len(erros)}
    db.make_backup(con, "antes_planilha_produtos")
    for rid, d in regras_novas:
        salvar_regra(con, d, rid)
    for iid, d in prods:
        salvar_produto(con, [iid], d, parcial=True)
    return {"ok": True, "regras": len(regras_novas), "produtos": len(prods), "erros": []}
