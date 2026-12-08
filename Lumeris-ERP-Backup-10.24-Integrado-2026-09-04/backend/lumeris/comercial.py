"""Relatório Comercial (26/11/2026): vendas fechadas no mês e por quem.

Venda = projeto ou contrato pela data de INÍCIO (instalação: Início; manutenção: Data; Preventiva: início da vigência;
Seguro e Monitoramento: data do registro). A DRE Financeiro continua reconhecendo a receita na entrega técnica.
Projetos antigos sem vendedor aparecem como "Legado (sem vendedor)". Leads e propostas vêm da tabela "operacional"
(um número por mês), que passou a ser editada dentro deste relatório.
"""
from __future__ import annotations

from . import db
from .util import EMPRESAS, norm_empresa, num, parse_date

LEGADO = "Legado (sem vendedor)"


# ---------------------------------------------------------------- lista de vendedores (27/11/2026)
# Vem de dois lugares: (1) funcionários da área Comercial do cadastro de RH (só leitura), com o nome
# exatamente como está no cadastro e valendo entre a admissão e o desligamento; (2) quem vende sem estar no RH (sócio,
# chefe do comercial), digitado em Parâmetros › Vendedores fora do RH. O desligado some das opções de projetos novos,
# mas continua nos projetos e no relatório dele.
def _chave(nome) -> str:
    import unicodedata
    return " ".join(unicodedata.normalize("NFKD", str(nome or "")).encode("ascii", "ignore").decode().upper().split())


def eh_vendedor(area, funcao=None) -> bool:
    """Usuário, 27/11/2026: "vendedor é da área comercial da empresa". Só a área conta; o cargo não. O RH não é alterado."""
    return str(area or "").strip().upper() == "COMERCIAL"


def lista_vendedores(con, p: dict | None = None, hoje=None) -> list[dict]:
    """[{nome, origem: rh|parametros, admissao, desligamento, desligado}] sem repetir nome (o do RH vale)."""
    import datetime as _dt
    p = p or db.get_params(con)
    hoje = hoje or _dt.date.today()
    out, vistos = [], set()
    for r in con.execute("SELECT nome, funcao, area, admissao, desligamento, ativo FROM funcionarios ORDER BY nome COLLATE NOCASE"):
        if not str(r["nome"] or "").strip() or not eh_vendedor(r["area"], r["funcao"]):
            continue
        desl = parse_date(r["desligamento"])
        out.append({"nome": r["nome"].strip(), "origem": "rh", "admissao": r["admissao"] or None, "desligamento": r["desligamento"] or None,
                    "desligado": bool(desl and desl < hoje) or not r["ativo"]})
        vistos.add(_chave(r["nome"]))
    for n in str(p.get("vendedores") or "").replace(";", "\n").splitlines():
        if n.strip() and _chave(n) not in vistos:
            out.append({"nome": n.strip(), "origem": "parametros", "admissao": None, "desligamento": None, "desligado": False})
            vistos.add(_chave(n))
    return out


def _canonico(lista):
    """Nome digitado no projeto -> nome como está na lista (ignora maiúsculas e acentos)."""
    m = {_chave(v["nome"]): v["nome"] for v in lista}
    return lambda nome: m.get(_chave(nome), nome)
TIPOS = {"instalacao": "Instalação", "manutencao": "Manutenção", "preventiva": "Manutenção Preventiva",
         "seguro": "Seguro", "monitoramento": "Monitoramento"}


def vendas(con, ano: int | None, p: dict | None = None) -> list[dict]:
    """Vendas do ano (ano=None: de todos os anos, para achar o primeiro negócio de cada cliente no CAC)."""
    from .projetos import comissao_efetiva
    from .util import num_or_none
    p = p or db.get_params(con)
    padrao = norm_empresa(p.get("empresa_conta_azul"), "ILUMINAR")
    padrao_abas = norm_empresa(p.get("empresa_padrao_abas"), padrao)
    wp = num(p.get("wp_modulo"))
    out = []
    canon = _canonico(lista_vendedores(con, p))

    def add(tab, tipo, r, data, valor, codigo, status, emp_padrao):
        r = dict(r)
        d = parse_date(data)
        if not d or (ano is not None and d.year != ano) or num(valor) <= 0:
            return
        mods = num(r.get("modulos"))
        # comissão pela regra do vendedor na data da venda (2/12/2026: todos os tipos); comissao_digitada separa o
        # 0/valor digitado (só instalação) da taxa automática
        com = comissao_efetiva(r, p, "preventiva" if tipo == "preventiva" else tab, data_venda=d, base=num(valor))
        out.append({"tab": tab, "tipo": tipo, "tipo_nome": TIPOS[tipo], "id": r["id"], "codigo": codigo or "", "cliente": r.get("cliente") or "",
                    "cliente_id": r.get("cliente_id"), "data": d.isoformat(), "ano": d.year, "mes": d.month, "valor": round(num(valor), 2),
                    "empresa": norm_empresa(r.get("empresa"), emp_padrao), "vendedor": canon((r.get("vendedor") or "").strip()) or LEGADO,
                    "mod_pagto": (r.get("mod_pagto") or "").strip() or "(não informada)", "status": status or "",
                    "modulos": mods or None, "kwp": round(mods * wp / 1000, 2) if mods and wp else None,
                    "comissao": round(com, 2), "comissao_digitada": tab == "instalacao" and num_or_none(r.get("comissao")) is not None})

    for r in con.execute("SELECT * FROM instalacao"):
        add("instalacao", "instalacao", r, r["inicio"], r["venda_valor"], r["id_projeto"], r["status_projeto"], padrao)
    for r in con.execute("SELECT * FROM manutencao"):
        add("manutencao", "manutencao", r, r["data"], r["venda_valor"], r["id_projeto"], r["status_fin"], padrao)
    for r in con.execute("SELECT * FROM preventiva"):
        add("continua", "preventiva", r, r["vig_inicio"] or r["primeiro_vencimento"], r["venda_valor"], r["id_contrato"], r["status_fin"], padrao_abas)
    for r in con.execute("SELECT * FROM seguros"):
        n = str(r["numero"] or "").strip().upper()
        tipo = "monitoramento" if n.startswith("IMS") else "seguro"
        add("seguros", tipo, r, r["data"], r["valor"], r["numero"], r["status_fin"], padrao_abas)
    out.sort(key=lambda x: (x["data"], x["codigo"]))
    return out


def relatorio(con, ano: int, mes: int = 0, visao: str = "TOTAL") -> dict:
    p = db.get_params(con)
    todas = vendas(con, ano, p)
    if visao != "TOTAL":
        todas = [v for v in todas if v["empresa"] == visao]
    por_mes = [{"mes": m + 1, "qtd": 0, "valor": 0.0} for m in range(12)]
    for v in todas:
        x = por_mes[v["mes"] - 1]
        x["qtd"] += 1
        x["valor"] = round(x["valor"] + v["valor"], 2)
    ops = {int(r["mes"]): dict(r) for r in con.execute("SELECT * FROM operacional WHERE ano=?", (ano,)) if r["mes"]}
    for x in por_mes:
        o = ops.get(x["mes"], {})
        x["leads"], x["propostas"] = o.get("leads"), o.get("propostas")
    lista = lista_vendedores(con, p)
    return {"ano": ano, "mes": mes or None, "visao": visao, "vendas": todas, "por_mes": por_mes,
            "vendedores": [v["nome"] for v in lista], "vendedores_info": lista,
            "legado": LEGADO, "tipos": TIPOS, "empresas": list(EMPRESAS)}
