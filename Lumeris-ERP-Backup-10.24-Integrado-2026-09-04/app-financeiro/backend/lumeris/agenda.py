"""Rotina do financeiro: agenda (calendário de compromissos) e cronograma semanal (atividades com horário).

Agenda – compromissos em datas: uma vez, todo mês ou todo ano. No mensal o dia pode ser um dia fixo (1 a 31),
o N-ésimo dia útil ou o último dia útil; dia fixo que cai em fim de semana/feriado pode ser antecipado ou adiado.
Cronograma – cada rotina vale para um dia da semana, com horário e vigência (de/até). Mover "a partir de uma data"
encerra a rotina antiga na véspera e cria a nova: o histórico do que já foi feito fica preservado.
Cada ocorrência (compromisso do dia ou rotina do dia) pode ser marcada como feita, com quem fez e quando.
"""
from __future__ import annotations

import calendar
import datetime as dt

from . import db
from .util import parse_date

CATEGORIAS = ["Bancos", "Contas a pagar", "Contas a receber", "Faturamento", "Folha e RH", "Contabilidade", "Impostos", "Projetos", "Estoque", "Gestão", "Outros"]
RECS = ("unica", "mensal", "anual")
MODOS = ("dia", "dia_util", "ultimo_util")
AJUSTES = ("antecipar", "adiar", "manter")
# telas do sistema que uma tarefa pode abrir (chave do menu: rótulo)
TELAS = {"": "", "conciliacao": "Conciliação bancária", "pagar": "Contas a pagar", "receber": "Contas a receber", "continua": "Manutenção preventiva",
         "instalacao": "Projetos instalação", "manutencao": "Projetos manutenção", "projeto360": "Projeto 360°", "estoque": "Estoque de materiais",
         "presenca": "Controle de presença", "rh": "RH e Pessoas", "folha": "Folha de pagamento", "relatorio": "Relatório semanal / mensal", "painel": "Painel executivo",
         "dre": "DRE", "custos": "Contas fixas / variáveis", "fluxo": "Fluxo de caixa", "extrato": "Extrato de movimentações",
         "comercial": "Relatórios › Comercial"}


def _agora():
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def _txt(v):
    return (str(v or "")).strip() or None


def _hora(v, nome):
    s = str(v or "").strip()
    try:
        h, m = s.split(":")
        h, m = int(h), int(m)
        if not (0 <= h <= 23 and 0 <= m <= 59):
            raise ValueError
    except ValueError:
        raise ValueError(f"{nome} inválido (use HH:MM).")
    return f"{h:02d}:{m:02d}"


def _feriados(con):
    return {r["data"] for r in con.execute("SELECT data FROM feriados")}


def _util(d, fer):
    return d.weekday() < 5 and d.isoformat() not in fer


# ------------------------------------------------------------------ agenda: cadastro
def itens(con):
    return [dict(r) for r in con.execute("SELECT * FROM agenda_itens ORDER BY ativo DESC, rec, COALESCE(dia, 99), data, titulo COLLATE NOCASE")]


def salvar_item(con, d, iid=None):
    titulo = _txt(d.get("titulo"))
    if not titulo:
        raise ValueError("Informe o que precisa ser feito.")
    rec = d.get("rec") or "unica"
    if rec not in RECS:
        raise ValueError("Repetição inválida.")
    data = parse_date(d.get("data"))
    modo, dia = d.get("modo") or "dia", None
    if rec in ("unica", "anual"):
        if not data:
            raise ValueError("Informe a data.")
        modo = "dia"
    else:
        if modo not in MODOS:
            raise ValueError("Tipo de dia inválido.")
        if modo != "ultimo_util":
            try:
                dia = int(d.get("dia"))
            except (TypeError, ValueError):
                raise ValueError("Informe o dia do mês.")
            if not 1 <= dia <= (31 if modo == "dia" else 23):
                raise ValueError("Dia do mês inválido." if modo == "dia" else "O dia útil vai de 1 a 23.")
        data = None
    ajuste = d.get("ajuste") or "antecipar"
    if ajuste not in AJUSTES:
        raise ValueError("Ajuste de fim de semana inválido.")
    ini, fim = parse_date(d.get("inicio")), parse_date(d.get("fim"))
    if rec != "unica" and not ini and not iid:
        ini = dt.date.today()                       # não cobra o que venceu antes de a tarefa existir
    if ini and fim and fim < ini:
        raise ValueError("O fim da vigência é antes do início.")
    tela = d.get("tela") or ""
    vals = (titulo, _txt(d.get("descricao")), _txt(d.get("categoria")) or "Outros", rec, data.isoformat() if data else None, dia, modo, ajuste,
            ini.isoformat() if ini else None, fim.isoformat() if fim else None, _txt(d.get("responsavel")), tela if tela in TELAS else "",
            0 if d.get("ativo") in (0, False, "0") else 1)
    with db.WRITE_LOCK:
        if iid:
            con.execute("UPDATE agenda_itens SET titulo=?, descricao=?, categoria=?, rec=?, data=?, dia=?, modo=?, ajuste=?, inicio=?, fim=?, "
                        "responsavel=?, tela=?, ativo=? WHERE id=?", vals + (int(iid),))
        else:
            iid = con.execute("INSERT INTO agenda_itens (titulo, descricao, categoria, rec, data, dia, modo, ajuste, inicio, fim, responsavel, tela, ativo, criado_em) "
                              "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", vals + (_agora(),)).lastrowid
        con.commit()
    return iid


