"""Relatório semanal / mensal para a chefia: saldos, entradas, saídas e projetos encerrados no financeiro."""
from __future__ import annotations

import datetime as dt
import re
import unicodedata

from . import conciliacao, db, dre as dre_mod, kpis, projetos
from .util import month_end, num, num_or_none, parse_date

CONTAS = [("saldo_inter_iluminar", "Inter Iluminar"), ("saldo_inter_lumeris", "Inter Lumeris"),
          ("saldo_santander_iluminar", "Santander Ilu"), ("saldo_santander_lumeris", "Santander Lum")]
GRUPOS = ["Fornecedores", "Folha", "Impostos", "Despesas Fixas", "Outros pagamentos", "Terceirizado"]

# palavras-chave (sem acento, minúsculas) por grupo; vale o primeiro grupo da lista que casar
REGRAS = [
    ("Terceirizado", [r"terceiriz", r"instalador", r"instalacao", r"mao de obra"]),
    ("Folha", [r"salari", r"folha", r"pro-?labore", r"ferias", r"13o", r"decimo", r"vale", r"beneficio",
               r"cooperad", r"estagi", r"rescis", r"adiantamento", r"flash"]),
    ("Impostos", [r"imposto", r"darf", r"\bdas\b", r"\biss\b", r"\binss\b", r"fgts", r"irpj", r"csll", r"\bpis\b",
                  r"cofins", r"icms", r"simples", r"tribut", r"retencao"]),
    ("Fornecedores", [r"compra", r"fornecedor", r"\bkit", r"material", r"frete", r"estoque", r"ferramenta",
                      r"mercadoria", r"equipamento"]),
    ("Despesas Fixas", [r"aluguel", r"energia", r"internet", r"telefon", r"agua", r"condominio", r"software",
                        r"contab", r"seguro", r"tarifa", r"limpeza", r"manutencao predial", r"sindicato"]),
]


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return " ".join(s.lower().split())


def grupo_padrao(categoria, fornecedor=None) -> str:
    txt = _norm(categoria) + " | " + _norm(fornecedor)
    for grupo, pads in REGRAS:
        if any(re.search(p, txt) for p in pads):
            return grupo
    return "Outros pagamentos"


# ------------------------------------------------------------------ armazenamento manual
def _get_manual(con, inicio, fim):
    out = {}
    for r in con.execute("SELECT chave, valor, texto FROM relatorio_manual WHERE inicio=? AND fim=?", (inicio, fim)):
        out[r["chave"]] = {"valor": r["valor"], "texto": r["texto"]}
    return out


def salvar_manual(con, inicio, fim, saldos: dict, saldo_anterior):
    # confere tudo antes de gravar: texto, "inf" ou "nan" não são saldo (auditoria 19/11/2026, M1)
    for v in [saldos.get(c) for c, _ in CONTAS] + [saldo_anterior]:
        if v not in (None, "") and num_or_none(v) is None:
            raise ValueError("Saldo inválido: use só números.")
    with db.WRITE_LOCK:
        for chave, _ in CONTAS:
            v = saldos.get(chave)
            if v in (None, ""):
                con.execute("DELETE FROM relatorio_manual WHERE inicio=? AND fim=? AND chave=?", (inicio, fim, chave))
            else:
                con.execute("INSERT INTO relatorio_manual (inicio, fim, chave, valor) VALUES (?,?,?,?) "
                            "ON CONFLICT(inicio, fim, chave) DO UPDATE SET valor=excluded.valor",
                            (inicio, fim, chave, float(v)))
        if saldo_anterior in (None, ""):
            con.execute("DELETE FROM relatorio_manual WHERE inicio=? AND fim=? AND chave='saldo_anterior'", (inicio, fim))
        else:
            con.execute("INSERT INTO relatorio_manual (inicio, fim, chave, valor) VALUES (?,?,'saldo_anterior',?) "
                        "ON CONFLICT(inicio, fim, chave) DO UPDATE SET valor=excluded.valor", (inicio, fim, float(saldo_anterior)))
        con.commit()


def salvar_grupo(con, categoria, grupo):
    chave = "grupo:" + _norm(categoria)
    with db.WRITE_LOCK:
        if not grupo or grupo not in GRUPOS:
            con.execute("DELETE FROM relatorio_manual WHERE inicio='*' AND fim='*' AND chave=?", (chave,))
        else:
            con.execute("INSERT INTO relatorio_manual (inicio, fim, chave, texto) VALUES ('*','*',?,?) "
                        "ON CONFLICT(inicio, fim, chave) DO UPDATE SET texto=excluded.texto", (chave, grupo))
        con.commit()


