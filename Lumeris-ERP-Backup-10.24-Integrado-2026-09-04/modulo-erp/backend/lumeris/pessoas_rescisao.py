"""Pessoas – rescisão (CLT) e acerto de saída (cooperado / estagiário).

CLT – o que entra em cada motivo de saída (estimativa; todo valor pode ser ajustado à mão com o termo do contador):
  saldo de salário (o bruto do mês até o último dia: salário proporcional − faltas + horas extras), aviso prévio
  (30 dias + 3 por ano completo, até 90), férias vencidas, férias proporcionais, 1/3 de férias, 13º proporcional,
  FGTS do mês da rescisão (sobre saldo, aviso indenizado e 13º), multa do FGTS (40% sem justa causa, 20% no acordo) e
  INSS patronal (sobre saldo e 13º). Fração de 15 dias ou mais conta como um mês (1/12); o aviso indenizado projeta
  mais meses nas férias e no 13º.
    sem justa causa  aviso indenizado ou trabalhado, férias, 13º, multa 40%
    pedido           aviso trabalhado, não cumprido (desconta 30 dias) ou dispensado; férias e 13º; sem multa
    justa causa      só saldo de salário e férias vencidas + 1/3
    acordo           metade do aviso indenizado, férias, 13º, multa 20%
    fim experiência  saldo, férias proporcionais + 1/3, 13º; sem aviso e sem multa
Cooperado e estagiário – acerto: o valor dos dias trabalhados no mês (a mesma conta da folha) + valor a mais − dedução,
  e a taxa da cooperativa sobre o resultado (cooperado).

Salário do mês da saída: ou vai na rescisão (padrão; a folha do mês deixa de pagar a pessoa, só fica o adiantamento já
vencido, que a rescisão desconta) ou sai na folha normal (salario_na_folha=1; a rescisão não repete o saldo).

Confirmar grava o desligamento, tira a pessoa dos ativos e gera as contas em Custos (folha_ref "resc:<id>:<conta>"):
  CLT: líquido e guia do FGTS (FGTS + multa) em 10 dias corridos após a saída, INSS patronal no dia dos encargos do mês
  seguinte – tudo na linha 65 (Rescisões trabalhistas). Cooperado: no dia de pagamento dos cooperados do mês seguinte,
  nas linhas de sempre (25/42 e taxa 42); estagiário: no mesmo dia útil da bolsa, linha 46.
Gerar de novo (salvar uma rescisão confirmada) recria as contas ainda não pagas; as pagas/conciliadas ficam."""
from __future__ import annotations

import calendar
import datetime as dt
import json

from . import db
from .util import norm_empresa, num, parse_date
from .pessoas_base import COD_ESTAGIO, COD_SALARIO, COD_TAXA_COOP, _prox, _r2, regras
from .pessoas_folha import _contagem, calcular_funcionario

COD_RESCISAO = 65

MOTIVOS = {
    "SEM_JUSTA_CAUSA": "Demissão sem justa causa",
    "PEDIDO": "Pedido de demissão",
    "JUSTA_CAUSA": "Demissão por justa causa",
    "ACORDO": "Acordo entre as partes (art. 484-A)",
    "FIM_EXPERIENCIA": "Fim do contrato de experiência",
    "SAIDA": "Saída (acerto de cooperado / estagiário)",
}

# aviso prévio aceito em cada motivo (o primeiro é o padrão)
AVISOS = {"SEM_JUSTA_CAUSA": ("indenizado", "trabalhado"), "ACORDO": ("indenizado", "trabalhado"),
          "PEDIDO": ("trabalhado", "nao_cumprido", "dispensado")}

PRAZO_DIAS = 10          # pagamento da rescisão: até 10 dias corridos após o término (CLT, art. 477 §6º)

