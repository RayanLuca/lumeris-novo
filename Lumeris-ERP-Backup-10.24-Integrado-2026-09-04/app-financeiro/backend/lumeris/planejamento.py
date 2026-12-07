"""Fluxo de caixa de planejamento (26/11/2026; custos variáveis em 30/11/2026, versão 3.124.0): quanto dinheiro é
preciso ter em caixa e quanto é preciso vender para manter o caixa saudável no mês seguinte (ou nos 3 seguintes).

Não é o fluxo do bloco Banco (que mostra o que entrou, saiu e está lançado). Aqui a conta é de planejamento:

  saldo previsto no início   = saldo das contas hoje + a receber até o fim deste mês − a pagar até o fim deste mês
                               (inclui as contas a pagar vencidas; as a receber vencidas ficam fora, por prudência)
  saídas de cada mês         = cinco grupos, cada um pelo maior entre a estimativa e o que já está lançado:
      1 custos fixos             média dos últimos 3 meses fechados (natureza Fixo na DRE)
      2 recorrentes variáveis    média dos últimos 3 meses fechados das linhas de veículos/combustível, tarifas,
                                 EPI, rescisões e outras despesas operacionais (lançamentos de uma vez só entram diluídos
                                 na média da linha)
      3 parcelamentos            parcelas do modelo do mês (Banco › Configurações › Modelo do mês) até a última
      4 impostos do faturamento  ISS + PIS/COFINS (Lucro Real) ou DAS (Simples) das notas que vão sair: projetos a iniciar,
                                 em andamento ou atrasados (nota prevista para o início + 45 dias), boletos da manutenção
                                 preventiva e notas já emitidas neste mês; o imposto é pago no mês seguinte ao da nota
      5 custos das vendas já fechadas  kit, mão de obra terceirizada, material, ART e comissão dos projetos ainda não
                                 executados: % de custo dos projetos já executados × venda − o que já está no cadastro
      + as demais contas a pagar já lançadas para o período (fora dos cinco grupos)
  entradas já contratadas    = parcelas a receber dos projetos com data no período
  reserva                    = N meses de (custos fixos + recorrentes variáveis), N = 1, 3 ou 6
  caixa necessário           = saídas − entradas contratadas + reserva
  falta                      = caixa necessário − saldo previsto no início
  venda necessária           = falta ÷ (parte de cada R$ 1 vendido que vira caixa dentro do período)
      parte que vira caixa   = recebido no período (histórico de recebimento das vendas) × margem de contribuição
      margem de contribuição = 1 − % de custo dos projetos executados − % de impostos sobre a venda
                               (sem projetos executados suficientes, vale a margem da DRE)

Ponto de equilíbrio ((fixos + recorrentes) ÷ margem) aparece só para comparação: ele diz quanto vender para não ter
prejuízo no mês, e não olha para o saldo, para o que já está a receber nem para o prazo em que a venda vira dinheiro.
"""
from __future__ import annotations

import datetime as dt
import re

from . import contas, db, dre, projetos
from .util import EMPRESAS, num, parse_date

PADRAO_CONVERSAO = (0.30, 0.60, 0.80)      # sem histórico: % da venda recebida no mês da venda, até o 2º e até o 3º mês
JANELA = 3                                 # meses fechados usados nas médias (30/11/2026: "use esses últimos 3")
EXECUCAO_DIAS = 45                         # prazo médio do início do projeto até a execução (e a nota)
RESERVA_EM_MESES = 12                      # a reserva de segurança é formada aos poucos, em 12 meses de venda
META_PADRAO = 500000.0                    # meta de vendas do mês, quando o parâmetro está vazio

# linhas da DRE de cada grupo (natureza Fixo = grupo 1)
RECORRENTES = {23: "Veículos, combustível e ferramentas de obra", 24: "Garantia e pós-venda", 50: "Outras despesas operacionais",
               56: "Juros sobre empréstimos e financiamentos", 57: "Tarifas bancárias e IOF", 59: "Custo de antecipação de recebíveis",
               62: "EPI e segurança do trabalho", 65: "Rescisões trabalhistas"}
IMPOSTOS = {7, 8, 9, 10, 13, 66, 67}
VENDA = {14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 31}
PENDENTE = ("A INICIAR", "EM ANDAMENTO", "ATRASADO")
EXECUTADO = ("EXECUTADO", "FINALIZADO")
PADRAO_CUSTO = {"instalacao": 0.65, "manutencao": 0.35}     # sem projetos executados para medir
PADRAO_IMPOSTO = 0.10


def _ym(d: dt.date) -> tuple[int, int]:
    return d.year, d.month


def _soma_mes(a: int, m: int, k: int) -> tuple[int, int]:
    t = a * 12 + (m - 1) + k
    return t // 12, t % 12 + 1


def _dif_meses(a: tuple[int, int], b: tuple[int, int]) -> int:
    return (b[0] - a[0]) * 12 + (b[1] - a[1])


def _txt_ym(ym) -> str:
    return f"{ym[0]}-{ym[1]:02d}"


def _chave_parcela(desc) -> str:
    """Descrição sem números de parcela: "Pagamento 03 x 16 Marcelo" e "Pagamento 04 x 16 Marcelo" viram a mesma."""
    s = re.sub(r"[\d/]+", " ", str(desc or "").lower())
    s = re.sub(r"\bx\b", " ", s)
    return " ".join(s.split())