def _grupos_salvos(con):
    return {r["chave"][6:]: r["texto"] for r in con.execute(
        "SELECT chave, texto FROM relatorio_manual WHERE inicio='*' AND fim='*' AND chave LIKE 'grupo:%'")}


# ------------------------------------------------------------------ projetos no financeiro
def _ultima_data(*vals):
    ds = [d for d in (parse_date(v) for v in vals) if d]
    return max(ds) if ds else None


def _data_encerramento(r, entrada_ok=True):
    """Data em que o projeto foi totalmente recebido: a coluna 'DATA' do recebimento final (M) é o indicador.
    Sem ela, vale a última data conhecida (entrada ou, se houve parcela final sem data, a conclusão da obra)."""
    d_fin = parse_date(r.get("data_final"))
    if d_fin:
        return d_fin
    d_ent, d_con = parse_date(r.get("data_entrada")), parse_date(r.get("data_conclusao"))
    cand = [d for d in (d_ent,) if d]
    if num(r.get("final")) > 0 and d_con:
        cand.append(d_con)
    return max(cand) if cand else (d_con or dt.date.min)


def _chave_contrato(r) -> str:
    """Identifica o contrato de manutenção contínua. O ID (IE/IEV/MN) repete a cada boleto e, na planilha, às vezes
    só o sufixo muda (MN 316-08-26, MN 316-08-27…). O nº do contrato é a parte antes do primeiro hífen (MN 316)."""
    idc = _norm(r.get("id_contrato"))
    base = idc.split("-")[0].strip() if idc else ""
    return base or _norm(r.get("cliente"))


def _primeira_vez(con, chave, hoje):
    """Data em que um contrato contínuo (com 1º boleto no futuro) foi visto pela 1ª vez; guardada fora da tabela
    para sobreviver a reimportações."""
    row = con.execute("SELECT visto FROM contratos_visto WHERE chave=?", (chave,)).fetchone()
    if row:
        return parse_date(row["visto"]) or hoje
    with db.WRITE_LOCK:
        con.execute("INSERT INTO contratos_visto (chave, visto) VALUES (?,?) ON CONFLICT DO NOTHING", (chave, hoje.isoformat()))
        con.commit()
    return hoje


