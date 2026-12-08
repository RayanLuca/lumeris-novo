"""Bloco Fiscal – reforma tributária do consumo (19/11/2026): apuração mensal de IBS/CBS por empresa (débitos das
notas emitidas − créditos das compras, saldo credor que passa para o mês seguinte, uso do saldo de PIS/COFINS),
simulador por projeto (Lumeris no DAS x Iluminar com notas separadas x Iluminar empreitada) e agenda de prazos.
Tudo é conferência gerencial: a apuração que vale é a assistida da Receita/CGIBS (confira com ela e com a contabilidade)."""
from __future__ import annotations

import datetime as dt
import json

from . import db
from .util import num
from .fiscal_regras import ANO_COBRANCA, EMITIDAS, EMPRESAS, aliquotas_ibs_cbs, operacao_da_nota
from .fiscal_cadastros import empresa_cfg

USO_PC = "apuracao_uso_pis_cofins"          # params: {EMPRESA: {"AAAA-MM": valor usado do saldo de PIS/COFINS}}


def _r(v):
    return round(v + 0.0, 2)


def _params_json(con, chave):
    r = con.execute("SELECT valor FROM params WHERE chave=?", (chave,)).fetchone()
    try:
        return json.loads(r["valor"]) if r and r["valor"] else {}
    except (TypeError, ValueError):
        return {}


def _debitos(con):
    """{(empresa, 'AAAA-MM'): {"cbs", "ibs", "notas"}} das notas emitidas (devolução de venda entra negativa)."""
    from . import fiscal
    out, cfgs = {}, {}
    for n in fiscal.notas(con):
        if n["status"] not in EMITIDAS or not n.get("data_emissao"):
            continue
        v = n.get("valores") or {}
        sinal = 1
        if n["tipo"] == "NFE":
            cfg = cfgs.setdefault(n["empresa"], empresa_cfg(con, n["empresa"]))
            op = operacao_da_nota(n, cfg)
            if op["chave"] == "devolucao_venda":
                sinal = -1
            elif op["tp"] != 1:
                continue
        x = out.setdefault((n["empresa"], n["data_emissao"][:7]), {"cbs": 0.0, "ibs": 0.0, "notas": 0})
        x["cbs"] += sinal * num(v.get("cbs"))
        x["ibs"] += sinal * num(v.get("ibs"))
        x["notas"] += 1
    return out


def _creditos(con):
    """{(empresa, 'AAAA-MM'): {"cbs", "ibs", "notas", "vedado_cbs", "vedado_ibs", "simples"}} das compras."""
    from . import fiscal
    out = {}
    for c in fiscal.creditos_ibs_cbs(con):
        x = out.setdefault((c["empresa"], c["data"][:7]), {"cbs": 0.0, "ibs": 0.0, "notas": 0, "vedado_cbs": 0.0, "vedado_ibs": 0.0,
                                                           "simples": 0})
        if c["credito"]:
            x["cbs"] += c["cbs"]
            x["ibs"] += c["ibs"]
            x["notas"] += 1
            x["simples"] += 1 if c.get("fornecedor_simples") else 0
        elif c.get("vedado"):                   # uso pessoal (art. 57); empresa sem direito (Simples no DAS) nem entra
            x["vedado_cbs"] += c["cbs"]
            x["vedado_ibs"] += c["ibs"]
    return out