# verbas: chave -> (nome, tipo). tipo: provento | desconto | encargo | base (só informação, entra na conta da multa)
VERBAS_CLT = {
    "saldo_salario": ("Saldo de salário", "provento"),
    "aviso_indenizado": ("Aviso prévio indenizado", "provento"),
    "ferias_vencidas": ("Férias vencidas", "provento"),
    "ferias_proporcionais": ("Férias proporcionais", "provento"),
    "terco_ferias": ("1/3 de férias", "provento"),
    "decimo_terceiro": ("13º salário proporcional", "provento"),
    "outros_proventos": ("Outros proventos (ex.: indenização art. 479, horas extras)", "provento"),
    "adiantamento": ("Adiantamento do mês já pago", "desconto"),
    "primeira_parcela_13": ("1ª parcela do 13º já paga", "desconto"),
    "aviso_nao_cumprido": ("Aviso prévio não cumprido", "desconto"),
    "descontos_funcionario": ("INSS, IRRF e outros descontos do funcionário", "desconto"),
    "fgts_rescisao": ("FGTS do mês da rescisão", "encargo"),
    "saldo_fgts": ("Saldo do FGTS antes da rescisão (base da multa)", "base"),
    "multa_fgts": ("Multa do FGTS", "encargo"),
    "inss_patronal": ("INSS patronal sobre a rescisão", "encargo"),
}
VERBAS_ACERTO = {
    "remuneracao_mes": ("Dias trabalhados no mês", "provento"),
    "valor_adicional": ("Valor a mais", "provento"),
    "deducao": ("Dedução", "desconto"),
    "taxa_cooperativa": ("Taxa da cooperativa", "encargo"),
}


class NaoEncontrada(ValueError):
    """Rescisão ou funcionário que não existe (a rota responde 404)."""


# ------------------------------------------------------------------ datas
def _add_meses(d, n):
    y, m = divmod(d.month - 1 + n, 12)
    y, m = d.year + y, m + 1
    return dt.date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def _anos_completos(ini, fim):
    if not ini or fim < ini:
        return 0
    return fim.year - ini.year - ((fim.month, fim.day) < (ini.month, ini.day))


def _meses_completos(ini, fim):
    if not ini or fim < ini:
        return 0
    n = (fim.year - ini.year) * 12 + fim.month - ini.month
    return n - 1 if _add_meses(ini, n) > fim + dt.timedelta(days=1) else n


def _avos_13(ini, fim):
    """Meses do calendário com 15 dias ou mais de trabalho entre ini e fim."""
    n, d = 0, dt.date(ini.year, ini.month, 1)
    while d <= fim:
        ult = dt.date(d.year, d.month, calendar.monthrange(d.year, d.month)[1])
        a, b = max(ini, d), min(fim, ult)
        if b >= a and (b - a).days + 1 >= 15:
            n += 1
        d = ult + dt.timedelta(days=1)
    return n


def _avos_ferias(adm, fim):
    """(avos, início do período aquisitivo em curso): meses desde o último aniversário da admissão (fração ≥ 15 dias)."""
    if not adm or fim < adm:
        return 0, None
    inicio = _add_meses(adm, 12 * _anos_completos(adm, fim))
    n, k = 0, 0
    while True:
        a = _add_meses(inicio, k)
        if a > fim:
            break
        b = _add_meses(inicio, k + 1) - dt.timedelta(days=1)
        if b <= fim or (fim - a).days + 1 >= 15:
            n += 1
        k += 1
    return min(n, 12), inicio


def _dia_fixo(ano, mes, dia):
    return dt.date(ano, mes, min(max(int(dia or 1), 1), calendar.monthrange(ano, mes)[1]))


def _dia_util(ano, mes, n, fer):
    c = 0
    for d in range(1, calendar.monthrange(ano, mes)[1] + 1):
        x = dt.date(ano, mes, d)
        if x.weekday() < 5 and x.isoformat() not in fer:
            c += 1
            if c == n:
                return x
    return dt.date(ano, mes, calendar.monthrange(ano, mes)[1])


# ------------------------------------------------------------------ leitura e validação
def _funcionario(con, fid):
    try:
        fid = int(fid)
    except (TypeError, ValueError):
        raise NaoEncontrada("Funcionário não encontrado.") from None
    r = con.execute("SELECT * FROM funcionarios WHERE id=?", (fid,)).fetchone()
    if not r:
        raise NaoEncontrada("Funcionário não encontrado.")
    return dict(r)