def _projetos(con, p, data, hoje=None):
    """Lista de projetos com tipo, início, saldo a receber e data em que ficaram totalmente recebidos.
    Regra: o projeto só é encerrado no financeiro quando o total recebido iguala o valor do contrato;
    qualquer saldo a receber mantém o projeto em aberto."""
    hoje = hoje or dt.date.today()
    out = []
    for tipo, tab, ini_k in (("IE/LE", "instalacao", "inicio"), ("MN", "manutencao", "data")):
        for r in data[tab]:
            venda = num(r.get("venda_valor"))
            if venda <= 0:
                # sem valor de venda: em andamento (ainda sem preço) conta como aberto; FINALIZADO encerra pela data M
                status = str(r.get("status_projeto") if tab == "instalacao" else r.get("status_fin") or "").strip().upper()
                finalizado = status == "FINALIZADO"
                enc = (parse_date(r.get("data_final")) or parse_date(r.get("data_conclusao")) or dt.date.min) if finalizado else None
                out.append({"tipo": tipo, "sub": "instalação" if tab == "instalacao" else "manutenção",
                            "nome": f'{r.get("id_projeto") or ""} {r.get("cliente") or ""}'.strip(),
                            "inicio": parse_date(r.get(ini_k)) or dt.date.min, "enc": enc, "saldo": 0.0,
                            "aviso": "" if finalizado else "sem valor de venda preenchido",
                            "empresa": dre_mod.empresa_do(r, p)})
                continue
            recebido = projetos.recebido_base(tab, r)
            bx = data.get("contas_baixas", {}).get((tab, str(r.get("id"))))
            if bx:
                recebido += bx[0]
            saldo = round(venda - recebido, 2)
            antigo = num(r.get("entrada")) + num(r.get("final")) > 0 or r.get("data_final") or r.get("data_entrada")
            d_bx = (parse_date(bx[1]) or dt.date.min) if bx else dt.date.min
            if saldo > 0.005:
                enc = None
            elif bx and not antigo:       # recebido só por parcelas (Forma de pagamento): vale a data da última baixa
                enc = d_bx
            else:
                enc = max(_data_encerramento(r), d_bx)
            aviso = ""
            out.append({"tipo": tipo, "sub": "instalação" if tab == "instalacao" else "manutenção",
                        "nome": f'{r.get("id_projeto") or ""} {r.get("cliente") or ""}'.strip(),
                        "inicio": parse_date(r.get(ini_k)) or dt.date.min, "enc": enc, "saldo": max(saldo, 0.0),
                        "aviso": aviso, "empresa": dre_mod.empresa_do(r, p)})
    # Manutenção contínua: o ID (IE/IEV/MN) se repete em cada boleto; cada ID = 1 contrato = 1 projeto de manutenção
    contratos = {}
    for r in data["continua"]:
        chave = _chave_contrato(r)
        if chave:
            contratos.setdefault(chave, []).append(r)
    for linhas in contratos.values():
        abertas = [r for r in linhas if str(r.get("status") or "").strip().upper() != "PAGO"]
        saldo = round(sum(num(r.get("venda_valor")) for r in abertas), 2)
        datas = [d for d in (parse_date(r.get("vencimento")) for r in linhas) if d]
        recs = [d for d in (parse_date(r.get("data_recebimento")) for r in linhas) if d]
        inicio = min(datas) if datas else dt.date.min
        if inicio > hoje:          # contrato já cadastrado cujo 1º boleto ainda vai vencer: vale desde que apareceu aqui
            inicio = min(inicio, _primeira_vez(con, _chave_contrato(linhas[0]), hoje))
        # o contrato (serviço) segue ativo até o último vencimento, mesmo com os boletos já pagos antecipadamente
        enc = None if abertas else (max(recs + datas) if (recs or datas) else dt.date.min)
        id0 = str(linhas[0].get("id_contrato") or "")
        out.append({"tipo": "MN", "sub": "contínua",
                    "nome": f'{id0} {linhas[0].get("cliente") or ""} (contínua)'.strip(),
                    "inicio": inicio, "enc": enc, "saldo": saldo, "aviso": "",
                    "empresa": dre_mod.empresa_do(linhas[0], p, "continua")})
    for r in data["seguros"]:
        valor = num(r.get("valor"))
        if valor <= 0:
            continue
        bx = data.get("contas_baixas", {}).get(("seguros", str(r.get("id"))))
        saldo = round(valor - num(r.get("recebido")) - (bx[0] if bx else 0), 2)
        enc = None if saldo > 0.005 else (_ultima_data(r.get("data_recebimento"), bx[1] if bx else None)
                                          or parse_date(r.get("data")) or dt.date.min)
        out.append({"tipo": "IMS/ISS", "sub": "seguro/monitoramento",
                    "nome": f'{r.get("numero") or ""} {r.get("cliente") or ""}'.strip(),
                    "inicio": parse_date(r.get("data")) or dt.date.min, "enc": enc, "saldo": max(saldo, 0.0),
                    "aviso": "", "empresa": dre_mod.empresa_do(r, p, "seguros")})
    return out


def _fora_lista(todos, atu, fim):
    ids = {id(x) for x in atu}
    out = []
    for x in todos:
        if id(x) in ids:
            continue
        if x.get("motivo"):
            m, d = x["motivo"], None
        elif x["inicio"] > fim:
            m, d = f"início em {x['inicio'].strftime('%d/%m/%Y')}, depois do período", None
        else:
            d = x["enc"]
            m = "totalmente recebido" + (f" em {d.strftime('%d/%m/%Y')}" if d and d > dt.date.min else "")
        out.append({"tipo": x["tipo"], "sub": x["sub"], "nome": x["nome"], "motivo": m,
                    "data": d.isoformat() if d and d > dt.date.min and d < dt.date.max else None})
    out.sort(key=lambda x: x["data"] or "", reverse=True)
    return out[:120]