def apuracao_ibs_cbs(con, mes=None) -> dict:
    """Apuração do mês (AAAA-MM) por empresa. CBS e IBS separados (sem compensação cruzada, art. 47 §1º). O saldo credor
    de um tributo passa para os meses seguintes (art. 53). Na CBS a pagar ainda se abate o saldo de PIS/COFINS usado no
    mês (art. 378), informado aqui. 2026 = ano de teste (só informativo). Simples no DAS: IBS/CBS vão no DAS."""
    mes = mes or dt.date.today().strftime("%Y-%m")
    ano = int(mes[:4])
    deb, cred, uso = _debitos(con), _creditos(con), _params_json(con, USO_PC)
    empresas = []
    for emp in EMPRESAS:
        cfg = empresa_cfg(con, emp)
        a = aliquotas_ibs_cbs(cfg, dt.date(ano, int(mes[5:7]), 1))
        # saldo credor acumulado dos meses anteriores (de jan/2027 até o mês anterior)
        saldo = {"cbs": 0.0, "ibs": 0.0}
        uso_emp = uso.get(emp) or {}
        if ano >= ANO_COBRANCA:
            m = dt.date(ANO_COBRANCA, 1, 1)
            alvo = dt.date(ano, int(mes[5:7]), 1)
            while m < alvo:
                k = m.strftime("%Y-%m")
                for t in ("cbs", "ibs"):
                    d, c = (deb.get((emp, k)) or {}).get(t, 0.0), (cred.get((emp, k)) or {}).get(t, 0.0)
                    saldo[t] = max(saldo[t] + c - d, 0.0)        # crédito que sobrou passa; débito maior consome o saldo
                m = (m.replace(day=28) + dt.timedelta(days=4)).replace(day=1)
        d, c = deb.get((emp, mes)) or {}, cred.get((emp, mes)) or {}
        linhas = {}
        for t in ("cbs", "ibs"):
            debito, credito = _r(d.get(t, 0.0)), _r(c.get(t, 0.0))
            liquido = debito - credito - saldo[t]
            linhas[t] = {"debito": debito, "credito": credito, "saldo_anterior": _r(saldo[t]),
                         "a_pagar": _r(max(liquido, 0)), "saldo_credor": _r(max(-liquido, 0))}
        # saldo de PIS/COFINS (Lucro Real): abate a CBS a pagar do mês
        saldo_pc = num(cfg.get("pis_cofins_saldo"))
        usado_antes = sum(num(v) for k, v in uso_emp.items() if k < mes)
        uso_mes = min(num(uso_emp.get(mes)), linhas["cbs"]["a_pagar"])
        linhas["cbs"]["uso_pis_cofins"] = _r(uso_mes)
        linhas["cbs"]["a_pagar"] = _r(linhas["cbs"]["a_pagar"] - uso_mes)
        empresas.append({
            "empresa": emp, "regime": cfg.get("regime"), "teste": a["teste"],
            "simples_das": str(cfg.get("crt") or "") == "1" and not cfg.get("ibs_cbs_por_fora"),
            "cobrado": a["cobrado"], "cbs_pct": a["cbs"], "ibs_pct": a["ibs"], "provisoria": a["provisoria"],
            "cbs": linhas["cbs"], "ibs": linhas["ibs"], "notas_emitidas": d.get("notas", 0), "notas_credito": c.get("notas", 0),
            "notas_fornecedor_simples": c.get("simples", 0),
            "vedado": {"cbs": _r(c.get("vedado_cbs", 0.0)), "ibs": _r(c.get("vedado_ibs", 0.0))},
            "pis_cofins": {"saldo_inicial": _r(saldo_pc), "usado_antes": _r(usado_antes), "uso_mes": _r(uso_mes),
                           "disponivel": _r(max(saldo_pc - usado_antes - uso_mes, 0))},
            "observacao": ("2026 é ano de teste: CBS/IBS destacados não são pagos (compensados com PIS/COFINS)." if a["teste"]
                           else "IBS/CBS recolhidos dentro do DAS: não há apuração separada nem crédito nas compras." if a["simples_das"]
                           else "Confira com a apuração assistida da Receita/CGIBS antes de pagar.")})
    return {"mes": mes, "empresas": empresas}


def salvar_apuracao(con, body):
    """Grava quanto do saldo de PIS/COFINS foi usado para abater a CBS no mês (e, se vier, o saldo inicial)."""
    from . import fiscal
    emp, mes = str(body.get("empresa") or "").upper(), str(body.get("mes") or "")[:7]
    if emp not in EMPRESAS or len(mes) != 7:
        raise ValueError("Informe a empresa e o mês.")
    if "saldo_inicial" in body:
        fiscal.salvar_empresa(con, emp, {"pis_cofins_saldo": num(body.get("saldo_inicial"))})
    if "uso_pis_cofins" in body:
        uso = _params_json(con, USO_PC)
        cfg = empresa_cfg(con, emp)
        outros = sum(num(v) for k, v in (uso.get(emp) or {}).items() if k != mes)
        valor = num(body.get("uso_pis_cofins"))
        if valor < 0 or valor + outros > num(cfg.get("pis_cofins_saldo")) + 0.005:
            raise ValueError("O uso passa do saldo de PIS/COFINS informado.")
        uso.setdefault(emp, {})[mes] = valor
        db.set_params(con, {USO_PC: json.dumps(uso)})
    return {"ok": True}