def _ajustes(v):
    if isinstance(v, str):
        try:
            v = json.loads(v or "{}")
        except ValueError:
            v = {}
    out = {}
    for k, x in (v or {}).items():
        if x in (None, ""):
            continue
        out[str(k)] = num(x)
    return out


def _normalizar(con, d, f=None):
    """Confere os dados da rescisão e devolve (funcionário, dados limpos)."""
    f = f or _funcionario(con, d.get("func_id"))
    tipo = (f.get("tipo") or "CLT").upper()
    if tipo == "TERCEIRIZADO":
        raise ValueError("Terceirizado não tem rescisão aqui: o custo vem do cadastro do projeto.")
    saida = parse_date(d.get("data_saida"))
    if not saida:
        raise ValueError("Informe a data de saída (último dia trabalhado).")
    adm = parse_date(f.get("admissao"))
    if adm and saida < adm:
        raise ValueError("A data de saída é anterior à admissão.")
    motivo = str(d.get("motivo") or ("SEM_JUSTA_CAUSA" if tipo == "CLT" else "SAIDA")).upper()
    if motivo not in MOTIVOS:
        raise ValueError("Motivo de saída inválido.")
    if tipo == "CLT" and motivo == "SAIDA":
        raise ValueError("Para CLT escolha o motivo da rescisão (sem justa causa, pedido, justa causa, acordo ou fim de experiência).")
    if tipo != "CLT":
        motivo = "SAIDA"
    aviso = d.get("aviso") or None
    if motivo in AVISOS:
        aviso = str(aviso or AVISOS[motivo][0])
        if aviso not in AVISOS[motivo]:
            raise ValueError("Aviso prévio inválido para este motivo.")
    else:
        aviso = None
    venc = num(d.get("ferias_vencidas"))
    if venc < 0 or venc > 3:
        raise ValueError("Férias vencidas: informe de 0 a 3 períodos.")
    validas = VERBAS_CLT if tipo == "CLT" else VERBAS_ACERTO
    aj = _ajustes(d.get("ajustes"))
    fora = [k for k in aj if k not in validas]
    if fora:
        raise ValueError(f"Valor ajustado desconhecido: {', '.join(fora)}.")
    if any(x < 0 for x in aj.values()):
        raise ValueError("Os valores ajustados não podem ser negativos.")
    na_folha = 1 if d.get("salario_na_folha") in (1, "1", True, "true") else 0
    return f, {"func_id": f["id"], "data_saida": saida.isoformat(), "motivo": motivo, "aviso": aviso,
               "salario_na_folha": na_folha, "ferias_vencidas": venc, "ajustes": aj,
               "obs": (str(d.get("obs") or "").strip() or None)}


# ------------------------------------------------------------------ cálculo
def _mes_da_saida(con, f, saida, p):
    """Calculadora da folha só até o dia da saída (mesma conta da folha do mês)."""
    rg = regras(p)
    fer = {r["data"] for r in con.execute("SELECT data FROM feriados")}
    f2 = dict(f, desligamento=saida.isoformat())
    cont = _contagem(con, f2, saida.year, saida.month, fer, rg)
    return calcular_funcionario(f2, cont, p, {}, saida.year, saida.month), fer


def _linha(chave, nome, tipo, estimado, aj):
    final = aj[chave] if chave in aj else estimado
    return {"chave": chave, "nome": nome, "tipo": tipo, "estimado": _r2(estimado), "valor": _r2(final), "ajustado": chave in aj}