def _projetos_bloco(con, p, data, ini, fim, visao):
    todos = [x for x in _projetos(con, p, data) if visao == "TOTAL" or x["empresa"] == visao]
    aberto = lambda x, d: x["inicio"] <= d and (x["enc"] is None or x["enc"] > d)
    antes = ini - dt.timedelta(days=1)
    ant = [x for x in todos if aberto(x, antes)]
    atu = [x for x in todos if aberto(x, fim)]
    novos = [x for x in todos if ini <= x["inicio"] <= fim]
    enc = [x for x in todos if x["enc"] is not None and ini <= x["enc"] <= fim]
    cont = lambda lst, t: sum(1 for x in lst if x["tipo"] == t)
    nomes = lambda lst, t: sorted(x["nome"] for x in lst if x["tipo"] == t)
    tipos = ("MN", "IE/LE", "IMS/ISS")
    return {
        "total_anterior": len(ant), "encerrados": len(enc), "novos": len(novos), "total_atualizado": len(atu),
        "atualizado_por_tipo": {t: cont(atu, t) for t in tipos},
        "anterior_por_tipo": {t: cont(ant, t) for t in tipos},
        "novos_por_tipo": {t: cont(novos, t) for t in tipos},
        "encerrados_por_tipo": {t: cont(enc, t) for t in tipos},
        "encerrados_lista": {t: nomes(enc, t) for t in tipos},
        "novos_lista": {t: nomes(novos, t) for t in tipos},
        "mn_detalhe": {"manutencao": sum(1 for x in atu if x["sub"] == "manutenção"),
                       "continua": sum(1 for x in atu if x["sub"] == "contínua")},
        "fora_lista": _fora_lista(todos, atu, fim),
        # conferência: todos os projetos em aberto com o saldo que falta receber
        "abertos_lista": sorted(({"tipo": x["tipo"], "sub": x["sub"], "nome": x["nome"], "saldo": x["saldo"],
                                  "aviso": x["aviso"]} for x in atu), key=lambda x: (x["tipo"], -x["saldo"])),
    }


# ------------------------------------------------------------------ relatório
def periodo(modo: str, ref: dt.date):
    if modo == "mes":
        return ref.replace(day=1), month_end(ref.year, ref.month)
    ini = ref - dt.timedelta(days=ref.weekday())          # segunda-feira
    return ini, ini + dt.timedelta(days=6)


