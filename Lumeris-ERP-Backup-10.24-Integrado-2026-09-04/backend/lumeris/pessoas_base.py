"""Pessoas – peças comuns: tipos e áreas de funcionário, situações de presença, linhas da DRE de cada verba, feriados
padrão, campos do cadastro e os ajudantes de datas e da folha (dias do mês, vínculo no mês, próximo mês, regras da
jornada: diária ÷ 9 h, meio período 4 h, 220 h/mês, extra +50%).
Separado do pessoas.py em 16/11/2026 sem mudar comportamento; o pessoas.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import calendar
import datetime as dt

from .util import num, parse_date

TIPOS = ("CLT", "COOPERADO", "ESTAGIARIO", "TERCEIRIZADO")

AREAS = ("OBRA", "ADM", "COMERCIAL")

SITUACOES = {"P": "Presente", "M": "Meio período", "F": "Falta", "A": "Atestado", "FE": "Férias", "FO": "Folga"}

TRABALHO = ("P", "M")          # situações em que a pessoa trabalhou (contam horas, VT e custo na obra)

ESCRITORIO = "escritorio"


# linha da DRE do salário/pagamento por tipo e área
COD_SALARIO = {("CLT", "OBRA"): 26, ("CLT", "ADM"): 34, ("CLT", "COMERCIAL"): 30,
               ("COOPERADO", "OBRA"): 25, ("COOPERADO", "ADM"): 42, ("COOPERADO", "COMERCIAL"): 30}

COD_ESTAGIO, COD_BENEFICIOS, COD_FGTS, COD_INSS, COD_TAXA_COOP = 46, 43, 44, 45, 42

FERIADOS_PADRAO = [
    ("2026-01-01", "Confraternização Universal"), ("2026-02-16", "Carnaval"), ("2026-02-17", "Carnaval"),
    ("2026-04-03", "Sexta-feira Santa"), ("2026-04-21", "Tiradentes"), ("2026-05-01", "Dia do Trabalho"),
    ("2026-06-04", "Corpus Christi"), ("2026-08-15", "Aniversário de Sorocaba / N. Sra. da Ponte"),
    ("2026-09-07", "Independência"), ("2026-10-12", "Nossa Senhora Aparecida"), ("2026-11-02", "Finados"),
    ("2026-11-15", "Proclamação da República"), ("2026-11-20", "Consciência Negra"), ("2026-12-25", "Natal"),
    ("2027-01-01", "Confraternização Universal"), ("2027-02-08", "Carnaval"), ("2027-02-09", "Carnaval"),
    ("2027-03-26", "Sexta-feira Santa"), ("2027-04-21", "Tiradentes"), ("2027-05-01", "Dia do Trabalho"),
    ("2027-05-27", "Corpus Christi"), ("2027-08-15", "Aniversário de Sorocaba / N. Sra. da Ponte"),
    ("2027-09-07", "Independência"), ("2027-10-12", "Nossa Senhora Aparecida"), ("2027-11-02", "Finados"),
    ("2027-11-15", "Proclamação da República"), ("2027-11-20", "Consciência Negra"), ("2027-12-25", "Natal"),
]


def _r2(v):
    return round(v + 0.0, 2)


# ------------------------------------------------------------------ cadastros
CAMPOS_FUNC = {
    "nome": str, "funcao": str, "tipo": str, "area": str, "empresa": str, "admissao": "data", "desligamento": "data",
    "ativo": int, "ordem": int, "remuneracao_base": str, "salario": float, "vt_dia": float, "flash_valor": float,
    "flash_base": str, "adiantamento_pct": float, "taxa_coop_pct": float, "outros_beneficios": float, "obs": str,
    "diaria_obra": float, "va_mensal": float, "cpf": str, "nascimento": "data", "telefone": str, "cnh_categoria": str, "contato_emergencia": str,
    "rg": str, "endereco": str, "pis": str, "banco_pix": str, "escolaridade": str, "dependentes": str,
    "tam_camiseta": str, "tam_calca": str, "tam_botina": str, "cep": str,
}


# ------------------------------------------------------------------ calendário e presença
def _dias(ano, mes):
    return [dt.date(ano, mes, d) for d in range(1, calendar.monthrange(ano, mes)[1] + 1)]


def _vinculado(f, d):
    a, s = parse_date(f.get("admissao")), parse_date(f.get("desligamento"))
    return (a is None or d >= a) and (s is None or d <= s)


def desligado(f, ate) -> bool:
    """4/12/2026 (usuário): desligado nunca aparece em contas ou quadros, só na aba Desligados. Mesma regra da tela RH
    (Rh.jsx): inativo no cadastro ou com data de desligamento até `ate` (fim do mês olhado ou hoje)."""
    s = parse_date(f.get("desligamento"))
    return not f.get("ativo") or (s is not None and s <= ate)


def _no_mes(f, ano, mes):
    dias = _dias(ano, mes)
    return any(_vinculado(f, d) for d in dias)


# INSS do empregado 2026 (progressivo; conferido no centavo com os recibos da contabilidade de 10/2026)
INSS_FAIXAS_2026 = [(1621.00, 7.5), (2902.84, 9.0), (4354.27, 12.0), (8475.55, 14.0)]


def regras(p):
    """Jornada e adicional (Parâmetros › Regras da folha). CLT: horas extras 60% + reflexo no DSR (convenção, como no
    recibo da contabilidade); cooperados e diaristas seguem o adicional geral (50%). VT: desconto de 6% do salário."""
    import json
    try:
        faixas = [(float(a), float(b)) for a, b in json.loads(p.get("folha_inss_faixas") or "[]")] or INSS_FAIXAS_2026
    except (ValueError, TypeError):
        faixas = INSS_FAIXAS_2026
    # 4/12/2026 (usuário): a MESMA regra para todos os vínculos — hora = salário ÷ 220; extra em dia útil e sábado +50%,
    # domingo e feriado +100% (planilha da empresa). O recibo da contabilidade de 10/2026 paga a extra do CLT a 60%
    # (convenção): "folha_adicional_extra_clt_pct" vazio = igual ao geral; preenchido vale só para a extra do CLT.
    ad = (num(p.get("folha_adicional_extra_pct")) or 50.0) / 100
    ad_clt = num(p.get("folha_adicional_extra_clt_pct")) / 100 if p.get("folha_adicional_extra_clt_pct") not in (None, "") else ad
    return {"jornada": num(p.get("folha_jornada_horas")) or 8.0, "meio": num(p.get("folha_meio_periodo_horas")) or 4.0,
            "horas_mes": num(p.get("folha_horas_mes")) or 220.0, "adicional": ad, "adicional_clt": ad_clt,
            "adicional_100": (num(p.get("folha_adicional_domingo_pct")) or 100.0) / 100,
            "vt_desconto": (num(p.get("folha_vt_desconto_pct")) if p.get("folha_vt_desconto_pct") not in (None, "") else 6.0) / 100,
            "contribuicao": (num(p.get("folha_contribuicao_pct")) if p.get("folha_contribuicao_pct") not in (None, "") else 1.0) / 100,
            "inss_faixas": faixas,
            # atraso / saída antecipada (2/12/2026): até X minutos no dia não desconta; passou, desconta o tempo todo
            # (CLT art. 58 §1º: 5 min por marcação, máx. 10 no dia)
            "tolerancia_atraso": num(p.get("folha_tolerancia_atraso_min")) if p.get("folha_tolerancia_atraso_min") not in (None, "") else 10.0}


def atraso_horas(minutos, rg):
    """Horas descontadas de um dia pelo atraso/saída antecipada marcado (em minutos), já com a tolerância."""
    m = num(minutos)
    return 0.0 if m <= rg["tolerancia_atraso"] else round(m / 60, 4)


def inss_empregado(base, faixas=None):
    """INSS descontado do empregado pela tabela progressiva (teto na última faixa). Cada faixa com os centavos
    truncados, como a contabilidade calcula (confere no centavo com os recibos de 10/2026)."""
    import math
    total, ant = 0.0, 0.0
    for lim, pct in faixas or INSS_FAIXAS_2026:
        if base <= ant:
            break
        total += math.floor(round((min(base, lim) - ant) * pct, 6)) / 100
        ant = lim
    return round(total, 2)


# IRRF 2026 (Lei 15.270/2025): tabela progressiva mensal + redução (até R$ 5.000 zera; de 5.000,01 a 7.350 reduz
# R$ 978,62 − 0,133145 × rendimento). Desconto simplificado mensal R$ 607,20 no lugar das deduções, se for maior.
IRRF_FAIXAS_2026 = [(2428.80, 0.0, 0.0), (2826.65, 7.5, 182.16), (3751.05, 15.0, 394.16), (4664.68, 22.5, 675.49), (None, 27.5, 908.73)]
IRRF_DEPENDENTE, IRRF_SIMPLIFICADO = 189.59, 607.20


def irrf_mensal(rendimento, inss, dependentes=0, pensao=0.0):
    """IR retido no mês sobre o rendimento tributável (salário bruto), como a folha faz em 2026."""
    rendimento = max(num(rendimento), 0.0)
    deducoes = max(num(inss) + IRRF_DEPENDENTE * int(dependentes or 0) + num(pensao), IRRF_SIMPLIFICADO)
    base = max(rendimento - deducoes, 0.0)
    imposto = 0.0
    for lim, pct, ded in IRRF_FAIXAS_2026:
        if lim is None or base <= lim:
            imposto = max(base * pct / 100 - ded, 0.0)
            break
    if rendimento <= 5000.0:
        reducao = imposto
    elif rendimento <= 7350.0:
        reducao = max(978.62 - 0.133145 * rendimento, 0.0)
    else:
        reducao = 0.0
    return round(max(imposto - min(reducao, imposto), 0.0), 2)


def _prox(ano, mes):
    return (ano + 1, 1) if mes == 12 else (ano, mes + 1)