# ------------------------------------------------------------------ simulador por projeto
def simular_projeto(con, body) -> dict:
    """Impostos do mesmo projeto em 3 formas (estimativa para decidir, confirmar com a contabilidade):
    A) Lumeris no DAS; B) Iluminar com NF-e do equipamento + NFS-e da instalação; C) Iluminar empreitada (construção civil,
    redução de 50% de IBS/CBS — art. 261 da LC 214, enquadramento a confirmar). `valor` = preço líquido do projeto
    (sem CBS/IBS por fora); `pct_equip` = % do valor que é equipamento; `pct_isento` = % do equipamento isento de ICMS
    (Conv. 101/97); `pct_compras` = compras do projeto com CBS/IBS destacado, em % do valor (crédito no regime regular;
    `compras` em R$ ainda é aceito); `aliq_das_equip` = DAS da venda de equipamento (Anexo I, comércio) — vazio = mesmo
    DAS do serviço; `margem` = lucro do projeto antes do IR, em % — preenchida, soma IRPJ+CSLL (34%) na Iluminar, que o
    DAS da Lumeris já inclui (26/11/2026: comparação justa entre Simples e Lucro Real)."""
    valor = num(body.get("valor"))
    if valor <= 0:
        raise ValueError("Informe o valor do projeto.")
    ano = int(num(body.get("ano")) or dt.date.today().year)
    pe = min(max(num(body.get("pct_equip")), 0), 100) / 100
    pi = min(max(num(body.get("pct_isento")), 0), 100) / 100
    pc = body.get("pct_compras")
    compras = valor * min(max(num(pc), 0), 100) / 100 if pc not in (None, "") else num(body.get("compras"))
    margem = min(max(num(body.get("margem")), 0), 100) / 100
    p_icms, p_iss = num(body.get("aliq_icms") or 18), num(body.get("aliq_iss") or 5)
    ilu, lum = empresa_cfg(con, "ILUMINAR"), empresa_cfg(con, "LUMERIS")
    a_ilu = aliquotas_ibs_cbs(ilu, dt.date(ano, 6, 1))
    das = num(body.get("aliq_das")) or num(lum.get("nfse_p_tot_trib_sn")) or 0.0
    das_eq = num(body.get("aliq_das_equip"))
    equip, serv = valor * pe, valor * (1 - pe)
    icms = equip * (1 - pi) * p_icms / 100
    cen = []
    # A) Lumeris: equipamento no Anexo I (comércio) e instalação no anexo de serviço, quando o Anexo I é informado
    if das_eq:
        imp_l = {"DAS do equipamento (Anexo I)": _r(equip * das_eq / 100), "DAS da instalação": _r(serv * das / 100)}
        obs_l = [f"DAS: equipamento {das_eq:g}% (Anexo I) e instalação {das:g}% (Configuração fiscal da Lumeris)."]
    else:
        imp_l = {"DAS": _r(valor * das / 100)}
        obs_l = [f"DAS {das:g}% sobre tudo. Informe o DAS do Anexo I para calcular o equipamento à parte." if das else
                 "Preencha o % total de tributos do Simples na Configuração fiscal da Lumeris."]
    obs_l += ["O DAS já inclui IRPJ e CSLL." + ("" if margem else " Informe a margem para somar esses impostos na Iluminar."),
              "Se a instalação for Anexo IV, o INSS patronal é pago fora do DAS (não está aqui).",
              "Cliente empresa só credita o IBS/CBS que está no DAS (pouco)."]
    cen.append({"nome": "Lumeris (Simples, dentro do DAS)", "impostos": imp_l, "preco_cliente": _r(valor), "obs": obs_l})
    reg = a_ilu["ibs"] + a_ilu["cbs"]

    def regular(nome, partes, redutor=1.0, obs=()):
        imp = {k: _r(v) for k, v in partes.items() if v}
        if margem:                    # Lucro Real: 15% IRPJ + 10% adicional + 9% CSLL sobre o lucro (estimativa)
            imp["IRPJ+CSLL (34% do lucro)"] = _r(valor * margem * 0.34)
        if a_ilu["teste"]:
            imp["PIS/COFINS"] = _r(valor * 9.25 / 100)
            cred = 0.0
            cbs_ibs = 0.0
        else:
            base = valor - partes.get("ICMS", 0) - partes.get("ISS", 0)
            cbs_ibs = base * reg / 100 * redutor
            cred = compras * reg / 100
            imp["CBS+IBS (por fora)"] = _r(cbs_ibs)
            if cred:
                imp["Crédito das compras"] = _r(-cred)
        extra = [] if a_ilu["teste"] else ["CBS/IBS por fora: custo real para pessoa física; empresa do regime regular "
                                           "recupera como crédito."]
        return {"nome": nome, "impostos": imp, "preco_cliente": _r(valor + cbs_ibs), "obs": list(obs) + extra}
    cen.append(regular("Iluminar: NF-e do equipamento + NFS-e da instalação", {"ICMS": icms, "ISS": serv * p_iss / 100},
                       obs=["ICMS do equipamento tributado está dentro do preço; módulos isentos pelo Conv. 101/97."]))
    cen.append(regular("Iluminar: empreitada (construção civil)", {"ISS": valor * p_iss / 100}, 0.5 if not a_ilu["teste"] else 1.0,
                       obs=["Redução de 50% do IBS/CBS (art. 261) só se a instalação for enquadrada como construção civil — "
                            "confirmar com a contabilidade.", "ISS sobre o total: confira se Sorocaba deixa deduzir os materiais.",
                            "Sem ICMS na saída, mas sem crédito do ICMS das compras."]))
    for c in cen:
        c["total_impostos"] = _r(sum(c["impostos"].values()))
        c["carga_pct"] = _r(c["total_impostos"] / valor * 100)
    return {"ano": ano, "teste": a_ilu["teste"], "cbs_pct": a_ilu["cbs"], "provisoria": a_ilu["provisoria"], "cenarios": cen,
            "menor_carga": min(cen, key=lambda c: c["total_impostos"])["nome"],
            "menor_preco": min(cen, key=lambda c: c["preco_cliente"])["nome"]}