def relatorio(con, inicio: str, fim: str, visao: str = "TOTAL"):
    visao = (visao or "TOTAL").upper()
    ini, end = parse_date(inicio), parse_date(fim)
    if ini is None or end is None or end < ini:
        raise ValueError("Período inválido.")
    hoje = dt.date.today()
    loaded = dre_mod.load_all(con)
    p, data = loaded
    ext = conciliacao.extrato_unificado(con)
    # a pagar = Custos + lançamentos antigos; a receber avulso = lançamentos. Os saldos de clientes vêm de Contas a receber (abaixo)
    lans = [l for l in conciliacao.lancamentos_com_status(con, ext=ext, hoje=hoje)
            if l["origem"] in ("lancamento", "custo") and (visao == "TOTAL" or l.get("empresa") == visao)]
    baixado = lambda l: str(l.get("status") or "").startswith(("Conciliado", "Baixado"))

    # ---- entradas
    receber = [l for l in lans if l.get("tipo") == "Receber" and l.get("valor_sinal") is not None]
    realizados = [l for l in receber if baixado(l) and (d := parse_date(l.get("data_baixa"))) and ini <= d <= end]
    corte = min(hoje, end)
    fim_mes = month_end(end.year, end.month)
    abertos = [l for l in receber if not baixado(l) and parse_date(l.get("vencimento"))]
    vencidos = [l for l in abertos if parse_date(l["vencimento"]) < corte]
    pendentes = [l for l in abertos if corte <= parse_date(l["vencimento"]) <= max(fim_mes, end)]
    # saldos de clientes (Contas a receber: projetos, contínua, ISS/IMS) somam-se aos lançamentos
    from . import contas as contas_mod
    cli = [i for i in contas_mod.itens(con, hoje)["itens"] if i["tipo"] == "receber" and i["origem"] != "lancamento"
           and (visao == "TOTAL" or i.get("empresa") == visao)]
    for i in cli:
        i["valor_sinal"] = i["valor"]
        i["_d"] = parse_date(i["data_efetiva"]) if i["data_efetiva"] else None
    realizados += [i for i in cli if i["status"] == "Baixado" and not i.get("historico")
                   and (d := parse_date(i.get("baixa_data"))) and ini <= d <= end]
    abertos_c = [i for i in cli if i["status"] != "Baixado"]
    vencidos += [i for i in abertos_c if i["_d"] and i["_d"] < corte]
    pendentes += [i for i in abertos_c if i["_d"] and corte <= i["_d"] <= max(fim_mes, end)]
    sem_prev = [i for i in abertos_c if not i["_d"]]
    for i in vencidos:
        if "vencimento" not in i or i.get("_d"):
            i["vencimento"] = i.get("data_efetiva") or i.get("vencimento")
    soma = lambda lst: round(sum(abs(l["valor_sinal"]) for l in lst), 2)
    qtd_nf, val_nf = kpis.sem_nf_ate(p, data, visao, end)

    # ---- saídas realizadas
    salvos = _grupos_salvos(con)
    pagos = [l for l in lans if l.get("tipo") == "Pagar" and l.get("valor_sinal") is not None and baixado(l)
             and (d := parse_date(l.get("data_baixa"))) and ini <= d <= end]
    grupos = {g: 0.0 for g in GRUPOS}
    detalhe = []
    for l in pagos:
        cat = l.get("categoria") or ""
        g = salvos.get(_norm(cat)) or grupo_padrao(cat, f'{l.get("fornecedor_cliente") or ""} {l.get("descricao") or ""}')
        v = abs(l["valor_sinal"])
        grupos[g] += v
        detalhe.append({"data": l.get("data_baixa"), "fornecedor": l.get("fornecedor_cliente"), "categoria": cat,
                        "grupo": g, "valor": round(v, 2), "automatico": _norm(cat) not in salvos})
    detalhe.sort(key=lambda x: (x["grupo"], x["data"] or ""))

    # ---- saldos (manuais) e caixa
    man = _get_manual(con, inicio, fim)
    saldos = {k: (man.get(k) or {}).get("valor") for k, _ in CONTAS}
    informados = [v for v in saldos.values() if v is not None]
    saldo_atual = round(sum(informados), 2) if informados else None
    ant_manual = (man.get("saldo_anterior") or {}).get("valor")
    ant_auto = None
    prev_fim = (ini - dt.timedelta(days=1)).isoformat()
    row = con.execute("SELECT inicio, fim FROM relatorio_manual WHERE fim=? AND chave LIKE 'saldo_%' "
                      "AND chave<>'saldo_anterior' LIMIT 1", (prev_fim,)).fetchone()
    if row:
        v = [r["valor"] for r in con.execute(
            "SELECT valor FROM relatorio_manual WHERE inicio=? AND fim=? AND chave LIKE 'saldo_%' AND chave<>'saldo_anterior'",
            (row["inicio"], row["fim"])) if r["valor"] is not None]
        ant_auto = round(sum(v), 2) if v else None
    saldo_anterior = ant_manual if ant_manual is not None else ant_auto

    # 1º/12/2026: recebido, pago e resultado de caixa pela conta única do banco (a mesma do Fluxo de caixa e da Análise
    # Controller). As listas abaixo continuam sendo o que já está conciliado com título.
    from . import banco_relatorios
    cx = banco_relatorios.caixa_realizado(con, ini.isoformat(), end.isoformat(), "" if visao == "TOTAL" else visao)
    cx.pop("linhas", None)

    return {
        "inicio": ini.isoformat(), "fim": end.isoformat(), "visao": visao, "caixa": cx,
        "contas": [{"chave": k, "nome": n, "valor": saldos[k]} for k, n in CONTAS],
        "saldo_atual": saldo_atual, "saldo_anterior": saldo_anterior,
        "saldo_anterior_origem": "manual" if ant_manual is not None else ("relatório anterior" if ant_auto is not None else None),
        "variacao_caixa": (round(saldo_atual - saldo_anterior, 2) if saldo_atual is not None and saldo_anterior is not None else None),
        "entradas": {
            "em_aberto": soma(pendentes) + soma(vencidos), "pendentes": soma(pendentes), "vencidos": soma(vencidos),
            "recebido_novo": soma(realizados), "realizados": soma(realizados),
            "sem_previsao": soma(sem_prev), "sem_previsao_qtd": len(sem_prev),
            "a_faturar": round(val_nf, 2), "a_faturar_qtd": qtd_nf,
            "vencidos_lista": [{"cliente": l.get("fornecedor_cliente"), "vencimento": l.get("vencimento"),
                                "valor": abs(l["valor_sinal"])} for l in sorted(vencidos, key=lambda x: x["vencimento"] or "")],
            "realizados_lista": [{"cliente": l.get("fornecedor_cliente") or l.get("cliente"), "data": l.get("data_baixa") or l.get("baixa_data"),
                                  "valor": abs(l["valor_sinal"])} for l in sorted(realizados, key=lambda x: str(x.get("data_baixa") or x.get("baixa_data") or ""))],
        },
        "saidas": {"grupos": [{"grupo": g, "valor": round(grupos[g], 2)} for g in GRUPOS],
                   "total": round(sum(grupos.values()), 2), "detalhe": detalhe},
        "projetos": _projetos_bloco(con, p, data, ini, end, visao),
        "tem_extrato": bool(ext),
        "grupos_disponiveis": GRUPOS,
    }