def excluir_item(con, iid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM agenda_feitos WHERE tipo='cal' AND ref=?", (int(iid),))
        con.execute("DELETE FROM agenda_itens WHERE id=?", (int(iid),))
        con.commit()


# ------------------------------------------------------------------ agenda: em que dia cai
def _dia_do_mes(it, ano, mes, fer):
    ult = calendar.monthrange(ano, mes)[1]
    if it["modo"] == "ultimo_util":
        d = dt.date(ano, mes, ult)
        while not _util(d, fer):
            d -= dt.timedelta(days=1)
        return d
    if it["modo"] == "dia_util":
        n, d = 0, dt.date(ano, mes, 1)
        while d.month == mes:
            if _util(d, fer):
                n += 1
                if n == it["dia"]:
                    return d
            d += dt.timedelta(days=1)
        return None                                   # o mês não tem tantos dias úteis
    d = dt.date(ano, mes, min(int(it["dia"] or 1), ult))
    passo = {"antecipar": -1, "adiar": 1}.get(it["ajuste"])
    while passo and not _util(d, fer):
        d += dt.timedelta(days=passo)
    return d


def _datas_item(it, de, ate, fer):
    """Datas em que o compromisso cai dentro de [de, ate], respeitando a vigência."""
    ini, fim = parse_date(it.get("inicio")), parse_date(it.get("fim"))
    lo, hi = max(de, ini) if ini else de, min(ate, fim) if fim else ate
    if hi < lo:
        return []
    out = []
    if it["rec"] == "unica":
        d = parse_date(it["data"])
        out = [d] if d else []
    elif it["rec"] == "anual":
        b = parse_date(it["data"])
        for ano in range(lo.year, hi.year + 1):
            out.append(dt.date(ano, b.month, min(b.day, calendar.monthrange(ano, b.month)[1])))
    else:
        # um mês antes e um depois: o ajuste de fim de semana pode empurrar a data para dentro (ou para fora) do período
        a, m = (lo.year, lo.month - 1) if lo.month > 1 else (lo.year - 1, 12)
        fim_am = (hi.year, hi.month + 1) if hi.month < 12 else (hi.year + 1, 1)
        while (a, m) <= fim_am:
            d = _dia_do_mes(it, a, m, fer)
            if d:
                out.append(d)
            a, m = (a, m + 1) if m < 12 else (a + 1, 1)
    return [d for d in out if lo <= d <= hi]


# ------------------------------------------------------------------ cronograma semanal
def rotinas(con):
    return [dict(r) for r in con.execute("SELECT * FROM agenda_rotinas ORDER BY dia_semana, hora_ini, titulo COLLATE NOCASE")]


def _campos_rotina(d, base=None):
    b = base or {}
    g = lambda k: d[k] if k in d else b.get(k)          # noqa: E731
    titulo = _txt(g("titulo"))
    if not titulo:
        raise ValueError("Informe a atividade.")
    hi, hf = _hora(g("hora_ini"), "Horário de início"), _hora(g("hora_fim"), "Horário de fim")
    if hf <= hi:
        raise ValueError("O horário de fim precisa ser depois do início.")
    de, ate = parse_date(g("de")), parse_date(g("ate"))
    if de and ate and ate < de:
        raise ValueError("O fim da vigência é antes do início.")
    tela = g("tela") or ""
    return {"titulo": titulo, "descricao": _txt(g("descricao")), "categoria": _txt(g("categoria")) or "Outros", "hora_ini": hi, "hora_fim": hf,
            "de": de.isoformat() if de else None, "ate": ate.isoformat() if ate else None, "responsavel": _txt(g("responsavel")),
            "tela": tela if tela in TELAS else "", "ativo": 0 if g("ativo") in (0, False, "0") else 1}


def _dia_semana(v):
    try:
        v = int(v)
    except (TypeError, ValueError):
        raise ValueError("Dia da semana inválido.")
    if not 0 <= v <= 6:
        raise ValueError("Dia da semana inválido.")
    return v


def _inserir_rotina(con, c, dia):
    return con.execute("INSERT INTO agenda_rotinas (titulo, descricao, categoria, dia_semana, hora_ini, hora_fim, de, ate, responsavel, tela, ativo, criado_em) "
                       "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", (c["titulo"], c["descricao"], c["categoria"], dia, c["hora_ini"], c["hora_fim"], c["de"], c["ate"],
                                                           c["responsavel"], c["tela"], c["ativo"], _agora())).lastrowid


def criar_rotinas(con, d):
    """Cria a mesma atividade em um ou mais dias da semana: d['dias'] = [0..6] (0 = segunda)."""
    c = _campos_rotina(d)
    dias = sorted({_dia_semana(x) for x in (d.get("dias") or [])})
    if not dias:
        raise ValueError("Escolha pelo menos um dia da semana.")
    with db.WRITE_LOCK:
        ids = [_inserir_rotina(con, c, dia) for dia in dias]
        con.commit()
    return ids


def salvar_rotina(con, rid, d):
    """Altera uma rotina. Com d['a_partir'] (data), a mudança vale daquela data em diante: a rotina atual é encerrada
    na véspera e nasce uma nova, de modo que as semanas anteriores continuam como estavam."""
    r = con.execute("SELECT * FROM agenda_rotinas WHERE id=?", (int(rid),)).fetchone()
    if not r:
        raise ValueError("Rotina não encontrada.")
    r = dict(r)
    dia = _dia_semana(d["dia_semana"]) if "dia_semana" in d else r["dia_semana"]
    corte = parse_date(d.get("a_partir"))
    ini = parse_date(r["de"])
    if corte and (not ini or corte > ini):
        if r["ate"] and corte.isoformat() > r["ate"]:
            raise ValueError("A data de início da mudança é depois do fim da vigência desta rotina.")
        c = _campos_rotina({**d, "de": corte.isoformat(), "ate": d["ate"] if "ate" in d else r["ate"]}, r)
        with db.WRITE_LOCK:
            con.execute("UPDATE agenda_rotinas SET ate=? WHERE id=?", ((corte - dt.timedelta(days=1)).isoformat(), r["id"]))
            novo = _inserir_rotina(con, c, dia)
            con.commit()
        return novo
    c = _campos_rotina(d, r)
    with db.WRITE_LOCK:
        con.execute("UPDATE agenda_rotinas SET titulo=?, descricao=?, categoria=?, dia_semana=?, hora_ini=?, hora_fim=?, de=?, ate=?, responsavel=?, tela=?, ativo=? "
                    "WHERE id=?", (c["titulo"], c["descricao"], c["categoria"], dia, c["hora_ini"], c["hora_fim"], c["de"], c["ate"], c["responsavel"],
                                   c["tela"], c["ativo"], r["id"]))
        con.commit()
    return r["id"]


def excluir_rotina(con, rid, a_partir=None):
    """Sem data: apaga a rotina e o histórico dela. Com data: encerra a rotina na véspera (o histórico fica)."""
    corte = parse_date(a_partir)
    with db.WRITE_LOCK:
        if corte:
            con.execute("UPDATE agenda_rotinas SET ate=? WHERE id=?", ((corte - dt.timedelta(days=1)).isoformat(), int(rid)))
        else:
            con.execute("DELETE FROM agenda_feitos WHERE tipo='rot' AND ref=?", (int(rid),))
            con.execute("DELETE FROM agenda_rotinas WHERE id=?", (int(rid),))
        con.commit()


# ------------------------------------------------------------------ feito / não feito
def marcar(con, d):
    tipo, ref, data = d.get("tipo"), int(d.get("ref") or 0), parse_date(d.get("data"))
    if tipo not in ("cal", "rot") or not ref or not data:
        raise ValueError("Marcação inválida.")
    tab = "agenda_itens" if tipo == "cal" else "agenda_rotinas"
    if not con.execute(f"SELECT 1 FROM {tab} WHERE id=?", (ref,)).fetchone():
        raise ValueError("Tarefa não encontrada.")
    with db.WRITE_LOCK:
        if d.get("feito") in (False, 0, "0"):
            con.execute("DELETE FROM agenda_feitos WHERE tipo=? AND ref=? AND data=?", (tipo, ref, data.isoformat()))
        else:
            con.execute("INSERT INTO agenda_feitos (tipo, ref, data, por, obs, feito_em) VALUES (?,?,?,?,?,?) ON CONFLICT(tipo, ref, data) "
                        "DO UPDATE SET por=excluded.por, obs=excluded.obs, feito_em=excluded.feito_em",
                        (tipo, ref, data.isoformat(), _txt(d.get("por")), _txt(d.get("obs")), _agora()))
        con.commit()


# ------------------------------------------------------------------ consulta do período
def periodo(con, de, ate, hoje=None, dias_atraso=45):
    """Tudo para a tela: cadastros, ocorrências do período (compromissos e rotinas, com o feito) e compromissos
    atrasados (venceram antes de hoje, nos últimos `dias_atraso` dias, e não foram marcados)."""
    hoje = hoje or dt.date.today()
    de, ate = parse_date(de), parse_date(ate)
    if not de or not ate or ate < de or (ate - de).days > 800:
        raise ValueError("Período inválido.")
    fer = _feriados(con)
    cal, rot = itens(con), rotinas(con)
    lim = hoje - dt.timedelta(days=dias_atraso)
    lo = min(de, lim)
    feitos = {(r["tipo"], r["ref"], r["data"]): dict(r) for r in con.execute("SELECT * FROM agenda_feitos WHERE data BETWEEN ? AND ?", (lo.isoformat(), ate.isoformat()))}

    def oc(tipo, x, d, extra=None):
        f = feitos.get((tipo, x["id"], d.isoformat()))
        return {"tipo": tipo, "ref": x["id"], "data": d.isoformat(), "titulo": x["titulo"], "descricao": x["descricao"], "categoria": x["categoria"],
                "responsavel": x["responsavel"], "tela": x["tela"], "feito": bool(f), "por": f["por"] if f else None, "feito_em": f["feito_em"] if f else None,
                "obs": f["obs"] if f else None, **(extra or {})}

    ocs, atrasadas = [], []
    for it in cal:
        if not it["ativo"]:
            continue
        for d in _datas_item(it, lo, ate, fer):
            o = oc("cal", it, d, {"rec": it["rec"]})
            o["atrasada"] = d < hoje and not o["feito"]
            if de <= d <= ate:
                ocs.append(o)
            if o["atrasada"] and d >= lim:
                atrasadas.append(o)
    d = de
    while d <= ate:
        if d.isoformat() not in fer:
            for r in rot:
                if r["ativo"] and r["dia_semana"] == d.weekday() and (not r["de"] or r["de"] <= d.isoformat()) and (not r["ate"] or d.isoformat() <= r["ate"]):
                    ocs.append(oc("rot", r, d, {"hora_ini": r["hora_ini"], "hora_fim": r["hora_fim"]}))
        d += dt.timedelta(days=1)
    ocs.sort(key=lambda o: (o["data"], o.get("hora_ini") or "", o["titulo"]))
    atrasadas.sort(key=lambda o: o["data"])
    return {"hoje": hoje.isoformat(), "de": de.isoformat(), "ate": ate.isoformat(), "itens": cal, "rotinas": rot, "ocorrencias": ocs, "atrasadas": atrasadas,
            "feriados": {r["data"]: r["nome"] for r in con.execute("SELECT data, nome FROM feriados WHERE data BETWEEN ? AND ?", (de.isoformat(), ate.isoformat()))},
            "categorias": CATEGORIAS, "telas": TELAS}


# ------------------------------------------------------------------ modelo inicial (só entra a pedido, e só no que estiver vazio)
MODELO_AGENDA = [
    ("Gerar boletos e NFs das manutenções contínuas", "Faturamento", "dia_util", 1, "continua",
     "Conferir os contratos ativos em Manutenção contínua, emitir a NF de cada um e gerar o boleto com o vencimento do contrato."),
    ("Pedir os documentos do mês à contabilidade", "Contabilidade", "dia", 25, "",
     "Solicitar guias, folha e demais documentos do mês. Ao receber, lançar os valores em RH › Folha (campos da contabilidade)."),
    ("Enviar o pagamento do cartão Flash", "Folha e RH", "ultimo_util", None, "folha",
     "Carga do cartão Flash dos cooperados referente ao mês seguinte, faturada a partir do fechamento do dia 25."),
    ("Fechar o cartão Flash do mês seguinte e pedir o faturamento", "Folha e RH", "dia", 25, "folha",
     "Conferir os valores em Folha de pagamento › Flash · dia 25 e pedir o faturamento. O pagamento sai no último dia útil."),
    ("Fechar a folha dos cooperados e enviar à cooperativa", "Folha e RH", "dia", 1, "folha",
     "Folha de pagamento › Cooperados · fechamento dia 01: conferir a presença do mês, copiar o total e enviar à cooperativa (pagamento dia 5)."),
    ("Fechamento do mês: presença, folha e relatório mensal", "Gestão", "dia_util", 3, "folha",
     "Seguir os 5 passos de Folha de pagamento › Resumo e contas a pagar e depois salvar o Relatório mensal com os saldos dos bancos."),
]
MODELO_ROTINAS = [
    ("Conciliação bancária", "Bancos", [0, 1, 2, 3, 4], "08:00", "09:00", "conciliacao", "Importar o extrato de cada conta e conciliar todas as linhas pendentes."),
    ("Contas a pagar", "Contas a pagar", [0, 1, 2, 3, 4], "09:00", "10:00", "pagar", "Conferir o que vence hoje e nos próximos dias, programar e dar baixa nos pagamentos."),
    ("Contas a receber", "Contas a receber", [0, 1, 2, 3, 4], "10:00", "11:00", "receber", "Conferir recebimentos do dia, cobrar os vencidos e atualizar previsões."),
    ("Emissão de notas fiscais", "Faturamento", [1, 3], "11:00", "12:00", "projeto360", "Emitir as NFs dos projetos concluídos e atualizar a situação da nota no cadastro."),
    ("Estoque", "Estoque", [0, 2], "14:00", "15:00", "estoque", "Lançar retiradas e notas de compra, conferir a aba Reposição e os saldos negativos."),
    ("Manutenção dos projetos", "Projetos", [1, 3], "14:00", "15:30", "projeto360", "Atualizar status, custos e a lista “o que falta” de cada projeto em aberto."),
    ("Manutenção das pastas de projetos", "Projetos", [2], "15:00", "16:00", "", "Organizar contratos, NFs e comprovantes nas pastas de cada projeto."),
    ("Melhorias de processos", "Gestão", [4], "14:00", "15:30", "", "Revisar o que travou na semana e ajustar rotinas, modelos e cadastros."),
    ("Fechamento semanal", "Gestão", [4], "15:30", "17:00", "relatorio", "Salvar o Relatório semanal com os saldos dos bancos e conferir o Painel executivo."),
]


def carregar_modelo(con, qual="tudo"):
    """Cria o modelo sugerido. Só preenche a parte (agenda / cronograma) que ainda estiver vazia."""
    criou = {"agenda": 0, "rotinas": 0}
    if qual in ("tudo", "agenda") and not con.execute("SELECT 1 FROM agenda_itens LIMIT 1").fetchone():
        for titulo, cat, modo, dia, tela, desc in MODELO_AGENDA:
            salvar_item(con, {"titulo": titulo, "categoria": cat, "rec": "mensal", "modo": modo, "dia": dia, "tela": tela, "descricao": desc})
            criou["agenda"] += 1
    if qual in ("tudo", "rotinas") and not con.execute("SELECT 1 FROM agenda_rotinas LIMIT 1").fetchone():
        for titulo, cat, dias, hi, hf, tela, desc in MODELO_ROTINAS:
            criou["rotinas"] += len(criar_rotinas(con, {"titulo": titulo, "categoria": cat, "dias": dias, "hora_ini": hi, "hora_fim": hf, "tela": tela, "descricao": desc}))
    return criou