def calcular(con, d, f=None):
    """Calcula a rescisão (sem gravar). `d` = func_id, data_saida, motivo, aviso, salario_na_folha, ferias_vencidas,
    ajustes {verba: valor}. Devolve as verbas (estimado e valor final), os totais, as contas que serão geradas e avisos."""
    f, r = _normalizar(con, d, f)
    p = db.get_params(con)
    saida = dt.date.fromisoformat(r["data_saida"])
    adm = parse_date(f.get("admissao"))
    aj = r["ajustes"]
    tipo = (f.get("tipo") or "CLT").upper()
    emp = norm_empresa(f.get("empresa"), "ILUMINAR")
    calc, fer = _mes_da_saida(con, f, saida, p)
    v = calc["verbas"]
    avisos, info = [], {}
    linhas = []
    add = lambda k, est, tab: linhas.append(_linha(k, tab[k][0], tab[k][1], est, aj))   # noqa: E731
    val = lambda k: next(x["valor"] for x in linhas if x["chave"] == k)                    # noqa: E731
    if not adm:
        avisos.append("Sem data de admissão no cadastro: aviso, férias, 13º e FGTS ficam sem estimativa.")
    if tipo == "CLT":
        s = num(f.get("salario"))
        if not s:
            avisos.append("Sem salário no cadastro: preencha em Funcionários e benefícios.")
        motivo, aviso = r["motivo"], r["aviso"]
        anos = _anos_completos(adm, saida)
        dias_aviso = min(30 + 3 * anos, 90) if motivo in ("SEM_JUSTA_CAUSA", "ACORDO", "PEDIDO") else 0
        indenizado = motivo in ("SEM_JUSTA_CAUSA", "ACORDO") and aviso == "indenizado"
        projecao = saida + dt.timedelta(days=dias_aviso) if indenizado else saida
        # saldo de salário e adiantamento já pago
        if r["salario_na_folha"]:
            saldo, adiant = 0.0, 0.0
        else:
            saldo = v.get("salario_bruto", 0.0)
            dia_adiant = _dia_fixo(saida.year, saida.month, num(p.get("folha_dia_adiantamento") or 20))
            ref = f"{saida.year}-{saida.month:02d}:{f['id']}:adiantamento"
            g = con.execute("SELECT valor, status, data_pagamento FROM custos WHERE folha_ref=?", (ref,)).fetchone()
            pago = bool(g and (g["data_pagamento"] or str(g["status"] or "").upper() == "OK"))
            # desconta o adiantamento que vence até a saída (a folha ainda o gera) ou que já foi pago; o que venceria depois
            # da saída não é pago (gerar a folha de novo tira a conta)
            if pago or dia_adiant <= saida:
                adiant = num(g["valor"]) if g else v.get("adiantamento", 0.0)
            else:
                adiant = 0.0
        aviso_val = s / 30 * dias_aviso if indenizado else 0.0
        if motivo == "ACORDO":
            aviso_val /= 2
        venc_n = r["ferias_vencidas"]
        sem_prop = motivo == "JUSTA_CAUSA"
        avos_f, ini_aq = (0, None) if sem_prop else _avos_ferias(adm, projecao)
        jan1 = dt.date(saida.year, 1, 1)
        avos_13 = 0 if sem_prop else _avos_13(max(adm, jan1) if adm else jan1, projecao)
        add("saldo_salario", saldo, VERBAS_CLT)
        add("aviso_indenizado", aviso_val, VERBAS_CLT)
        add("ferias_vencidas", s * venc_n, VERBAS_CLT)
        add("ferias_proporcionais", s / 12 * avos_f, VERBAS_CLT)
        add("terco_ferias", (val("ferias_vencidas") + val("ferias_proporcionais")) / 3, VERBAS_CLT)
        add("decimo_terceiro", s / 12 * avos_13, VERBAS_CLT)
        add("outros_proventos", 0.0, VERBAS_CLT)
        add("adiantamento", adiant, VERBAS_CLT)
        add("primeira_parcela_13", 0.0, VERBAS_CLT)
        add("aviso_nao_cumprido", s if motivo == "PEDIDO" and aviso == "nao_cumprido" else 0.0, VERBAS_CLT)
        add("descontos_funcionario", 0.0, VERBAS_CLT)
        fgts_pct = num(p.get("folha_fgts_pct") or 8) / 100
        inss_pct = num(p.get(f"folha_inss_{emp.lower()}_pct")) / 100
        add("fgts_rescisao", (val("saldo_salario") + val("aviso_indenizado") + val("decimo_terceiro")) * fgts_pct, VERBAS_CLT)
        meses = _meses_completos(adm, saida)
        add("saldo_fgts", s * fgts_pct * meses * 13 / 12, VERBAS_CLT)
        multa_pct = 0.4 if motivo == "SEM_JUSTA_CAUSA" else 0.2 if motivo == "ACORDO" else 0.0
        add("multa_fgts", (val("saldo_fgts") + val("fgts_rescisao")) * multa_pct, VERBAS_CLT)
        add("inss_patronal", (val("saldo_salario") + val("decimo_terceiro")) * inss_pct, VERBAS_CLT)
        if multa_pct and "saldo_fgts" not in aj:
            avisos.append("O saldo do FGTS é uma estimativa (8% do salário × meses de vínculo, com 13º). Confira no extrato do FGTS e ajuste para a multa sair certa.")
        if venc_n == 0 and anos >= 1:
            avisos.append("Mais de um ano de casa: confira se há férias vencidas não gozadas e informe os períodos.")
        info = {"anos_completos": anos, "dias_aviso": dias_aviso, "data_projetada": projecao.isoformat(),
                "avos_ferias": avos_f, "inicio_periodo_aquisitivo": ini_aq.isoformat() if ini_aq else None,
                "avos_13": avos_13, "meses_vinculo": meses, "multa_pct": round(multa_pct * 100),
                "fgts_pct": round(fgts_pct * 100, 2), "inss_pct": round(inss_pct * 100, 2), "salario": s}
    else:
        rem = 0.0 if r["salario_na_folha"] else v.get("remuneracao", 0.0)
        add("remuneracao_mes", rem, VERBAS_ACERTO)
        add("valor_adicional", 0.0, VERBAS_ACERTO)
        add("deducao", 0.0, VERBAS_ACERTO)
        base = max(val("remuneracao_mes") + val("valor_adicional") - val("deducao"), 0.0)
        pct = num(f.get("taxa_coop_pct")) / 100 if tipo == "COOPERADO" else 0.0
        add("taxa_cooperativa", base * pct, VERBAS_ACERTO)
        if tipo != "COOPERADO":
            linhas = [x for x in linhas if x["chave"] != "taxa_cooperativa"]
        info = {"taxa_pct": round(pct * 100, 2)}
    if r["salario_na_folha"]:
        avisos.append("O salário do mês da saída sai na folha normal; a rescisão não repete esse valor.")
    prov = _r2(sum(x["valor"] for x in linhas if x["tipo"] == "provento"))
    desc = _r2(sum(x["valor"] for x in linhas if x["tipo"] == "desconto"))
    enc = _r2(sum(x["valor"] for x in linhas if x["tipo"] == "encargo"))
    liquido = _r2(max(prov - desc, 0.0))
    if prov - desc < 0:
        avisos.append("Os descontos passam dos proventos: o líquido fica zero (a diferença o funcionário deve à empresa).")
    contas = _planejar_contas(con, f, r, linhas, liquido, p, fer)
    return {"funcionario": {k: f.get(k) for k in ("id", "nome", "tipo", "area", "empresa", "admissao", "salario", "funcao")},
            **{k: r[k] for k in ("func_id", "data_saida", "motivo", "aviso", "salario_na_folha", "ferias_vencidas", "obs")},
            "ajustes": aj, "motivo_nome": MOTIVOS[r["motivo"]], "verbas": linhas, "info": info,
            "proventos": prov, "descontos": desc, "liquido": liquido, "encargos": enc,
            # custo da saída para a empresa: proventos + encargos, menos o que a pessoa devolve (aviso não cumprido, dedução)
            "custo_total": _r2(prov + enc - sum(x["valor"] for x in linhas if x["chave"] in ("aviso_nao_cumprido", "deducao"))),
            "a_pagar": _r2(sum(c["valor"] for c in contas)),
            "contas": contas, "avisos": avisos}