def conversao(con, hoje: dt.date, visao: str = "TOTAL") -> dict:
    """Do histórico: de cada R$ 1 vendido (projeto pela data de início), quanto entrou no caixa no mesmo mês, até o mês
    seguinte e até 2 meses depois. Usa só os projetos cujo prazo já passou inteiro."""
    p = {r["chave"]: r["valor"] for r in con.execute("SELECT chave, valor FROM params")}
    padrao = dre.norm_empresa(p.get("empresa_conta_azul"), "ILUMINAR")
    receb = {}
    for b in con.execute("SELECT origem, ref, baixa_data, COALESCE(baixa_valor, valor) v FROM contas_parcelas WHERE baixa_data IS NOT NULL"):
        d = parse_date(b["baixa_data"])
        if d:
            receb.setdefault((b["origem"], str(b["ref"])), []).append((_ym(d), num(b["v"])))
    venda = [0.0, 0.0, 0.0]
    recebido = [0.0, 0.0, 0.0]
    n = [0, 0, 0]
    atual = _ym(hoje)
    for tab, campo in (("instalacao", "inicio"), ("manutencao", "data")):
        for r in con.execute(f"SELECT id, {campo} d, venda_valor, empresa FROM {tab}"):
            d, v = parse_date(r["d"]), num(r["venda_valor"])
            if not d or v <= 0:
                continue
            if visao != "TOTAL" and dre.norm_empresa(r["empresa"], padrao) != visao:
                continue
            ini = _ym(d)
            for k in range(3):
                if _dif_meses(ini, atual) <= k:          # o prazo ainda não terminou: não entra nesta estatística
                    continue
                venda[k] += v
                n[k] += 1
                recebido[k] += sum(x for ym, x in receb.get((tab, str(r["id"])), []) if 0 <= _dif_meses(ini, ym) <= k)
    fr = []
    for k in range(3):
        fr.append(min(1.0, recebido[k] / venda[k]) if venda[k] > 0 and n[k] >= 3 else None)
    estimado = [f is None for f in fr]
    fr = [f if f is not None else PADRAO_CONVERSAO[k] for k, f in enumerate(fr)]
    for k in (1, 2):                                       # acumulado nunca é menor que o do prazo anterior
        fr[k] = max(fr[k], fr[k - 1])
    return {"mes0": round(fr[0], 4), "ate_mes1": round(fr[1], 4), "ate_mes2": round(fr[2], 4),
            "projetos": n, "estimado": estimado, "vendido": [round(v, 2) for v in venda], "recebido": [round(v, 2) for v in recebido]}


def historico_dre(con, hoje: dt.date, visao: str = "TOTAL") -> dict:
    """Média mensal dos custos fixos (últimos 3 meses fechados com custo fixo lançado) e margem de contribuição da DRE
    (usada só quando não há projetos executados para medir a margem)."""
    loaded = dre.load_all(con)
    meses_fix, rb, varded = [], 0.0, 0.0
    detalhe = []
    for ano in sorted({hoje.year - 1, hoje.year}):
        d = dre.compute(con, visao, ano, loaded=loaded)
        S = d["series"]
        for m in range(12):
            if (ano, m + 1) >= _ym(hoje):
                break
            fixos, receita = S["fixos"][m], S["rb"][m]
            if not fixos and not receita:
                continue
            meses_fix.append(fixos)
            detalhe.append({"mes": f"{ano}-{m + 1:02d}", "fixos": round(fixos, 2), "receita": round(receita, 2),
                            "variaveis": round(S["variaveis"][m] + S["ded"][m], 2), "_vd": S["ded"][m] + S["variaveis"][m]})
    # a média dos fixos começa no 1º mês em que eles foram lançados (meses antigos sem custo fixo puxariam a média para baixo;
    # lançamentos soltos de poucos reais não contam: só meses com pelo menos 20% do maior) e usa os últimos 3 desses meses
    teto = max(meses_fix) if meses_fix else 0.0
    ini = next((i for i, f in enumerate(meses_fix) if f > 0 and f >= 0.2 * teto), len(meses_fix))
    usados_idx = list(range(ini, len(meses_fix)))[-JANELA:]
    for i, dd in enumerate(detalhe):
        dd["usado_fixos"] = i in usados_idx
        if dd["usado_fixos"]:                              # a margem da DRE usa os mesmos meses
            rb += dd["receita"]
            varded += dd["_vd"]
        dd.pop("_vd")
    usados = [meses_fix[i] for i in usados_idx]
    fixos_medio = sum(usados) / len(usados) if usados else 0.0
    margem = (1 - varded / rb) if rb > 0 else None
    return {"fixos_medio": round(fixos_medio, 2), "margem": None if margem is None else round(margem, 4),
            "meses": len(meses_fix), "meses_fixos": len(usados), "detalhe": detalhe}