# ------------------------------------------------------------------ agenda da reforma
def agenda_reforma(con, hoje=None) -> list:
    """Prazos da reforma que pedem ação, com a situação de cada um no sistema."""
    hoje = hoje or dt.date.today()
    ilu, lum = empresa_cfg(con, "ILUMINAR"), empresa_cfg(con, "LUMERIS")
    itens = [
        (dt.date(2026, 12, 15), "Senado fixa a alíquota da CBS de 2027", "ILUMINAR",
         "Informe em Configuração fiscal › Reforma tributária (hoje: provisória 11,2%)." if ilu.get("cbs_pct_2027") in (None, "")
         else f"Informada: {num(ilu.get('cbs_pct_2027')):g}%.", ilu.get("cbs_pct_2027") not in (None, "")),
        (dt.date(2026, 12, 31), "Fechar e escriturar os créditos de PIS/COFINS de 2026 (EFD-Contribuições)", "ILUMINAR",
         "Depois informe o saldo credor em Apuração IBS/CBS (abate a CBS a pagar).", num(ilu.get("pis_cofins_saldo")) > 0),
        (dt.date(2027, 1, 1), "PIS/COFINS acabam; CBS e IBS passam a ser cobrados (regime regular)", "ILUMINAR",
         "O sistema já calcula e emite assim a partir desta data.", True),
        (dt.date(2027, 1, 4), "NF-e do Simples com o grupo IBS/CBS (alíquotas efetivas do DAS)", "LUMERIS",
         "Preencha as alíquotas de CBS e IBS do DAS em Configuração fiscal › Reforma tributária."
         if num(lum.get("sn_p_cbs")) <= 0 else "Alíquotas do DAS preenchidas — atualize quando mudar a faixa.", num(lum.get("sn_p_cbs")) > 0),
        (dt.date(2027, 3, 31), "Opção do Simples pelo IBS/CBS por fora do DAS (2º semestre/2027)", "LUMERIS",
         "Com ~80% de clientes pessoa física, a recomendação é continuar no DAS. A opção é feita no Portal do Simples.",
         not lum.get("ibs_cbs_por_fora")),
        (dt.date(2029, 1, 1), "IBS começa a subir e ICMS/ISS a cair (90% em 2029)", "",
         "O sistema precisará das novas alíquotas do IBS (ainda não publicadas).", False),
    ]
    out = []
    for data, titulo, emp, acao, ok in itens:
        dias = (data - hoje).days
        out.append({"data": data.isoformat(), "titulo": titulo, "empresa": emp, "acao": acao, "ok": bool(ok), "dias": dias,
                    "situacao": "feito" if ok else ("vencido" if dias < 0 else "urgente" if dias <= 30 else "a fazer")})
    return out