def _planejar_contas(con, f, r, linhas, liquido, p, fer):
    saida = dt.date.fromisoformat(r["data_saida"])
    nome, emp = f["nome"], norm_empresa(f.get("empresa"), "ILUMINAR")
    tipo, area = (f.get("tipo") or "CLT").upper(), (f.get("area") or "OBRA").upper()
    val = {x["chave"]: x["valor"] for x in linhas}
    pa, pm = _prox(saida.year, saida.month)
    rot = saida.strftime("%d/%m/%Y")
    out = []

    def add(conta, cod, desc, forn, valor, venc, cat):
        if _r2(valor) > 0:
            out.append({"conta": conta, "codigo": cod, "descricao": desc, "fornecedor": forn, "empresa": emp,
                        "valor": _r2(valor), "vencimento": venc.isoformat(), "ano": venc.year, "mes": venc.month, "categoria": cat})

    if tipo == "CLT":
        prazo = saida + dt.timedelta(days=PRAZO_DIAS)
        add("liquido", COD_RESCISAO, f"Rescisão · {nome} · saída {rot}", nome, liquido, prazo, "Rescisão")
        add("fgts", COD_RESCISAO, f"Rescisão · FGTS e multa · {nome}", "FGTS (guia rescisória)",
            val.get("fgts_rescisao", 0) + val.get("multa_fgts", 0), prazo, "FGTS")
        add("inss", COD_RESCISAO, f"Rescisão · INSS patronal · {nome}", "INSS (guia)", val.get("inss_patronal", 0),
            _dia_fixo(pa, pm, num(p.get("folha_dia_encargos") or 20)), "INSS")
    elif tipo == "COOPERADO":
        venc = _dia_fixo(pa, pm, num(p.get("folha_dia_cooperados") or 5))
        add("acerto", COD_SALARIO.get(("COOPERADO", area), 25), f"Acerto de saída · cooperado · {nome}", nome, liquido, venc, "Cooperados")
        add("taxa", COD_TAXA_COOP, f"Acerto de saída · taxa da cooperativa · {nome}", "Cooperativa", val.get("taxa_cooperativa", 0), venc, "Cooperados")
    else:
        venc = _dia_fixo(pa, pm, num(p.get("folha_dia_saldo") or 5))        # estágio: dia 5 fixo (4/12/2026)
        add("acerto", COD_ESTAGIO, f"Acerto de saída · estágio · {nome}", nome, liquido, venc, "Estágio")
    return out