def _modelo_parcelas(con, natureza) -> list[dict]:
    """Parcelamentos do modelo do mês: linha com parcela "n/N" e mês de referência, fora dos custos fixos."""
    out = []
    for r in con.execute("SELECT * FROM custos_modelo WHERE COALESCE(ativo, 1)=1"):
        r = dict(r)
        m = re.match(r"^\s*(\d+)\s*/\s*(\d+)\s*$", str(r.get("parcela") or ""))
        ref = parse_date(str(r.get("parcela_ref") or "") + "-01") if r.get("parcela_ref") else None
        if not m or not ref or natureza.get(r.get("codigo")) == "Fixo":
            continue
        out.append({**r, "n": int(m.group(1)), "total": int(m.group(2)), "ref": _ym(ref), "chave": _chave_parcela(r.get("descricao"))})
    return out


def recorrentes(con, hoje: dt.date, visao: str, padrao: str, chaves_parcela: set) -> dict:
    """Média dos últimos 3 meses fechados com lançamentos em Custos, nas linhas recorrentes variáveis, sem as parcelas
    de parcelamento (meses antes do início dos lançamentos não puxam a média para baixo)."""
    com_dados = {(int(r[0] or 0), int(r[1] or 0)) for r in con.execute("SELECT DISTINCT ano, mes FROM custos WHERE valor > 0")}
    fechados = [_soma_mes(hoje.year, hoje.month, -k) for k in range(1, 13)]
    meses = sorted([ym for ym in fechados if ym in com_dados][:JANELA])
    if not meses:
        return {"meses": [], "linhas": [], "total": [], "media": 0.0}
    por = {c: [0.0] * len(meses) for c in RECORRENTES}
    idx = {ym: i for i, ym in enumerate(meses)}
    for r in con.execute("SELECT ano, mes, codigo, descricao, empresa, valor, status FROM custos"):
        i = idx.get((int(r["ano"] or 0), int(r["mes"] or 0)))
        if i is None or r["codigo"] not in RECORRENTES or num(r["valor"]) <= 0:
            continue
        if str(r["status"] or "").strip().upper() == "PAUSADO" or _chave_parcela(r["descricao"]) in chaves_parcela:
            continue
        if visao != "TOTAL" and dre.norm_empresa(r["empresa"], padrao) != visao:
            continue
        por[r["codigo"]][i] += num(r["valor"])
    linhas = [{"codigo": c, "nome": RECORRENTES[c], "valores": [round(v, 2) for v in vals], "media": round(sum(vals) / len(meses), 2)}
              for c, vals in por.items() if any(vals)]
    total = [round(sum(l["valores"][i] for l in linhas), 2) for i in range(len(meses))]
    return {"meses": [_txt_ym(ym) for ym in meses], "linhas": linhas, "total": total,
            "media": round(sum(total) / len(meses), 2)}


def _custo_cadastrado(tab, r, p, estimar_comissao=False) -> float:
    """Custos do projeto que saem do caixa da empresa (a equipe própria já está na folha, nos custos fixos)."""
    inst = num(r.get("instalacao")) if dre.tem_terceiro(r.get("equipe")) else 0.0
    c = inst + num(r.get("material")) + num(r.get("material_externo")) + num(r.get("art"))
    if tab == "instalacao":
        c += num(r.get("compra_kit")) - num(r.get("repasse_valor"))
        c += projetos.comissao_efetiva(r, p) if estimar_comissao else num(r.get("comissao"))
    elif estimar_comissao:                    # 2/12/2026: com as regras comerciais a manutenção também paga comissão
        c += projetos.comissao_efetiva(r, p, tab)
    return c


def _imposto_nota(tab, r, p) -> tuple[float, float]:
    """(base, imposto) da nota do cadastro como se ela fosse emitida: ISS + PIS/COFINS, ou DAS no Simples."""
    imp = projetos.impostos(tab, {**r, "status_nf": "EMITIDA", "status": "PAGO"}, p)
    return imp["base"], imp["iss"] + imp["venda"] + num(imp.get("icms"))


