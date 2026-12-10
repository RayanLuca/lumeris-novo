"""Precificação de projetos de instalação (24/11/2026; regras da empresa em 24/11/2026, v3.98.0).

Tudo em % do PREÇO DE VENDA (o denominador comum). Markup divisor (Sebrae):
    preço = (custos diretos − t·kit) ÷ (1 − comissão − t − margem do projeto)
porque o imposto incide sobre a nota, que é venda − kit (projetos.valor_nf_instalacao).

  margem do projeto  = (venda − custos diretos − comissão − imposto) ÷ venda   (a mesma do cadastro do projeto / DRE do projeto)
  lucro líquido      = margem do projeto − custo fixo %                       (o que sobra depois da estrutura)

Referências:
  1. PISO  — lucro líquido = 12% (trava "Bloqueado" da planilha de formação de preço), nunca abaixo da margem mínima
             do projeto (Parâmetros, abaixo dela o cadastro mostra NEGATIVO).
  2. ALVO  — lucro líquido = lucro desejado.
  3. MERCADO — R$/Wp dos nossos orçamentos fechados / projetos e a referência da Greener.
  4. TETO  — preço que dá ao cliente o payback máximo (geração 105 kWh/kWp/mês, o fator da planilha de proposta).
Custo fixo: % do faturamento do GRUPO na DRE, só nos meses que têm custo fixo lançado (a DRE completa começa em 09/2026),
revisado sozinho a cada trimestre (vale o último trimestre fechado; até haver 3 meses, os meses fechados que existem).
Forma de pagamento: boleto/PIX/à vista e financiamento não custam para a empresa (o banco cobra do cliente); no cartão a
taxa é repassada ao cliente (preço no cartão), então o resultado da empresa não muda.
3 opções de proposta (Essencial / Completa / Premium) somando Monitoramento, Seguro e Preventiva do 1º ano.

O servidor sempre recalcula: o que a tela manda é só a entrada; resultado, preço e margem gravados saem daqui.
"""
from __future__ import annotations

import datetime as dt
import json
import statistics

from . import db, projetos
from . import dre as dre_mod
from .util import EMPRESAS, num, num_or_none, parse_date, safe_div

GERACAO_KWH_KWP_MES = 105   # planilha de proposta (Dados!D12): geração média por kWp em Sorocaba
GREENER_RWP = 2.84          # Greener, jun/2025: sistema residencial de 4 kWp ≈ R$ 11.360 → R$ 2,84/Wp (conta nossa)
LUCRO_BLOQUEIO = 0.12       # planilha de formação de preço (Cadastros!Q9): abaixo disso "Bloqueado"
LUCRO_ATENCAO = 0.15        # … e abaixo disso "Atenção!"
LUCRO_PADRAO = 0.15
# deslocamento e material de instalação: as fórmulas da planilha de formação de preço (Cadastros!O3 e O6)
DESLOC_FIXO, DESLOC_KM = 80.0, 0.95
MATERIAL_FAIXAS = ((8, 550.0, "P"), (26, 1455.0, "M"), (None, 6100.0, "G"))     # inversor (kW) abaixo de 8 / 26 / acima
FORMAS = {"avista": "À vista / PIX / boleto", "financiamento": "Financiamento (o banco cobra do cliente)", "cartao": "Cartão (taxa repassada ao cliente)"}
STATUS = ("ABERTO", "FECHADO", "PERDIDO")
OPCOES = ("essencial", "completa", "premium")
ADICIONAIS = {"monitoramento": "Monitoramento (12 meses)", "seguro": "Seguro (12 meses)", "preventiva": "Manutenção preventiva (12 meses)"}
INCLUI = {"essencial": (), "completa": ("monitoramento",), "premium": ("monitoramento", "seguro", "preventiva")}


# ---------------------------------------------------------------- custo fixo (DRE do grupo, por trimestre)
def _mes_antes(a, m, n=1):
    for _ in range(n):
        m -= 1
        if m == 0:
            a, m = a - 1, 12
    return a, m