# ------------------------------------------------------------------ gravar, confirmar, desfazer
def _ler(con, rid):
    try:
        rid = int(rid)
    except (TypeError, ValueError):
        raise NaoEncontrada("Rescisão não encontrada.") from None
    r = con.execute("SELECT * FROM rescisoes WHERE id=?", (rid,)).fetchone()
    if not r:
        raise NaoEncontrada("Rescisão não encontrada.")
    return dict(r)


def detalhe(con, rid):
    r = _ler(con, rid)
    out = calcular(con, r)
    out.update({"id": r["id"], "status": r["status"], "criado_em": r["criado_em"], "confirmado_em": r["confirmado_em"]})
    out["contas_geradas"] = _contas_existentes(con, r["id"])
    return out


def rescisoes(con):
    """Lista para a tela (com os totais de cada uma)."""
    out = []
    for r in con.execute("SELECT * FROM rescisoes ORDER BY data_saida DESC, id DESC").fetchall():
        r = dict(r)
        try:
            c = calcular(con, r)
            tot = {k: c[k] for k in ("liquido", "custo_total", "motivo_nome")}
            nome = c["funcionario"]["nome"]
            tipo = c["funcionario"]["tipo"]
        except ValueError as e:          # funcionário apagado ou cadastro mudou (ex.: virou terceirizado)
            tot, nome, tipo = {"liquido": None, "custo_total": None, "motivo_nome": MOTIVOS.get(r["motivo"], r["motivo"]), "erro": str(e)}, None, None
        out.append({"id": r["id"], "func_id": r["func_id"], "nome": nome, "tipo": tipo, "data_saida": r["data_saida"],
                    "motivo": r["motivo"], "status": r["status"], **tot})
    return out