def projetos_vendidos(con, p, hoje: dt.date, visao: str, ini_periodo: dt.date) -> dict:
    """Percentuais de custo e de imposto dos projetos executados no último ano e o que falta pagar dos projetos já
    vendidos e ainda não executados (com o mês em que o custo e o imposto saem)."""
    um_ano = hoje - dt.timedelta(days=365)
    tabs = {"instalacao": ("inicio", "status_projeto"), "manutencao": ("data", "status_fin")}
    medidas = {}
    linhas = {}
    for tab, (campo_d, campo_s) in tabs.items():
        rows = [dict(r) for r in con.execute(f"SELECT * FROM {tab}")]
        linhas[tab] = rows
        venda = custo = kit = imposto = 0.0
        n = 0
        for r in rows:
            d, v = parse_date(r.get(campo_d)), num(r.get("venda_valor"))
            st = str(r.get(campo_s) or "").strip().upper()
            if not d or d < um_ano or v <= 0 or not st.startswith(EXECUTADO):
                continue
            if tab == "instalacao" and num(r.get("compra_kit")) <= 0:
                continue                                  # sem o kit lançado o custo do projeto está incompleto
            if visao != "TOTAL" and dre.empresa_do(r, p) != visao:
                continue
            venda += v
            custo += _custo_cadastrado(tab, r, p, estimar_comissao=True)
            kit += num(r.get("compra_kit"))
            imposto += _imposto_nota(tab, r, p)[1]
            n += 1
        ok = n >= 3 and venda > 0
        medidas[tab] = {"projetos": n, "venda": round(venda, 2), "custo": round(custo, 2),
                        "pct_custo": round(custo / venda, 4) if ok else PADRAO_CUSTO[tab],
                        "pct_kit": round(kit / venda, 4) if ok else (0.5 if tab == "instalacao" else 0.0),
                        "pct_imposto": round(imposto / venda, 4) if ok else PADRAO_IMPOSTO, "estimado": not ok}

    pendentes = []
    for tab, (campo_d, campo_s) in tabs.items():
        med = medidas[tab]
        for r in linhas[tab]:
            st = str(r.get(campo_s) or "").strip().upper()
            v = num(r.get("venda_valor"))
            if v <= 0 or not st.startswith(PENDENTE) or projetos.nf_emitida(tab, r):
                continue
            emp = dre.empresa_do(r, p)
            if visao != "TOTAL" and emp != visao:
                continue
            d = parse_date(r.get(campo_d)) or hoje
            execucao = max(d + dt.timedelta(days=EXECUCAO_DIAS), hoje)
            cadastrado = _custo_cadastrado(tab, r, p)
            estimado = v * med["pct_custo"]
            r_nota = dict(r)
            if tab == "instalacao" and num(r.get("compra_kit")) <= 0 and r.get("valor_nf") in (None, ""):
                r_nota["compra_kit"] = v * med["pct_kit"]            # nota = venda − kit: sem o kit, estima o kit
            base, imposto = _imposto_nota(tab, r_nota, p)
            pendentes.append({
                "tab": tab, "id": r.get("id"), "projeto": r.get("id_projeto"), "cliente": r.get("cliente"), "empresa": emp,
                "status": st, "inicio": d.isoformat(), "venda": round(v, 2), "execucao": execucao.isoformat(),
                "custo_estimado": round(estimado, 2), "custo_cadastrado": round(cadastrado, 2),
                "custo_falta": round(max(0.0, estimado - cadastrado), 2),
                "mes_custo": _txt_ym(max(_ym(execucao), _ym(ini_periodo))),
                "base_nota": round(base, 2), "imposto": round(imposto, 2),
                "mes_imposto": _txt_ym(_soma_mes(execucao.year, execucao.month, 1))})
    pendentes.sort(key=lambda x: (x["execucao"], x["projeto"] or ""))
    return {"medidas": medidas, "pendentes": pendentes}


def impostos_previstos(con, p, hoje: dt.date, visao: str, pendentes: list, periodo: list) -> dict:
    """Imposto de cada mês do período = o das notas do mês anterior: projetos pendentes (nota prevista), boletos da
    manutenção preventiva e projetos com nota emitida neste mês (pela entrega técnica)."""
    por = {ym: [] for ym in periodo}
    alvo = {_txt_ym(ym): ym for ym in periodo}
    for x in pendentes:
        ym = alvo.get(x["mes_imposto"])
        if ym and x["imposto"]:
            por[ym].append({"data": x["execucao"], "descricao": f'{x["projeto"] or ""} · {x["cliente"] or ""}',
                            "regra": "nota prevista (início + 45 dias)", "empresa": x["empresa"], "base": x["base_nota"], "valor": x["imposto"]})
    for r in con.execute("SELECT * FROM continua"):
        r = dict(r)
        d = parse_date(r.get("vencimento"))
        if not d or _ym(d) < _ym(hoje) or num(r.get("venda_valor")) <= 0:
            continue
        ym = _soma_mes(d.year, d.month, 1)
        if ym not in por:
            continue
        emp = dre.empresa_do(r, p, "continua")
        if visao != "TOTAL" and emp != visao:
            continue
        base, imp = _imposto_nota("continua", r, p)
        if imp:
            por[ym].append({"data": d.isoformat(), "descricao": f'{r.get("id_contrato") or ""} · {r.get("cliente") or ""}',
                            "regra": "boleto da manutenção preventiva", "empresa": emp, "base": round(base, 2), "valor": round(imp, 2)})
    seguinte = _soma_mes(hoje.year, hoje.month, 1)
    if seguinte in por:                                    # notas já emitidas neste mês: imposto sai no mês que vem
        for tab in ("instalacao", "manutencao"):
            for r in con.execute(f"SELECT * FROM {tab}"):
                r = dict(r)
                d = parse_date(r.get("data_conclusao"))
                if not d or _ym(d) != _ym(hoje) or not projetos.nf_emitida(tab, r):
                    continue
                emp = dre.empresa_do(r, p)
                if visao != "TOTAL" and emp != visao:
                    continue
                imp = projetos.impostos(tab, r, p)
                v = imp["iss"] + imp["venda"] + num(imp.get("icms"))
                if v:
                    por[seguinte].append({"data": d.isoformat(), "descricao": f'{r.get("id_projeto") or ""} · {r.get("cliente") or ""}',
                                          "regra": "nota emitida neste mês", "empresa": emp, "base": round(imp["base"], 2), "valor": round(v, 2)})
    return por


def _ultimo_dia_mes_anterior(d: dt.date) -> dt.date:
    return d.replace(day=1) - dt.timedelta(days=1)