def _serie_meses(p, data, ate, n):
    """[(ano, mês, fixos, receita)] dos n meses que terminam em `ate`, do mais antigo ao mais novo (Total da DRE).
    Fixos = contas de natureza Fixo, sem a mão de obra de instalação (linhas 20–27 e 62), que já está no custo do projeto."""
    cods = [c["codigo"] for c in data["plano"] if c.get("natureza") == "Fixo" and c["codigo"] not in dre_mod.INST_COD]
    por_ano, out = {}, []
    a, m = ate
    meses = []
    for _ in range(n):
        meses.append((a, m))
        a, m = _mes_antes(a, m)
    for a, m in reversed(meses):
        if a not in por_ano:
            L, _ = dre_mod.collect(p, data, a)
            lines, _ = dre_mod.consolidar(L, "TOTAL")
            por_ano[a] = (lines, dre_mod.series_from_lines(lines, data["plano"]))
        lines, S = por_ano[a]
        out.append((a, m, sum(lines[c][m - 1] for c in cods if c in lines), S["rb"][m - 1]))
    return out


def fixo_trimestral(p, data, hoje: dt.date | None = None) -> dict:
    """% de custo fixo sobre o faturamento do grupo, revisado sozinho a cada trimestre.
    - Só contam meses FECHADOS (antes do mês de hoje) e a partir do primeiro mês com custo fixo de verdade
      (≥ 20% do maior mês: antes de 09/2026 a DRE tem faturamento mas quase nenhum custo fixo, o que daria % baixo demais).
    - Vale o último trimestre fechado (até 12 meses). Enquanto não houver 3 meses com dados até lá, usa os meses fechados
      que existem (regra parcial, avisada na tela)."""
    hoje = hoje or dt.date.today()
    ultimo_fechado = _mes_antes(hoje.year, hoje.month)
    serie = _serie_meses(p, data, ultimo_fechado, 24)
    maior = max((f for _, _, f, _ in serie), default=0.0)
    inicio = next(((a, m) for a, m, f, _ in serie if maior > 0 and f >= 0.2 * maior), None)
    ini_tri = ((hoje.month - 1) // 3) * 3 + 1
    fim_tri = _mes_antes(hoje.year, ini_tri)                       # último mês do último trimestre fechado
    prox = dt.date(hoje.year + (1 if ini_tri == 10 else 0), 1 if ini_tri == 10 else ini_tri + 3, 1)

    def janela(fim):
        return [x for x in serie if inicio and (x[0], x[1]) >= inicio and (x[0], x[1]) <= fim][-12:]

    meses, regra = janela(fim_tri), "trimestre"
    if len(meses) < 3:
        meses, regra = janela(ultimo_fechado), "parcial"
    fixos = sum(x[2] for x in meses)
    receita = sum(x[3] for x in meses)
    return {"pct": safe_div(fixos, receita) or 0.0, "fixos": round(fixos, 2), "receita": round(receita, 2), "n": len(meses),
            "de": f"{meses[0][1]:02d}/{meses[0][0]}" if meses else "", "ate": f"{meses[-1][1]:02d}/{meses[-1][0]}" if meses else "",
            "regra": regra, "proxima_revisao": prox.isoformat()}


# ---------------------------------------------------------------- outras referências tiradas dos dados
def _quartis(v: list[float]) -> dict:
    if not v:
        return {"n": 0, "mediana": None, "p25": None, "p75": None}
    v = sorted(v)
    if len(v) < 4:
        return {"n": len(v), "mediana": statistics.median(v), "p25": v[0], "p75": v[-1]}
    q = statistics.quantiles(v, n=4)
    return {"n": len(v), "mediana": q[1], "p25": q[0], "p75": q[2]}


def historico_rwp(con, p, data, empresa) -> dict:
    """Nosso R$/Wp dos últimos 24 meses: orçamentos FECHADOS desta tela (preço do sistema ÷ Wp) e projetos de instalação
    com o nº de módulos preenchido (venda ÷ módulos × Wp do módulo em Parâmetros). Um projeto ligado a um orçamento
    fechado conta uma vez só (pelo orçamento)."""
    wp = num(p.get("wp_modulo"))
    hoje = dt.date.today()
    limite = dt.date(hoje.year - 2, hoje.month, 1).isoformat()
    v, ligados = [], set()
    for r in con.execute("SELECT resultado, projeto_id, atualizado_em FROM precificacoes WHERE status='FECHADO' AND empresa=?",
                         (empresa,)):
        if r["projeto_id"]:
            ligados.add(int(r["projeto_id"]))
        if str(r["atualizado_em"] or "")[:10] < limite:
            continue
        try:
            res = json.loads(r["resultado"] or "{}")
            if num(res.get("wp_total")) > 0:
                v.append(num(res["sugerido"]["preco"]) / num(res["wp_total"]))
        except (TypeError, ValueError, KeyError):
            continue
    if wp > 0:
        for r in data["instalacao"]:
            venda, mod = num(r.get("venda_valor")), num(r.get("modulos"))
            if venda <= 0 or mod <= 0 or int(r["id"]) in ligados or projetos.empresa_de(r, p) != empresa:
                continue
            d = parse_date(r.get("inicio")) or parse_date(r.get("data_conclusao"))
            if d and d.isoformat() < limite:
                continue
            v.append(venda / (mod * wp))
    return {**_quartis(v), "wp_modulo": wp}


def adicionais_historico(data) -> dict:
    """Só de referência na tela: mediana de venda e custo de 12 meses de cada adicional já vendido (os contratos atuais
    são de todos os portes, então não viram valor padrão)."""
    def med(xs):
        xs = [x for x in xs if x > 0]
        return round(statistics.median(xs), 2) if xs else 0.0
    out = {}
    for chave, pref in (("monitoramento", "IMS"), ("seguro", "ISS")):
        rs = [r for r in data["seguros"] if str(r.get("numero") or "").strip().upper().startswith(pref)]
        out[chave] = {"venda": med([num(r.get("valor")) for r in rs]), "custo": med([num(r.get("seguradora")) for r in rs])}
    cs = data["continua"]
    out["preventiva"] = {"venda": round(med([num(r.get("venda_valor")) for r in cs]) * 12, 2),
                         "custo": round(med([num(r.get("instalacao")) + num(r.get("material")) + num(r.get("material_externo"))
                                             + num(r.get("art")) for r in cs]) * 12, 2)}
    return out


def _ultimo(con) -> dict:
    r = con.execute("SELECT entrada FROM precificacoes ORDER BY id DESC LIMIT 1").fetchone()
    try:
        return json.loads(r["entrada"]) if r else {}
    except (TypeError, ValueError):
        return {}


def base(con) -> dict:
    """Tudo o que a tela precisa para abrir: custo fixo, padrões (os do último orçamento salvo valem como padrão do
    próximo: lucro, tarifa, payback, taxa do cartão e adicionais), referências e a lista de orçamentos."""
    p, data = dre_mod.load_all(con)
    ult = _ultimo(con)
    adic_ult = ult.get("adicionais") if isinstance(ult.get("adicionais"), dict) else {}
    return {
        "empresas": list(EMPRESAS),
        "empresa": ult.get("empresa") if ult.get("empresa") in EMPRESAS else EMPRESAS[-1],
        "fixo": fixo_trimestral(p, data),
        "formas": FORMAS,
        "travas": {"bloqueio": LUCRO_BLOQUEIO, "atencao": LUCRO_ATENCAO},
        "padrao": {"wp": num(p.get("wp_modulo")), "equipe": ult.get("equipe") or "Terceirizada",
                   "lucro_pct": num(ult.get("lucro_pct")) if ult.get("lucro_pct") not in (None, "") else LUCRO_PADRAO,
                   "tarifa": num(ult.get("tarifa")) or 0.95, "payback_max": num(ult.get("payback_max")) or 5,
                   "taxa_cartao": num(ult.get("taxa_cartao")), "validade_dias": int(num(ult.get("validade_dias")) or VALIDADE_PADRAO),
                   "adicionais": {k: {"venda": num((adic_ult.get(k) or {}).get("venda")), "custo": num((adic_ult.get(k) or {}).get("custo"))}
                                  for k in ADICIONAIS}},
        "adicionais_nomes": ADICIONAIS,
        "adicionais_historico": adicionais_historico(data),
        "projetos": [{"id": r["id"], "rotulo": f"{r.get('id_projeto') or ''} · {r.get('cliente') or ''}".strip(" ·")}
                     for r in sorted(data["instalacao"], key=lambda x: -int(x["id"]))],
        "orcamentos": listar(con, p, data),
    }


def _taxas(p, empresa) -> dict:
    """Lucro Real (Iluminar): ISS 5% + PIS/COFINS; Simples (Lumeris): só o DAS (alíquota efetiva da Configuração fiscal)."""
    smp = empresa in (p.get("_simples") or ())
    venda = num((p.get("_pis") or {}).get(empresa))
    iss = 0.0 if smp else num(p.get("iss_aliquota"))
    return {"simples": smp, "iss": iss, "venda": venda, "total": iss + venda}


def material_faixa(inversor_kw: float) -> tuple[float, str]:
    for lim, valor, nome in MATERIAL_FAIXAS:
        if lim is None or inversor_kw < lim:
            return valor, nome
    return MATERIAL_FAIXAS[-1][1], MATERIAL_FAIXAS[-1][2]


# ---------------------------------------------------------------- cálculo
def _preco_para(margem, D, K, c, t):
    """Preço em que (P − D − c·P − t·(P − K)) ÷ P = margem. None se a soma das porcentagens chega a 100%."""
    den = 1 - c - t - margem
    if den <= 0:
        return None
    return max((D - t * K) / den, 0.0)


def _trava(lucro):
    if lucro is None:
        return ""
    return "BLOQUEADO" if lucro < LUCRO_BLOQUEIO - 1e-6 else "ATENCAO" if lucro < LUCRO_ATENCAO - 1e-6 else "OK"     # 1e-6: centavos arredondados


def _resultado(P, D, K, c, t, fixo):
    imposto = t * max(P - K, 0.0)
    comissao = c * P
    res = P - D - comissao - imposto
    margem = safe_div(res, P)
    liq = None if margem is None else margem - fixo
    return {"preco": round(P, 2), "imposto": round(imposto, 2), "comissao": round(comissao, 2), "custo_fixo": round(fixo * P, 2),
            "resultado": round(res, 2), "margem": margem, "lucro_liquido": liq, "lucro_reais": round(res - fixo * P, 2),
            "trava": _trava(liq)}


def calcular(con, e: dict, ctx=None, hoje=None) -> dict:
    """e = entrada da tela. ctx = (p, data) já lidos (opcional)."""
    p, data = ctx or dre_mod.load_all(con)
    empresa = str(e.get("empresa") or "").upper()
    if empresa not in EMPRESAS:
        raise ValueError("Escolha a empresa do orçamento.")
    mod = num(e.get("modulos"))
    wp = num(e.get("wp")) or num(p.get("wp_modulo"))
    if mod <= 0 or wp <= 0:
        raise ValueError("Informe o número de módulos e a potência do módulo (Wp).")
    kwp = mod * wp / 1000
    terc = str(e.get("equipe") or "Terceirizada").lower().startswith("terc")
    inst = num_or_none(e.get("instalacao"))
    if inst is None:
        inst = mod * num(p.get("valor_modulo_terceirizado" if terc else "custo_interno_modulo"))
    inv_kw = num(e.get("inversor_kw")) or kwp
    mat_auto, faixa = material_faixa(inv_kw)
    material = num_or_none(e.get("material"))
    km = num(e.get("km"))
    if km < 0:
        raise ValueError("Distância não pode ser negativa.")
    kit = num(e.get("kit"))
    custos = {"kit": kit, "instalacao": inst, "material": mat_auto if material is None else material,
              "material_externo": num(e.get("material_externo")), "art": num(e.get("art")),
              "deslocamento": DESLOC_FIXO + DESLOC_KM * km}
    if any(v < 0 for v in custos.values()):
        raise ValueError("Custo não pode ser negativo.")
    D = sum(custos.values())
    if kit <= 0:
        raise ValueError("Informe o custo do kit.")
    tx = _taxas(p, empresa)
    t = tx["total"]
    pct = lambda k, pad: num(e.get(k)) if e.get(k) not in (None, "") else pad        # noqa: E731
    from . import comercial_regras                    # 2/12/2026: comissão padrão da regra comercial em vigor hoje
    c = pct("comissao_pct", comercial_regras.aliquota_hoje(p))
    fx = fixo_trimestral(p, data, hoje)
    fixo = fx["pct"]                                  # política: vem da DRE, não se digita
    lucro = pct("lucro_pct", LUCRO_PADRAO)
    mm = num(p.get("margem_minima"))
    for nome, v in (("Comissão", c), ("Lucro", lucro)):
        if not 0 <= v < 1:
            raise ValueError(f"{nome}: informe uma porcentagem entre 0 e 100.")
    forma = e.get("forma") if e.get("forma") in FORMAS else "avista"
    taxa_cartao = num(e.get("taxa_cartao")) if forma == "cartao" else 0.0
    if not 0 <= taxa_cartao < 0.5:
        raise ValueError("Taxa do cartão: informe uma porcentagem entre 0 e 50.")

    margem_piso = max(mm, fixo + LUCRO_BLOQUEIO)
    p_piso = _preco_para(margem_piso, D, kit, c, t)
    p_alvo = _preco_para(fixo + lucro, D, kit, c, t)
    if p_piso is None or p_alvo is None:
        raise ValueError("Comissão + impostos + custo fixo + lucro passam de 100% da venda: não existe preço que feche a conta.")
    sugerido = max(p_piso, p_alvo)

    def no_cartao(P):
        """Preço cobrado no cartão para a empresa ficar com o mesmo resultado: a maquininha tira a taxa e o imposto
        incide também sobre o acréscimo (a nota sai pelo valor cobrado). Pc·(1 − taxa − t) = P·(1 − t)."""
        if forma != "cartao" or not taxa_cartao:
            return round(P, 2)
        return round(P * (1 - t) / (1 - taxa_cartao - t), 2)

    geracao = kwp * GERACAO_KWH_KWP_MES
    tarifa = num(e.get("tarifa")) or 0.95
    econ_ano = geracao * tarifa * 12
    payback_max = num(e.get("payback_max")) or 5
    teto = econ_ano * payback_max
    hist = historico_rwp(con, p, data, empresa)

    def payback(P):
        return safe_div(P, econ_ano)

    def ref(P):
        return {**_resultado(P, D, kit, c, t, fixo), "payback": payback(P), "rwp": P / (mod * wp), "preco_cliente": no_cartao(P)}

    # 3 opções: o sistema no preço sugerido + adicionais do 1º ano (imposto e comissão valem também sobre eles)
    adic = {}
    for k in ADICIONAIS:
        a = (e.get("adicionais") or {}).get(k) or {}
        adic[k] = {"venda": num(a.get("venda")), "custo": num(a.get("custo"))}
        if adic[k]["venda"] < 0 or adic[k]["custo"] < 0:
            raise ValueError("Valor do adicional não pode ser negativo.")
    base_sis = _resultado(sugerido, D, kit, c, t, fixo)
    opcoes = {}
    for o in OPCOES:
        extra_v = sum(adic[k]["venda"] for k in INCLUI[o])
        extra_c = sum(adic[k]["custo"] for k in INCLUI[o])
        preco = sugerido + extra_v
        res = base_sis["resultado"] + extra_v - extra_c - t * extra_v - c * extra_v
        margem = safe_div(res, preco)
        liq = None if margem is None else margem - fixo
        opcoes[o] = {"preco": round(preco, 2), "preco_cliente": no_cartao(preco), "inclui": list(INCLUI[o]),
                     "resultado": round(res, 2), "margem": margem, "lucro_liquido": liq, "lucro_reais": round(res - fixo * preco, 2),
                     "trava": _trava(liq), "payback": payback(preco)}

    # quanto custa dar desconto (Marn & Rosiello, HBR 1992: preço é a alavanca mais forte do lucro)
    um_pct = 0.01 * sugerido * (1 - c - t - fixo)
    desconto_max = max(1 - p_piso / sugerido, 0.0) if sugerido else 0.0

    return {
        "empresa": empresa, "kwp": round(kwp, 2), "wp_total": round(mod * wp, 0),
        "custos": {k: round(v, 2) for k, v in custos.items()}, "custo_direto": round(D, 2),
        "material_faixa": faixa, "material_auto": material is None, "inversor_kw": inv_kw,
        "taxas": tx, "comissao_pct": c, "fixo_pct": fixo, "fixo_calc": fx, "lucro_pct": lucro, "margem_minima": mm,
        "margem_piso": margem_piso, "travas": {"bloqueio": LUCRO_BLOQUEIO, "atencao": LUCRO_ATENCAO},
        "forma": forma, "taxa_cartao": taxa_cartao,
        "piso": ref(p_piso), "alvo": ref(p_alvo), "sugerido": ref(sugerido),
        "mercado": {**hist, "preco_mediana": round(hist["mediana"] * mod * wp, 2) if hist["mediana"] else None,
                    "greener_rwp": GREENER_RWP, "preco_greener": round(GREENER_RWP * mod * wp, 2)},
        "valor": {"geracao_mes": round(geracao), "fator": GERACAO_KWH_KWP_MES, "economia_ano": round(econ_ano, 2), "tarifa": tarifa,
                  "payback_max": payback_max, "teto": round(teto, 2)},
        "acima_do_teto": sugerido > teto > 0,
        "desconto": {"um_pct_reais": round(um_pct, 2), "um_pct_do_lucro": safe_div(um_pct, base_sis["lucro_reais"]),
                     "maximo": desconto_max},
        "adicionais": adic, "opcoes": opcoes,
        "sem_adicionais": not any(a["venda"] for a in adic.values()),
    }


# ---------------------------------------------------------------- orçamentos salvos
def _real(r_proj, p) -> dict | None:
    if not r_proj:
        return None
    c = projetos.calc_instalacao(r_proj, p)
    return {"venda": num(r_proj.get("venda_valor")), "margem": c.get("margem"), "resultado": c.get("resultado"),
            "id_projeto": r_proj.get("id_projeto"), "concluido": bool(r_proj.get("data_conclusao"))}


def listar(con, p=None, data=None) -> list[dict]:
    if p is None:
        p, data = dre_mod.load_all(con)
    proj = {int(r["id"]): r for r in data["instalacao"]}
    try:
        ops = {r[0]: r[1] for r in con.execute("SELECT id, numero FROM crm_oportunidades")}
    except Exception:                       # banco antigo sem o CRM
        ops = {}
    out = []
    for r in con.execute("SELECT * FROM precificacoes ORDER BY id DESC"):
        d = dict(r)
        d["oportunidade_numero"] = ops.get(d.get("oportunidade_id"))
        d["entrada"] = json.loads(d["entrada"] or "{}")
        try:
            res = json.loads(d.pop("resultado") or "{}")
            d["lucro_liquido"] = (res.get("opcoes") or {}).get(d.get("opcao") or "", {}).get("lucro_liquido")
        except (TypeError, ValueError):
            d["lucro_liquido"] = None
        d["real"] = _real(proj.get(int(d["projeto_id"])) if d.get("projeto_id") else None, p)
        out.append(d)
    return out


def ler(con, oid) -> dict:
    r = con.execute("SELECT * FROM precificacoes WHERE id=?", (int(oid),)).fetchone()
    if not r:
        raise ValueError("Orçamento não encontrado.")
    d = dict(r)
    d["entrada"] = json.loads(d["entrada"] or "{}")
    d["resultado"] = json.loads(d["resultado"] or "{}")
    return d


def salvar(con, body: dict, oid=None) -> int:
    e = body.get("entrada") or {}
    res = calcular(con, e)
    opcao = body.get("opcao") if body.get("opcao") in OPCOES else "completa"
    status = body.get("status") if body.get("status") in STATUS else "ABERTO"
    pid = int(num(body.get("projeto_id"))) or None
    if pid and not con.execute("SELECT 1 FROM instalacao WHERE id=?", (pid,)).fetchone():
        raise ValueError("Projeto de instalação não encontrado.")
    cliente = str(e.get("cliente") or "").strip()[:200]
    if not cliente:
        raise ValueError("Informe o cliente.")
    # 7/12/2026: simulação feita de dentro da OP do CRM fica ligada a ela (aparece nos dois lugares)
    opid = int(num(body.get("oportunidade_id"))) or None
    if opid and not con.execute("SELECT 1 FROM crm_oportunidades WHERE id=?", (opid,)).fetchone():
        raise ValueError("Oportunidade do CRM não encontrada.")
    obs = str(body.get("obs") or "").strip()[:1000]
    _validade(e)
    op = res["opcoes"][opcao]
    if op["trava"] == "BLOQUEADO" and status != "PERDIDO" and len(obs) < 10:
        raise ValueError(f"Lucro líquido abaixo de {LUCRO_BLOQUEIO * 100:.0f}% (bloqueado): escreva na observação o motivo "
                         "dessa exceção para salvar.")
    vals = (cliente, res["empresa"], json.dumps(e, ensure_ascii=False), json.dumps(res, ensure_ascii=False),
            opcao, op["preco"], op["margem"], status, pid, obs, db.agora_txt())
    with db.WRITE_LOCK:
        if oid:
            if not con.execute("SELECT 1 FROM precificacoes WHERE id=?", (int(oid),)).fetchone():
                raise ValueError("Orçamento não encontrado.")
            con.execute("UPDATE precificacoes SET cliente=?, empresa=?, entrada=?, resultado=?, opcao=?, preco=?, margem=?, "
                        "status=?, projeto_id=?, obs=?, atualizado_em=?, oportunidade_id=COALESCE(?, oportunidade_id) WHERE id=?",
                        vals + (opid, int(oid)))
        else:
            oid = con.execute("INSERT INTO precificacoes (cliente, empresa, entrada, resultado, opcao, preco, margem, status, "
                              "projeto_id, obs, atualizado_em, criado_em, oportunidade_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                              vals + (db.agora_txt(), opid)).lastrowid
        con.commit()
    return int(oid)


VALIDADE_PADRAO = 3          # dias, como na planilha de proposta
FORMAS_CLIENTE = {"avista": "à vista, PIX ou boleto", "financiamento": "financiamento", "cartao": "cartão de crédito"}   # texto do papel
NOMES_OPCAO = {"essencial": ("Essencial", "Sistema fotovoltaico instalado"),
               "completa": ("Completa", "Sistema + monitoramento"),
               "premium": ("Premium", "Sistema + monitoramento + seguro + manutenção preventiva")}


def _validade(e) -> int:
    v = int(num(e.get("validade_dias")) or VALIDADE_PADRAO)
    if not 1 <= v <= 90:
        raise ValueError("Validade da proposta: de 1 a 90 dias.")
    return v


def _fmt_cnpj(c):
    d = "".join(ch for ch in str(c or "") if ch.isdigit())
    return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}" if len(d) == 14 else str(c or "")


def impressao(con, oid) -> dict:
    """Proposta para o CLIENTE, do orçamento como foi salvo: nunca leva custos, impostos, comissão, margens, travas
    nem a observação interna (que pode ter o motivo de uma exceção)."""
    o = ler(con, oid)
    e, res = o["entrada"], o["resultado"]
    if not res.get("opcoes"):
        raise ValueError("Orçamento sem cálculo salvo: abra e salve de novo.")
    r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", (o["empresa"],)).fetchone()
    try:
        ed = json.loads(r["dados"] or "{}") if r else {}
    except (TypeError, ValueError):
        ed = {}
    end = ", ".join(x for x in (f"{ed.get('logradouro') or ''} {ed.get('numero') or ''}".strip(), ed.get("bairro"),
                                f"{ed.get('municipio') or ''}/{ed.get('uf') or ''}".strip("/")) if x)
    data = parse_date((o.get("atualizado_em") or "")[:10]) or dt.date.today()
    validade = _validade(e)
    cartao = res.get("forma") == "cartao" and num(res.get("taxa_cartao")) > 0
    nomes_adic = {k: v.replace(" (12 meses)", "") for k, v in ADICIONAIS.items()}
    valor = res.get("valor") or {}
    return {
        "numero": o["id"], "data": data.isoformat(), "validade_dias": validade,
        "validade_ate": (data + dt.timedelta(days=validade)).isoformat(), "cliente": o["cliente"],
        "empresa": {"chave": o["empresa"], "nome": ed.get("fantasia") or ed.get("razao") or o["empresa"], "razao": ed.get("razao") or "",
                    "cnpj": _fmt_cnpj(ed.get("cnpj")), "endereco": end, "cep": ed.get("cep") or "",
                    "telefone": ed.get("telefone") or "", "email": ed.get("email") or ""},
        "sistema": {"modulos": int(num(e.get("modulos"))), "wp": num(e.get("wp")), "kwp": res.get("kwp"),
                    "inversor_kw": res.get("inversor_kw"), "geracao_mes": valor.get("geracao_mes"),
                    "economia_ano": valor.get("economia_ano"), "tarifa": valor.get("tarifa")},
        "forma": FORMAS_CLIENTE.get(res.get("forma") or "avista", ""), "cartao": cartao,
        "opcoes": [{"chave": k, "nome": NOMES_OPCAO[k][0], "descricao": NOMES_OPCAO[k][1],
                    "inclui": [nomes_adic[a] for a in res["opcoes"][k]["inclui"]],
                    "preco": res["opcoes"][k]["preco"], "preco_cartao": res["opcoes"][k].get("preco_cliente") if cartao else None,
                    "payback": res["opcoes"][k].get("payback")} for k in OPCOES],
        "recomendada": "completa", "escolhida": o.get("opcao"),
    }


def excluir(con, oid) -> None:
    with db.WRITE_LOCK:
        con.execute("DELETE FROM precificacoes WHERE id=?", (int(oid),))
        con.commit()