def _contas_existentes(con, rid):
    rows = [dict(x) for x in con.execute("SELECT id, folha_ref, valor, vencimento, status, data_pagamento FROM custos WHERE folha_ref LIKE ?",
                                         (f"resc:{rid}:%",))]
    ligadas = {str(x["ref"]) for x in con.execute("SELECT ref FROM conc_link WHERE origem='custo'")}
    for x in rows:
        x["travada"] = bool(x["data_pagamento"] or str(x["status"] or "").upper() == "OK" or str(x["id"]) in ligadas)
    return rows


def _gerar_contas(con, rid, plano):
    """Recria as contas da rescisão ainda não pagas; as pagas/conciliadas ficam como estão. Chamar dentro da transação."""
    exist = {x["folha_ref"]: x for x in _contas_existentes(con, rid)}
    travadas = {k for k, x in exist.items() if x["travada"]}
    for k, x in exist.items():
        if k not in travadas:
            con.execute("DELETE FROM custos WHERE id=?", (x["id"],))
    criadas = 0
    for c in plano:
        ref = f"resc:{rid}:{c['conta']}"
        if ref in travadas:
            continue
        con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento, fornecedor, categoria, "
                    "so_pagamento, centro_custos, observacao, folha_ref) VALUES (?,?,?,?,?,?, 'AGENDADO', ?,?,?,0,?,?,?)",
                    (c["ano"], c["mes"], c["codigo"], c["descricao"], c["empresa"], c["valor"], c["vencimento"], c["fornecedor"],
                     c["categoria"], "Folha de pagamento", "Gerado pela rescisão (RH e Pessoas). Salvar de novo recria as contas ainda não pagas.", ref))
        criadas += 1
    return {"criadas": criadas, "mantidas_pagas": len(travadas)}


def _aviso_folha(con, r):
    """Contas da folha do mês da saída já geradas para a pessoa (fora o adiantamento): precisam ser geradas de novo."""
    saida = dt.date.fromisoformat(r["data_saida"])
    ref = f"{saida.year}-{saida.month:02d}:{r['func_id']}:%"
    dia_adiant = _dia_fixo(saida.year, saida.month, num(db.get_params(con).get("folha_dia_adiantamento") or 20))
    fica = "%:adiantamento" if dia_adiant <= saida else "%:nenhuma"        # o adiantamento só fica se vence até a saída
    n = con.execute("SELECT COUNT(*) FROM custos WHERE folha_ref LIKE ? AND folha_ref NOT LIKE ? "
                    "AND data_pagamento IS NULL AND UPPER(COALESCE(status,''))<>'OK'", (ref, fica)).fetchone()[0]
    if n and not r["salario_na_folha"]:
        return (f"A folha de {saida.month:02d}/{saida.year} já tem contas desta pessoa. Em Folha do mês, gere as contas de novo "
                "para tirar o que agora sai na rescisão.")
    return None