def relatorio(con, visao: str = "TOTAL", horizonte: int = 1, reserva_meses: int | None = None, data: str | None = None,
              mes_base: str | None = None, hoje: dt.date | None = None) -> dict:
    """O que a tela pede (1º/12/2026, pedido do usuário):
    - data de referência: o relatório calculado como estava naquele dia (ex.: 30/11 mostra o plano de dezembro);
    - horizonte 0 = "Mês atual": o mês da data com os números do dia e, ao lado, o que o plano previa no último dia do
      mês anterior (previsto × atual)."""
    hoje_real = hoje or dt.date.today()
    ref = parse_date(data) if data else None
    if ref is None or ref > hoje_real:
        ref = hoje_real
    if int(horizonte or 0) == 0:
        r = calcular(con, visao, 1, reserva_meses, hoje=ref, mes_base=_txt_ym(_ym(ref)))
        r["horizonte"] = 0
        antes = _ultimo_dia_mes_anterior(ref)
        p = calcular(con, visao, 1, r["reserva_meses"], hoje=antes, mes_base=_txt_ym(_ym(ref)))
        campos = ("saldo_inicio", "saidas", "entradas_contratadas", "reserva", "caixa_necessario", "falta", "venda_necessaria_mes")
        grupos = ("fixos_usados", "recorrentes_usados", "parcelas", "impostos_usados", "vendas_usadas", "outras_saidas")
        r["previsto"] = {"data": antes.isoformat(), **{k: p.get(k) for k in campos},
                         **{k: p["meses"][0][k] for k in grupos},
                         "alvo_com_reserva_mes": p["vendas_por_grupo"].get("alvo_com_reserva_mes")}
    else:
        r = calcular(con, visao, horizonte, reserva_meses, hoje=ref, mes_base=mes_base)
    r["data_referencia"] = ref.isoformat()
    r["hoje_real"] = hoje_real.isoformat()
    return r


