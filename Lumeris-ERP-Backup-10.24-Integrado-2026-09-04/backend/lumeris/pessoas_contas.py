"""Pessoas – contas a pagar da folha: planeja cada conta do mês (adiantamento, saldo, pagamento do cooperado, VT do mês
seguinte, FGTS, INSS, taxa da cooperativa…) com o vencimento certo (dia fixo, 5º dia útil, último dia útil) e gera em
Custos, no mês do pagamento. Gerar de novo atualiza o que não foi pago e mantém o que já foi pago ou conciliado.
Separado do pessoas.py em 16/11/2026 sem mudar comportamento; o pessoas.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import calendar
import datetime as dt

from . import db
from .util import norm_empresa, num
from .pessoas_base import (COD_BENEFICIOS, COD_ESTAGIO, COD_FGTS, COD_INSS, COD_SALARIO, COD_TAXA_COOP, _dias, _prox, _r2)
from .pessoas_folha import folha


# ------------------------------------------------------------------ calculadora da folha
def _dia_util(ano, mes, n, fer):
    """n-ésimo dia útil (seg–sex, sem feriado) do mês."""
    c = 0
    for d in _dias(ano, mes):
        if d.weekday() < 5 and d.isoformat() not in fer:
            c += 1
            if c == n:
                return d
    return dt.date(ano, mes, calendar.monthrange(ano, mes)[1])


def _dia_fixo(ano, mes, dia):
    return dt.date(ano, mes, min(max(int(dia or 1), 1), calendar.monthrange(ano, mes)[1]))


# ------------------------------------------------------------------ contas a pagar da folha
def _ultimo_dia_util(ano, mes, fer):
    for d in reversed(_dias(ano, mes)):
        if d.weekday() < 5 and d.isoformat() not in fer:
            return d
    return dt.date(ano, mes, calendar.monthrange(ano, mes)[1])


def _planejar(con, ano, mes):
    """Contas a pagar da folha do mês M (como a empresa paga, 4/12/2026):
    adiantamento CLT no dia 15 de M; saldo CLT, estágio e cooperados no dia 5 FIXO de M+1 (não é o 5º dia útil);
    FGTS e INSS no dia dos encargos de M+1; VT e Flash no último dia útil de M, referentes ao mês M+1.
    Cada conta entra em Custos no MÊS DO PAGAMENTO."""
    p = db.get_params(con)
    fer = {r["data"] for r in con.execute("SELECT data FROM feriados")}
    pa, pm = _prox(ano, mes)
    v_adiant = _dia_fixo(ano, mes, num(p.get("folha_dia_adiantamento") or 15))
    v_benef = _ultimo_dia_util(ano, mes, fer)
    v_salario = _dia_fixo(pa, pm, num(p.get("folha_dia_saldo") or 5))
    v_coop = _dia_fixo(pa, pm, num(p.get("folha_dia_cooperados") or 5))
    v_enc = _dia_fixo(pa, pm, num(p.get("folha_dia_encargos") or 20))
    ref0, rot, rot_prox = f"{ano}-{mes:02d}", f"{mes:02d}/{ano}", f"{pm:02d}/{pa}"
    contas, guias, retidos = [], {}, {}

    def add(ref, cod, desc, forn, emp, valor, venc, cat, pendente=0):
        if _r2(valor) > 0:
            contas.append({"ref": ref, "codigo": cod, "descricao": desc, "fornecedor": forn, "empresa": emp,
                           "valor": _r2(valor), "vencimento": venc.isoformat(), "categoria": cat, "pendente": pendente})

    for l in folha(con, ano, mes)["linhas"]:     # desligados vêm marcados com "rescisao": só o adiantamento vencido
        f, v, tipo = l["funcionario"], l["verbas"], l["tipo"]
        if tipo == "TERCEIRIZADO":
            continue
        # 4/12/2026 (usuário): o pagamento que depende da presença (saldo, cooperado, estágio) só é gerado com todos os
        # dias úteis do mês marcados no Controle de presença; o adiantamento e os benefícios não esperam
        pend = l["contagem"].get("nao_marcados", 0)
        emp, nome, area = norm_empresa(f.get("empresa"), "ILUMINAR"), f["nome"], (f.get("area") or "OBRA").upper()
        ref = f"{ref0}:{f['id']}"
        if l.get("rescisao"):        # o salário do mês sai na rescisão (pessoas_rescisao); só o adiantamento já vencido fica
            if tipo == "CLT" and v_adiant.isoformat() <= l["rescisao"]["data_saida"]:
                add(f"{ref}:adiantamento", COD_SALARIO.get(("CLT", area), 26), f"Folha {rot} · adiantamento · {nome}", nome, emp,
                    v["adiantamento"], v_adiant, "Salários")
            continue
        if tipo == "CLT":
            cod = COD_SALARIO.get(("CLT", area), 26)
            add(f"{ref}:adiantamento", cod, f"Folha {rot} · adiantamento · {nome}", nome, emp, v.get("adiantamento_liquido", v["adiantamento"]), v_adiant, "Salários")
            add(f"{ref}:saldo", cod, f"Folha {rot} · saldo do salário (líquido) · {nome}", nome, emp, v["saldo_salario"], v_salario, "Salários", pend)
            add(f"{ref}:vt", COD_BENEFICIOS, f"Vale-transporte {rot_prox} · {nome}", nome, emp, v["vt_a_pagar"], v_benef, "Vale Transporte")
            g = guias.setdefault(emp, {"fgts": 0.0, "inss": 0.0, "taxa": 0.0})
            g["fgts"] += v["fgts"]
            g["inss"] += v["inss_patronal"]
            # descontos do funcionário que a empresa repassa (18/11/2026): saem do líquido e são pagos em guia no dia dos encargos.
            # Ficam na linha de salário da DRE (são parte do salário bruto), uma conta por guia e empresa.
            r = retidos.setdefault((emp, cod), {"inss": 0.0, "irrf": 0.0, "consignado": 0.0, "contribuicao": 0.0})
            for k, kv in (("inss", "inss_empregado"), ("irrf", "irrf"), ("consignado", "consignado"), ("contribuicao", "contribuicao")):
                r[k] += v.get(kv, 0.0)
        elif tipo == "COOPERADO":
            cod = COD_SALARIO.get(("COOPERADO", area), 25)
            add(f"{ref}:pagamento", cod, f"Folha {rot} · cooperado · {nome}", nome, emp, v["remuneracao"], v_coop, "Cooperados", pend)
            add(f"{ref}:flash", COD_BENEFICIOS, f"Cartão Flash {rot_prox} · {nome}", nome, emp, v["flash_a_pagar"], v_benef, "Benefícios")
            guias.setdefault(emp, {"fgts": 0.0, "inss": 0.0, "taxa": 0.0})["taxa"] += v["taxa_cooperativa"]
        else:
            add(f"{ref}:bolsa", COD_ESTAGIO, f"Folha {rot} · bolsa estágio · {nome}", nome, emp, v["remuneracao"], v_salario, "Estágio", pend)
            add(f"{ref}:vt", COD_BENEFICIOS, f"Vale-transporte {rot_prox} · {nome}", nome, emp, v["vt_a_pagar"], v_benef, "Vale Transporte")
        if v.get("outros_beneficios"):
            add(f"{ref}:outros", COD_BENEFICIOS, f"Folha {rot} · outros benefícios · {nome}", nome, emp, v["outros_beneficios"], v_salario, "Benefícios")
    # férias pagas neste mês (4/12/2026): o líquido no dia do pagamento (2 dias antes do início); INSS e IRRF retidos e
    # FGTS vão nas guias do mês, junto com os da folha. Linha de Salários da empresa da pessoa, como o salário
    from .pessoas_base import desligado
    from .pessoas_ferias import ferias_mes
    fim_mes = dt.date(ano, mes, calendar.monthrange(ano, mes)[1])
    funcs = {r["id"]: dict(r) for r in con.execute("SELECT * FROM funcionarios")}
    for rc in ferias_mes(con, ano, mes)["pagar"]:
        f = funcs.get(rc["func_id"])
        if not f or desligado(f, fim_mes):
            continue
        v, emp, cod = rc["valores"], rc["empresa"], rc["codigo"]
        ini, fim = dt.date.fromisoformat(rc["inicio"]), dt.date.fromisoformat(rc["fim"])
        add(f"{ref0}:{f['id']}:ferias:{rc['id']}", cod, f"Férias {ini:%d/%m} a {fim:%d/%m/%Y} · {rc['nome']}", rc["nome"], emp,
            v["liquido"], dt.date.fromisoformat(rc["pagamento"]), "Salários")
        g = guias.setdefault(emp, {"fgts": 0.0, "inss": 0.0, "taxa": 0.0})
        g["fgts"] += v["fgts"]
        g["inss"] += v["inss_patronal"]
        r = retidos.setdefault((emp, cod), {"inss": 0.0, "irrf": 0.0, "consignado": 0.0, "contribuicao": 0.0})
        r["inss"] += v["inss"]
        r["irrf"] += v["irrf"]
    for emp, g in guias.items():
        add(f"{ref0}:{emp}:fgts", COD_FGTS, f"Folha {rot} · FGTS · {emp}", "FGTS (guia)", emp, g["fgts"], v_enc, "FGTS")
        add(f"{ref0}:{emp}:inss", COD_INSS, f"Folha {rot} · INSS patronal · {emp}", "INSS (guia)", emp, g["inss"], v_enc, "INSS")
        add(f"{ref0}:{emp}:taxa", COD_TAXA_COOP, f"Folha {rot} · taxa da cooperativa · {emp}", "Cooperativa", emp, g["taxa"], v_coop, "Cooperados")
    rot_ret = {"inss": ("INSS descontado dos funcionários", "INSS (guia)", "INSS"), "irrf": ("IRRF retido (DARF)", "Receita Federal (DARF)", "Impostos"),
               "consignado": ("Consignado – crédito do trabalhador (guia FGTS Digital)", "FGTS Digital (guia)", "Salários"),
               "contribuicao": ("Contribuição assistencial (sindicato)", "Sindicato", "Salários")}
    for (emp, cod), r in retidos.items():
        for k, val in r.items():
            if val >= 1:                         # centavos (ex.: seguro de vida de R$ 0,01) não viram conta
                d, forn, cat = rot_ret[k]
                add(f"{ref0}:{emp}:{cod}:{k}", cod, f"Folha {rot} · {d} · {emp}", forn, emp, val, v_enc, cat)
    # possível duplicidade: lançamento manual (fora da folha) no mesmo mês de pagamento, mesma linha e empresa
    manuais = {}
    for r in con.execute("SELECT ano, mes, codigo, empresa, descricao, valor FROM custos WHERE folha_ref IS NULL AND codigo IS NOT NULL"):
        manuais.setdefault((r["ano"], r["mes"], r["codigo"], norm_empresa(r["empresa"], "ILUMINAR")), []).append(f'{r["descricao"]} (R$ {num(r["valor"]):,.2f})'.replace(",", "X").replace(".", ",").replace("X", "."))
    for c in contas:
        d = dt.date.fromisoformat(c["vencimento"])
        c["ano"], c["mes"] = d.year, d.month
        c["manuais"] = manuais.get((d.year, d.month, c["codigo"], c["empresa"]), [])
    return contas


def gerar_contas(con, ano, mes, refs=None, simular=False):
    """Prévia (simular=True) ou criação das contas a pagar da folha em Custos. `refs` = só as contas escolhidas
    (as demais não são criadas). Recalcular recria as ainda não pagas; as pagas/conciliadas ficam como estão."""
    ano, mes = int(ano), int(mes)
    contas = _planejar(con, ano, mes)
    ref0 = f"{ano}-{mes:02d}"
    existentes = {r["folha_ref"]: dict(r) for r in con.execute("SELECT * FROM custos WHERE folha_ref LIKE ?", (f"{ref0}:%",))}
    pagas = {k for k, r in existentes.items() if r["data_pagamento"] or str(r["status"] or "").upper() == "OK"}
    ligadas = {str(r["ref"]) for r in con.execute("SELECT ref FROM conc_link WHERE origem='custo'")}
    travadas = {k for k, r in existentes.items() if k in pagas or str(r["id"]) in ligadas}
    for c in contas:
        c["situacao"] = "paga" if c["ref"] in pagas else "conciliada" if c["ref"] in travadas else "gerada" if c["ref"] in existentes else "nova"
        c["sugerir"] = c["ref"] not in travadas and (c["ref"] in existentes or (not c["manuais"] and not c["pendente"]))
    if simular:
        return {"contas": contas, "total": _r2(sum(c["valor"] for c in contas))}
    escolha = set(refs) if refs is not None else {c["ref"] for c in contas if c["sugerir"]}
    bloq = [c for c in contas if c["ref"] in escolha and c["pendente"] and c["ref"] not in existentes and c["ref"] not in travadas]
    if bloq:
        raise ValueError("Presença incompleta: marque no Controle de presença os dias úteis que faltam antes de gerar "
                         + "; ".join(f'{c["fornecedor"]} ({c["pendente"]} dia(s))' for c in bloq) + ".")
    criadas = 0
    with db.WRITE_LOCK:
        for k, r in existentes.items():
            if k not in travadas:
                con.execute("DELETE FROM custos WHERE id=?", (r["id"],))
        for c in contas:
            if c["ref"] in travadas or c["ref"] not in escolha:
                continue
            con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento, fornecedor, categoria, "
                        "so_pagamento, centro_custos, observacao, folha_ref) VALUES (?,?,?,?,?,?, 'AGENDADO', ?,?,?,0,?,?,?)",
                        (c["ano"], c["mes"], c["codigo"], c["descricao"], c["empresa"], c["valor"], c["vencimento"], c["fornecedor"],
                         c["categoria"], "Folha de pagamento", "Gerado pela folha (RH e Pessoas). Recalcular recria as contas ainda não pagas.", c["ref"]))
            criadas += 1
        con.commit()
    return {"criadas": criadas, "mantidas_pagas": sum(1 for c in contas if c["ref"] in travadas),
            "puladas": sum(1 for c in contas if c["ref"] not in travadas and c["ref"] not in escolha),
            "total": _r2(sum(c["valor"] for c in contas if c["ref"] in escolha and c["ref"] not in travadas))}