def salvar(con, d, rid=None):
    """Cria (rascunho) ou altera uma rescisão. Alterar uma confirmada recria as contas ainda não pagas."""
    with db.transacao_imediata(con):
        atual = _ler(con, rid) if rid else None
        if atual:
            d = {**atual, **{k: v for k, v in d.items() if k in ("data_saida", "motivo", "aviso", "salario_na_folha", "ferias_vencidas", "ajustes", "obs")},
                 "func_id": atual["func_id"]}
        f, r = _normalizar(con, d)
        if not atual and con.execute("SELECT 1 FROM rescisoes WHERE func_id=? AND status='rascunho'", (r["func_id"],)).fetchone():
            raise ValueError("Já existe uma rescisão em rascunho para este funcionário: abra a que está na lista.")
        dup = con.execute("SELECT id FROM rescisoes WHERE func_id=? AND data_saida=? AND id<>?", (r["func_id"], r["data_saida"], rid or 0)).fetchone()
        if dup:
            raise ValueError("Já existe uma rescisão deste funcionário com essa data de saída.")
        vals = (r["data_saida"], r["motivo"], r["aviso"], r["salario_na_folha"], r["ferias_vencidas"],
                json.dumps(r["ajustes"], ensure_ascii=False), r["obs"])
        if atual:
            con.execute("UPDATE rescisoes SET data_saida=?, motivo=?, aviso=?, salario_na_folha=?, ferias_vencidas=?, ajustes=?, obs=? WHERE id=?",
                        (*vals, atual["id"]))
            rid = atual["id"]
        else:
            rid = con.execute("INSERT INTO rescisoes (data_saida, motivo, aviso, salario_na_folha, ferias_vencidas, ajustes, obs, func_id, status, criado_em) "
                              "VALUES (?,?,?,?,?,?,?,?, 'rascunho', ?)", (*vals, r["func_id"], db.agora_txt())).lastrowid
        res = {"id": rid}
        if atual and atual["status"] == "confirmada":
            c = calcular(con, r, f)
            con.execute("UPDATE funcionarios SET desligamento=?, ativo=0 WHERE id=?", (r["data_saida"], r["func_id"]))
            res.update(_gerar_contas(con, rid, c["contas"]))
            res["aviso_folha"] = _aviso_folha(con, r)
    return res


def confirmar(con, rid):
    """Confirma: grava o desligamento, tira dos ativos e gera as contas em Custos."""
    with db.transacao_imediata(con):
        r = _ler(con, rid)
        if r["status"] == "confirmada":
            raise ValueError("Esta rescisão já está confirmada.")
        c = calcular(con, r)
        con.execute("UPDATE rescisoes SET status='confirmada', confirmado_em=? WHERE id=?", (db.agora_txt(), r["id"]))
        con.execute("UPDATE funcionarios SET desligamento=?, ativo=0 WHERE id=?", (r["data_saida"], r["func_id"]))
        res = _gerar_contas(con, r["id"], c["contas"])
        res.update({"id": r["id"], "liquido": c["liquido"], "aviso_folha": _aviso_folha(con, r)})
    return res


def desfazer(con, rid):
    """Volta para rascunho e apaga as contas ainda não pagas. Não reativa o funcionário (isso é no cadastro)."""
    with db.transacao_imediata(con):
        r = _ler(con, rid)
        if r["status"] != "confirmada":
            raise ValueError("Esta rescisão ainda não foi confirmada.")
        exist = _contas_existentes(con, r["id"])
        if any(x["travada"] for x in exist):
            raise ValueError("Há contas desta rescisão já pagas ou conciliadas: desfaça o pagamento em Custos antes.")
        for x in exist:
            con.execute("DELETE FROM custos WHERE id=?", (x["id"],))
        con.execute("UPDATE rescisoes SET status='rascunho', confirmado_em=NULL WHERE id=?", (r["id"],))
    return {"id": r["id"], "apagadas": len(exist)}


def excluir(con, rid):
    with db.transacao_imediata(con):
        r = _ler(con, rid)
        if r["status"] == "confirmada":
            raise ValueError("Rescisão confirmada não pode ser excluída: desfaça a confirmação antes.")
        con.execute("DELETE FROM rescisoes WHERE id=?", (r["id"],))


def saidas_no_mes(con, ano, mes):
    """{func_id: data de saída} das rescisões confirmadas no mês em que o salário do mês vai na rescisão
    (a folha do mês deixa de gerar as contas dessa pessoa, menos o adiantamento já vencido)."""
    ini, fim = f"{int(ano)}-{int(mes):02d}-01", f"{int(ano)}-{int(mes):02d}-31"
    return {r["func_id"]: r["data_saida"] for r in con.execute(
        "SELECT func_id, data_saida FROM rescisoes WHERE status='confirmada' AND COALESCE(salario_na_folha,0)=0 AND data_saida BETWEEN ? AND ?",
        (ini, fim))}