def calcular(con, visao: str = "TOTAL", horizonte: int = 1, reserva_meses: int | None = None, hoje: dt.date | None = None,
             mes_base: str | None = None) -> dict:
    from . import banco_relatorios as br
    hoje = hoje or dt.date.today()
    visao = (visao or "TOTAL").upper()
    if visao not in ("TOTAL",) + EMPRESAS:
        raise ValueError("Empresa inválida.")
    horizonte = 3 if int(horizonte or 1) >= 3 else 1
    if reserva_meses is None:
        r = con.execute("SELECT valor FROM params WHERE chave='fluxo_reserva_meses'").fetchone()
        reserva_meses = int(num(r[0]) if r else 1) or 1
    reserva_meses = int(reserva_meses) if int(reserva_meses) in (1, 3, 6) else 1
    base = parse_date((mes_base or "") + "-01") if mes_base else None
    a, m = _ym(base) if base else _soma_mes(hoje.year, hoje.month, 1)
    periodo = [_soma_mes(a, m, k) for k in range(horizonte)]
    ini_periodo = dt.date(a, m, 1)
    p = db.get_params(con)
    padrao = dre.norm_empresa(p.get("empresa_conta_azul"), "ILUMINAR")

    natureza = {c["codigo"]: c["natureza"] for c in con.execute("SELECT codigo, natureza FROM plano_contas")}
    modelo = _modelo_parcelas(con, natureza)
    chaves_parcela = {x["chave"] for x in modelo}
    custo_info = {str(r["id"]): (r["modelo_id"], _chave_parcela(r["descricao"]))
                  for r in con.execute("SELECT id, modelo_id, descricao FROM custos")}
    titulos = contas.itens(con, hoje)["itens"]
    # 30/11/2026: só contas correntes; aplicações (investimentos) ficam fora da conta, só aparecem na origem
    contas_fin = con.execute("SELECT * FROM contas_fin ORDER BY ordem, id").fetchall()
    correntes = {c["id"] for c in contas_fin if str(c["tipo"] or "").strip().lower().startswith("conta corrente")} or {-1}
    # 30/11/2026: saldo de cada conta corrente = o último informado pela API do banco (+ o que entrou e saiu depois dele);
    # sem API, o mesmo saldo da conciliação bancária (saldo inicial + extratos + baixas sem extrato)
    amanha = (hoje + dt.timedelta(days=1)).isoformat()
    baixas = br.baixas_sem_extrato(con)

    def saldo_conta(c):
        sb = con.execute("SELECT data, saldo, consultado_em FROM banco_saldo WHERE conta_id=? AND data<=? ORDER BY data DESC LIMIT 1",
                         (c["id"], hoje.isoformat())).fetchone()
        if not sb:
            return br._saldo_antes(con, {c["id"]}, None, amanha, baixas), "conciliação", None
        depois = con.execute("SELECT COALESCE(SUM(valor),0) FROM extrato_mov WHERE conta_id=? AND data>? AND data<?",
                             (c["id"], sb["data"], amanha)).fetchone()[0]
        depois += sum(b["valor"] for b in baixas if b["conta_id"] == c["id"] and sb["data"] < b["data"] < amanha)
        return round(num(sb["saldo"]) + depois, 2), "banco", sb["data"]

    saldos = {c["id"]: saldo_conta(c) for c in contas_fin if visao == "TOTAL" or c["empresa"] == visao}
    saldo_hoje = round(sum(v[0] for k, v in saldos.items() if k in correntes), 2)

    ate_inicio = {"receber": 0.0, "pagar": 0.0, "pagar_vencido": 0.0}
    receber_vencido = 0.0
    # 26/11/2026: o que forma cada linha da conta (a tela abre a lista ao clicar na linha)
    origem = {"receber_mes": [], "pagar_mes": [], "receber_vencido": []}
    GRUPOS = ("fixo", "recorrente", "parcela", "imposto", "venda", "outras")
    por_mes = {ym: {"receber": 0.0, "lanc": {g: 0.0 for g in GRUPOS}, "parcelas_lancadas": set(),
                    "itens_receber": [], "itens_pagar": []} for ym in periodo}
    for t in titulos:
        if t.get("sem_valor") or t.get("historico"):
            continue
        if t["status"] == "Baixado":
            # data de referência no passado: o que foi pago/recebido DEPOIS dela ainda estava em aberto naquele dia
            bx = parse_date(t.get("baixa_data"))
            if not (bx and bx > hoje):
                continue
        if visao != "TOTAL" and t.get("empresa") != visao:
            continue
        d = parse_date(t.get("data_efetiva"))
        v = num(t.get("valor"))
        if not d or not v:
            continue
        rec = t["tipo"] == "receber"
        it = {"data": d.isoformat(), "descricao": t.get("descricao"), "cliente": t.get("cliente"), "valor": round(v, 2),
              "status": t.get("status"), "origem": t.get("origem"), "empresa": t.get("empresa")}
        if d < ini_periodo:                     # até o fim deste mês: muda o saldo com que o período começa
            if t["status"] == "Vencido" or d < hoje:
                if rec:
                    receber_vencido += v        # atrasado: fica fora da conta (prudência), só aparece na tela
                    origem["receber_vencido"].append(it)
                else:
                    ate_inicio["pagar_vencido"] += v
                    origem["pagar_mes"].append({**it, "vencido": True})
            else:
                ate_inicio["receber" if rec else "pagar"] += v
                origem["receber_mes" if rec else "pagar_mes"].append(it)
            continue
        x = por_mes.get(_ym(d))
        if x is None:
            continue
        item = {"data": d.isoformat(), "descricao": t.get("descricao"), "cliente": t.get("cliente"), "valor": round(v, 2),
                "origem": t.get("origem"), "ref": t.get("ref"), "empresa": t.get("empresa")}
        if rec:
            x["receber"] += v
            x["itens_receber"].append(item)
            continue
        cod = t.get("codigo")                    # linha da DRE (t["cod"] é o código do título, C0001)
        mid, chave = custo_info.get(str(t.get("ref")), (None, None)) if t.get("origem") == "custo" else (None, None)
        parcela = next((pm for pm in modelo if (mid and mid == pm["id"]) or (chave and chave == pm["chave"])), None)
        if parcela:
            g = "parcela"
            x["parcelas_lancadas"].add(parcela["id"])
        elif natureza.get(cod) == "Fixo":
            g = "fixo"
        elif cod in RECORRENTES:
            g = "recorrente"
        elif cod in IMPOSTOS:
            g = "imposto"
        elif cod in VENDA:
            g = "venda"
        else:
            g = "outras"
        x["lanc"][g] += v
        x["itens_pagar"].append({**item, "grupo": g, "fixo": g == "fixo"})

    saldo_inicio = saldo_hoje + ate_inicio["receber"] - ate_inicio["pagar"] - ate_inicio["pagar_vencido"]
    todas = [{"descricao": c["nome"], "empresa": c["empresa"], "tipo": c["tipo"], "valor": saldos[c["id"]][0],
              "fonte": saldos[c["id"]][1], "data_banco": saldos[c["id"]][2],
              "saldo_inicial": round(num(c["saldo_inicial"]), 2), "corrente": c["id"] in correntes}
             for c in contas_fin if c["id"] in saldos]
    todas = [x for x in todas if x["valor"] or x["saldo_inicial"]]
    origem["saldo"] = [x for x in todas if x["corrente"]]
    origem["saldo_fora"] = [x for x in todas if not x["corrente"]]       # aplicações e caixa físico: fora da conta
    for k in ("receber_mes", "pagar_mes", "receber_vencido"):
        origem[k].sort(key=lambda i: i["data"])
    hist = historico_dre(con, hoje, visao)
    conv = conversao(con, hoje, visao)
    rec_hist = recorrentes(con, hoje, visao, padrao, chaves_parcela)
    vendidos = projetos_vendidos(con, p, hoje, visao, ini_periodo)
    imp_prev = impostos_previstos(con, p, hoje, visao, vendidos["pendentes"], periodo)
    fixos_medio, rec_medio = hist["fixos_medio"], rec_hist["media"]

    # parcelas do modelo projetadas (valor = o último lançado em Custos para aquela linha do modelo)
    ultimo = {}
    for r in con.execute("SELECT ano, mes, modelo_id, descricao, valor FROM custos WHERE valor > 0 ORDER BY ano, mes, id"):
        ch = _chave_parcela(r["descricao"])
        for pm in modelo:
            if (r["modelo_id"] and r["modelo_id"] == pm["id"]) or ch == pm["chave"]:
                ultimo[pm["id"]] = num(r["valor"])

    meses = []
    for ym in periodo:
        x = por_mes[ym]
        L = x["lanc"]
        parcelas = []
        for pm in modelo:
            if visao != "TOTAL" and dre.norm_empresa(pm.get("empresa"), padrao) != visao:
                continue
            n = pm["n"] + _dif_meses(pm["ref"], ym)
            if n < 1 or n > pm["total"] or pm["id"] in x["parcelas_lancadas"] or not ultimo.get(pm["id"]):
                continue
            parcelas.append({"data": f"{_txt_ym(ym)}-{int(num(pm.get('dia')) or 1):02d}", "descricao": f'{pm["descricao"]} · parcela {n} de {pm["total"]}',
                             "empresa": dre.norm_empresa(pm.get("empresa"), padrao), "valor": round(ultimo[pm["id"]], 2)})
        parcelas_proj = sum(i["valor"] for i in parcelas)
        venda_itens = [{"data": v["execucao"], "descricao": f'{v["projeto"] or ""} · {v["cliente"] or ""}', "empresa": v["empresa"],
                        "valor": v["custo_falta"]} for v in vendidos["pendentes"] if v["mes_custo"] == _txt_ym(ym) and v["custo_falta"]]
        venda_est = sum(i["valor"] for i in venda_itens)
        imp_est = sum(i["valor"] for i in imp_prev[ym])
        g = {"fixos": max(L["fixo"], fixos_medio), "recorrentes": max(L["recorrente"], rec_medio),
             "parcelas": L["parcela"] + parcelas_proj, "impostos": max(L["imposto"], imp_est),
             "vendas_fechadas": max(L["venda"], venda_est), "outras": L["outras"]}
        saidas = sum(g.values())
        meses.append({"mes": _txt_ym(ym),
                      "fixos_lancados": round(L["fixo"], 2), "fixos_usados": round(g["fixos"], 2),
                      "recorrentes_lancados": round(L["recorrente"], 2), "recorrentes_usados": round(g["recorrentes"], 2),
                      "parcelas_lancadas": round(L["parcela"], 2), "parcelas_projetadas": round(parcelas_proj, 2), "parcelas": round(g["parcelas"], 2),
                      "impostos_lancados": round(L["imposto"], 2), "impostos_estimados": round(imp_est, 2), "impostos_usados": round(g["impostos"], 2),
                      "vendas_lancadas": round(L["venda"], 2), "vendas_estimadas": round(venda_est, 2), "vendas_usadas": round(g["vendas_fechadas"], 2),
                      "outras_saidas": round(g["outras"], 2), "saidas": round(saidas, 2), "entradas_contratadas": round(x["receber"], 2),
                      "itens_receber": sorted(x["itens_receber"], key=lambda i: i["data"]),
                      "itens_pagar": sorted(x["itens_pagar"], key=lambda i: i["data"]),
                      "itens_parcelas": parcelas, "itens_impostos": sorted(imp_prev[ym], key=lambda i: i["data"]),
                      "itens_vendas": sorted(venda_itens, key=lambda i: i["data"])})
    saidas = sum(mm["saidas"] for mm in meses)
    entradas = sum(mm["entradas_contratadas"] for mm in meses)
    base_reserva = fixos_medio + rec_medio
    reserva = reserva_meses * base_reserva
    necessario = saidas - entradas + reserva
    falta = necessario - saldo_inicio

    # margem: pelos projetos executados (custo + imposto sobre a venda); sem eles, a da DRE
    med = vendidos["medidas"]["instalacao"]
    if not med["estimado"]:
        margem = round(1 - med["pct_custo"] - med["pct_imposto"], 4)
        fonte_margem = "projetos"
    else:
        margem = hist["margem"]
        fonte_margem = "dre"
    if horizonte == 1:
        parte_recebida = conv["mes0"]
    else:                     # venda igual nos 3 meses: a do 1º mês tem 3 meses para entrar, a do último só o próprio mês
        parte_recebida = (conv["ate_mes2"] + conv["ate_mes1"] + conv["mes0"]) / 3
    taxa = parte_recebida * margem if margem is not None else None
    if falta <= 0:
        venda_total = 0.0
    elif taxa and taxa > 0:
        venda_total = falta / taxa
    else:
        venda_total = None
    equilibrio = base_reserva / margem if margem and margem > 0 else None

    # 30/11/2026: quanto vender para pagar cada grupo sem o caixa ficar negativo. O saldo previsto + os recebimentos já
    # contratados pagam parte das saídas, dividido entre os grupos na proporção do tamanho de cada um; o resto de cada
    # grupo ÷ a parte de cada R$ 1 vendido que vira caixa = a venda que paga aquele grupo. A reserva vem à parte.
    ROT = (("fixos", "Custos fixos", "fixos_usados"), ("recorrentes", "Custos variáveis recorrentes", "recorrentes_usados"),
           ("parcelas", "Parcelamentos", "parcelas"), ("impostos", "Impostos das notas", "impostos_usados"),
           ("vendas_fechadas", "Custos das vendas já fechadas", "vendas_usadas"), ("outras", "Outras contas lançadas", "outras_saidas"))
    cobertura = saldo_inicio + entradas
    fator = 1.0 if saidas <= 0 else min(1.0, max(0.0, cobertura / saidas))
    por_grupo = []
    for chave, rot, campo in ROT:
        valor = sum(mm[campo] for mm in meses)
        if not valor:
            continue
        falta_g = valor * (1 - fator)
        por_grupo.append({"grupo": chave, "rotulo": rot, "valor": round(valor, 2), "coberto": round(valor * fator, 2),
                          # venda que paga o grupo inteiro só com dinheiro de venda nova (sem contar o caixa de hoje)
                          "venda_bruta": round(valor / taxa, 2) if taxa else None,
                          "venda_bruta_mes": round(valor / taxa / horizonte, 2) if taxa else None,
                          "falta": round(falta_g, 2), "venda": round(falta_g / taxa, 2) if taxa else None,
                          "venda_mes": round(falta_g / taxa / horizonte, 2) if taxa else None})
    negativo = max(0.0, -cobertura)                       # saldo + recebimentos já negativos: isso também precisa de venda
    if negativo:
        por_grupo.append({"grupo": "saldo_negativo", "rotulo": "Saldo previsto negativo", "valor": round(negativo, 2), "coberto": 0.0,
                          "falta": round(negativo, 2), "venda": round(negativo / taxa, 2) if taxa else None,
                          "venda_mes": round(negativo / taxa / horizonte, 2) if taxa else None})
    falta_sem_reserva = max(0.0, saidas - cobertura)
    falta_reserva = max(0.0, reserva - max(0.0, cobertura - saidas))
    vendas_grupo = {
        "cobertura": round(cobertura, 2), "fator_coberto": round(fator, 4), "grupos": por_grupo,
        "venda_bruta": round(saidas / taxa, 2) if taxa else None,
        "abatimento_caixa": round(min(max(cobertura, 0.0), saidas) / taxa, 2) if taxa else None,
        "falta_sem_reserva": round(falta_sem_reserva, 2),
        "venda_sem_reserva": round(falta_sem_reserva / taxa, 2) if taxa else None,
        "falta_reserva": round(falta_reserva, 2),
        "venda_reserva": round(falta_reserva / taxa, 2) if taxa else None,
    }
    # 30/11/2026: alvo do mês, que nunca é zero. Venda mínima = o que a operação precisa vender por mês para se pagar sem
    # gastar o caixa: (fixos + variáveis recorrentes + parcelamentos) ÷ margem. Impostos e custos das vendas fechadas ficam
    # fora (os recebimentos dessas vendas pagam). Reserva: formada aos poucos, em 12 meses, com dinheiro de venda nova.
    parcelas_mes = sum(mm["parcelas"] for mm in meses) / horizonte
    estrutura = fixos_medio + rec_medio + parcelas_mes
    if margem and margem > 0:
        minima = estrutura / margem
        reserva_mes = reserva / RESERVA_EM_MESES / margem
        alvo_sem = max(minima, (vendas_grupo["venda_sem_reserva"] or 0) / horizonte)
        alvo_com = max(alvo_sem + reserva_mes, venda_total / horizonte if venda_total else 0.0)
    else:
        minima = reserva_mes = alvo_sem = alvo_com = None
    vendas_grupo.update({
        "estrutura_mes": round(estrutura, 2), "parcelas_mes": round(parcelas_mes, 2),
        "venda_minima_mes": None if minima is None else round(minima, 2),
        "reserva_em_meses": RESERVA_EM_MESES,
        "venda_reserva_mes": None if reserva_mes is None else round(reserva_mes, 2),
        "alvo_sem_reserva_mes": None if alvo_sem is None else round(alvo_sem, 2),
        "alvo_com_reserva_mes": None if alvo_com is None else round(alvo_com, 2),
    })
    meta = num(p.get("meta_vendas_mes")) or META_PADRAO
    venda_mes = None if venda_total is None else round(venda_total / horizonte, 2)

    return {
        "visao": visao, "hoje": hoje.isoformat(), "horizonte": horizonte, "reserva_meses": reserva_meses,
        "periodo": [mm["mes"] for mm in meses],
        "saldo_hoje": round(saldo_hoje, 2),
        "ate_inicio": {k: round(v, 2) for k, v in ate_inicio.items()},
        "receber_vencido_fora": round(receber_vencido, 2),
        "saldo_inicio": round(saldo_inicio, 2),
        "meses": meses,
        "saidas": round(saidas, 2), "entradas_contratadas": round(entradas, 2),
        "reserva": round(reserva, 2), "base_reserva": round(base_reserva, 2),
        "caixa_necessario": round(necessario, 2), "falta": round(falta, 2),
        "fixos_medio": fixos_medio, "recorrentes": rec_hist, "recorrentes_medio": rec_medio,
        "projetos": vendidos, "execucao_dias": EXECUCAO_DIAS,
        "margem": margem, "fonte_margem": fonte_margem, "conversao": conv, "parte_recebida": round(parte_recebida, 4),
        "taxa_caixa": None if taxa is None else round(taxa, 4),
        "venda_necessaria_total": None if venda_total is None else round(venda_total, 2),
        "venda_necessaria_mes": venda_mes,
        "meta_vendas": round(meta, 2), "meta_cobre": None if venda_mes is None else venda_mes <= meta,
        "ponto_equilibrio": None if equilibrio is None else round(equilibrio, 2),
        "vendas_por_grupo": vendas_grupo,
        "origem": origem,
        "historico": hist,
    }
