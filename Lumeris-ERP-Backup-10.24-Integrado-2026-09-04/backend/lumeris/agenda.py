"""Rotina do financeiro: agenda (calendário de compromissos) e cronograma semanal (atividades com horário).

Agenda – compromissos em datas: uma vez, todo mês ou todo ano. No mensal o dia pode ser um dia fixo (1 a 31),
o N-ésimo dia útil ou o último dia útil; dia fixo que cai em fim de semana/feriado pode ser antecipado ou adiado.
Cronograma – cada rotina vale para um dia da semana, com horário e vigência (de/até). Mover "a partir de uma data"
encerra a rotina antiga na véspera e cria a nova: o histórico do que já foi feito fica preservado.
Cada ocorrência (compromisso do dia ou rotina do dia) pode ser marcada como feita, com quem fez e quando.

Agenda de cada login (8/12/2026): todo login tem a sua, qualquer que seja o departamento. Cada compromisso e rotina tem
um dono (dono_id = acesso_usuarios.id); cada pessoa vê o que é dela. O administrador e o master veem a de todos
("ver de") e podem travar a agenda de todos num período (bloqueio = 1, ex.: reunião geral): ninguém marca compromisso nem
tarefa do CRM dentro do horário travado. As tarefas do CRM entram sozinhas na agenda do responsável; concluir de um lado
conclui do outro. Compromissos antigos (sem dono) passaram para o master na migração; sem master, ficam com o administrador.
"""
from __future__ import annotations

import calendar
import datetime as dt

from . import db, trilha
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


# ------------------------------------------------------------------ agenda de cada login (8/12/2026)
COLUNAS = (("agenda_itens", "dono_id", "INTEGER"), ("agenda_itens", "bloqueio", "INTEGER DEFAULT 0"),
           ("agenda_itens", "hora_ini", "TEXT"), ("agenda_itens", "hora_fim", "TEXT"), ("agenda_itens", "ate_data", "TEXT"),
           ("agenda_rotinas", "dono_id", "INTEGER"))


def garantir(con) -> None:
    """Chamada no init_db. Acrescenta o dono e a trava; o que já existia passa para o master (sem master, o administrador)."""
    novas = False
    for tab, col, tipo in COLUNAS:
        cols = {r[1] for r in con.execute(f"PRAGMA table_info({tab})")}
        if cols and col not in cols:
            con.execute(f"ALTER TABLE {tab} ADD COLUMN {col} {tipo}")
            novas = novas or col == "dono_id"
    if novas:
        try:
            r = con.execute("SELECT id FROM acesso_usuarios WHERE tipo='master' AND bloqueado=0 ORDER BY id LIMIT 1").fetchone() \
                or con.execute("SELECT id FROM acesso_usuarios WHERE tipo='admin' ORDER BY id LIMIT 1").fetchone()
        except Exception:                          # banco sem a tabela de acesso ainda: ficam sem dono (o chefe vê)
            r = None
        if r:
            con.execute("UPDATE agenda_itens SET dono_id=? WHERE dono_id IS NULL AND COALESCE(bloqueio,0)=0", (r[0],))
            con.execute("UPDATE agenda_rotinas SET dono_id=? WHERE dono_id IS NULL", (r[0],))
    try:                                       # tarefas do CRM antigas: o responsável era só o nome; liga ao login de mesmo nome
        con.execute("UPDATE crm_atividades SET responsavel_id=(SELECT u.id FROM acesso_usuarios u WHERE u.nome=crm_atividades.responsavel) "
                    "WHERE responsavel_id IS NULL AND responsavel IS NOT NULL")
    except Exception:
        pass


def pessoas(con, so_equipe=False) -> list[dict]:
    """Logins que têm agenda (todos os ativos), para escolher o dono ou ver a agenda de alguém. so_equipe: só os que
    esta pessoa comanda (gestor de área: a equipe dele; acesso total: todos)."""
    try:
        rows = [{"id": r["id"], "nome": r["nome"]} for r in con.execute(
            "SELECT id, nome FROM acesso_usuarios WHERE bloqueado=0 ORDER BY nome COLLATE NOCASE")]
    except Exception:
        return []
    return [r for r in rows if trilha.na_equipe(r["id"])] if so_equipe else rows


def visiveis(con) -> list[dict]:
    """De quem dá para abrir a agenda: acesso total e "ver a agenda de todos" = todos; gestor de área = a equipe."""
    if trilha.chefe() or trilha.funcao("ver_agenda_todos"):
        return pessoas(con)
    return pessoas(con, so_equipe=True) if trilha.gestor() else []


def _eu():
    u = trilha.usuario()
    return u["id"] if u else None


def _dono(con, d, atual=None):
    """Dono do compromisso: o acesso total escolhe qualquer login; o gestor de área, alguém da equipe; os demais, só a si."""
    eu = _eu()
    if not trilha.chefe() and not trilha.gestor():
        return eu
    v = d.get("dono_id", atual if atual is not None else eu)
    if v in (None, ""):
        return None if eu is None else eu
    try:
        v = int(v)
    except (TypeError, ValueError):
        raise ValueError("Dono da agenda inválido.")
    if not con.execute("SELECT 1 FROM acesso_usuarios WHERE id=?", (v,)).fetchone():
        raise ValueError("Login não encontrado para esta agenda.")
    if not trilha.na_equipe(v):
        raise PermissionError("Esta pessoa não é da sua equipe.")
    return v


def _pode_mexer(row, acao="alterar"):
    if trilha.chefe():
        return
    if row.get("bloqueio"):
        if trilha.funcao("travar_agenda"):
            return
        raise PermissionError("Só quem tem acesso total ou a função \"Travar a agenda de todos\" mexe na trava da agenda.")
    if row.get("dono_id") is None or not trilha.na_equipe(row.get("dono_id")):
        raise PermissionError(f"Só o dono deste compromisso (ou o gestor da equipe dele) pode {acao}.")


def _hora_opc(v, nome):
    return _hora(v, nome) if str(v or "").strip() else None


def conflito(con, data, hora=None, ignorar=None):
    """Trava de agenda que pega esta data (e hora). Trava sem horário vale o dia inteiro; com horário, só a faixa."""
    data = parse_date(data)
    if not data:
        return None
    for r in con.execute("SELECT * FROM agenda_itens WHERE bloqueio=1 AND ativo=1 AND data<=? AND COALESCE(ate_data, data)>=?",
                         (data.isoformat(), data.isoformat())):
        if ignorar and r["id"] == ignorar:
            continue
        if not r["hora_ini"] or (hora and r["hora_ini"] <= hora < (r["hora_fim"] or "24:00")):
            return dict(r)
    return None


def checar_trava(con, data, hora=None, ignorar=None):
    b = conflito(con, data, hora, ignorar)
    if b:
        faixa = f"{b['hora_ini']} às {b['hora_fim']}" if b["hora_ini"] else "o dia todo"
        dd = parse_date(data)
        raise ValueError(f"Agenda travada em {dd.strftime('%d/%m/%Y')} ({faixa}): {b['titulo']}. Escolha outro dia ou horário.")


# ------------------------------------------------------------------ agenda: cadastro
def itens(con):
    return [dict(r) for r in con.execute("SELECT * FROM agenda_itens ORDER BY ativo DESC, rec, COALESCE(dia, 99), data, titulo COLLATE NOCASE")]


def salvar_item(con, d, iid=None):
    antes = None
    if iid:
        r = con.execute("SELECT * FROM agenda_itens WHERE id=?", (int(iid),)).fetchone()
        if not r:
            raise ValueError("Compromisso não encontrado.")
        antes = dict(r)
        _pode_mexer(antes)
    bloqueio = 1 if d.get("bloqueio") in (1, True, "1", "true") else 0
    if bloqueio and not trilha.funcao("travar_agenda"):
        raise PermissionError("Só quem tem acesso total ou a função \"Travar a agenda de todos\" trava a agenda de todos.")
    titulo = _txt(d.get("titulo"))
    if not titulo:
        raise ValueError("Informe o que precisa ser feito." if not bloqueio else "Informe o motivo da trava (ex.: reunião geral).")
    rec = d.get("rec") or "unica"
    if rec not in RECS:
        raise ValueError("Repetição inválida.")
    if bloqueio and rec != "unica":
        raise ValueError("A trava da agenda vale para uma data ou um período (sem repetição).")
    hi, hf = _hora_opc(d.get("hora_ini"), "Horário de início"), _hora_opc(d.get("hora_fim"), "Horário de fim")
    if bool(hi) != bool(hf) and bloqueio:
        raise ValueError("Informe o horário de início e de fim da trava (ou deixe os dois vazios para o dia todo).")
    if hi and hf and hf <= hi:
        raise ValueError("O horário de fim precisa ser depois do início.")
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
    ate_data = parse_date(d.get("ate_data")) if bloqueio else None
    if ate_data and data and ate_data < data:
        raise ValueError("O fim da trava é antes do início.")
    dono = None if bloqueio else _dono(con, d, antes["dono_id"] if antes else None)
    if not bloqueio and rec == "unica" and data:
        checar_trava(con, data, hi)
    nome_dono = None
    if dono:
        r = con.execute("SELECT nome FROM acesso_usuarios WHERE id=?", (dono,)).fetchone()
        nome_dono = r["nome"] if r else None
    vals = (titulo, _txt(d.get("descricao")), "Gestão" if bloqueio else (_txt(d.get("categoria")) or "Outros"), rec,
            data.isoformat() if data else None, dia, modo, ajuste,
            ini.isoformat() if ini else None, fim.isoformat() if fim else None, "Todos" if bloqueio else (nome_dono or _txt(d.get("responsavel"))),
            tela if tela in TELAS else "", 0 if d.get("ativo") in (0, False, "0") else 1, dono, bloqueio, hi, hf,
            ate_data.isoformat() if ate_data else None)
    with db.WRITE_LOCK:
        if iid:
            con.execute("UPDATE agenda_itens SET titulo=?, descricao=?, categoria=?, rec=?, data=?, dia=?, modo=?, ajuste=?, inicio=?, fim=?, "
                        "responsavel=?, tela=?, ativo=?, dono_id=?, bloqueio=?, hora_ini=?, hora_fim=?, ate_data=? WHERE id=?", vals + (int(iid),))
        else:
            iid = con.execute("INSERT INTO agenda_itens (titulo, descricao, categoria, rec, data, dia, modo, ajuste, inicio, fim, responsavel, tela, ativo, "
                              "dono_id, bloqueio, hora_ini, hora_fim, ate_data, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                              vals + (_agora(),)).lastrowid
        if bloqueio:
            trilha.registrar(con, "travar agenda" if not antes else "alterar trava da agenda", "agenda_itens", iid, antes,
                             {"titulo": titulo, "data": vals[4], "ate": vals[-1], "hora_ini": hi, "hora_fim": hf})
        con.commit()
    return iid


def excluir_item(con, iid):
    r = con.execute("SELECT * FROM agenda_itens WHERE id=?", (int(iid),)).fetchone()
    if not r:
        return
    _pode_mexer(dict(r), "excluir")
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
            "tela": tela if tela in TELAS else "", "ativo": 0 if g("ativo") in (0, False, "0") else 1, "dono_id": b.get("dono_id")}


def _com_dono(con, c, d, atual=None):
    c["dono_id"] = _dono(con, d, atual)
    if c["dono_id"]:
        r = con.execute("SELECT nome FROM acesso_usuarios WHERE id=?", (c["dono_id"],)).fetchone()
        if r:
            c["responsavel"] = r["nome"]
    return c


def _dia_semana(v):
    try:
        v = int(v)
    except (TypeError, ValueError):
        raise ValueError("Dia da semana inválido.")
    if not 0 <= v <= 6:
        raise ValueError("Dia da semana inválido.")
    return v


def _inserir_rotina(con, c, dia):
    return con.execute("INSERT INTO agenda_rotinas (titulo, descricao, categoria, dia_semana, hora_ini, hora_fim, de, ate, responsavel, tela, ativo, dono_id, criado_em) "
                       "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", (c["titulo"], c["descricao"], c["categoria"], dia, c["hora_ini"], c["hora_fim"], c["de"], c["ate"],
                                                             c["responsavel"], c["tela"], c["ativo"], c.get("dono_id"), _agora())).lastrowid


def criar_rotinas(con, d):
    """Cria a mesma atividade em um ou mais dias da semana: d['dias'] = [0..6] (0 = segunda)."""
    c = _com_dono(con, _campos_rotina(d), d)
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
    _pode_mexer(r)
    dia = _dia_semana(d["dia_semana"]) if "dia_semana" in d else r["dia_semana"]
    corte = parse_date(d.get("a_partir"))
    ini = parse_date(r["de"])
    if corte and (not ini or corte > ini):
        if r["ate"] and corte.isoformat() > r["ate"]:
            raise ValueError("A data de início da mudança é depois do fim da vigência desta rotina.")
        c = _com_dono(con, _campos_rotina({**d, "de": corte.isoformat(), "ate": d["ate"] if "ate" in d else r["ate"]}, r), d, r["dono_id"])
        with db.WRITE_LOCK:
            con.execute("UPDATE agenda_rotinas SET ate=? WHERE id=?", ((corte - dt.timedelta(days=1)).isoformat(), r["id"]))
            novo = _inserir_rotina(con, c, dia)
            con.commit()
        return novo
    c = _com_dono(con, _campos_rotina(d, r), d, r["dono_id"])
    with db.WRITE_LOCK:
        con.execute("UPDATE agenda_rotinas SET titulo=?, descricao=?, categoria=?, dia_semana=?, hora_ini=?, hora_fim=?, de=?, ate=?, responsavel=?, tela=?, ativo=?, dono_id=? "
                    "WHERE id=?", (c["titulo"], c["descricao"], c["categoria"], dia, c["hora_ini"], c["hora_fim"], c["de"], c["ate"], c["responsavel"],
                                   c["tela"], c["ativo"], c["dono_id"], r["id"]))
        con.commit()
    return r["id"]


def excluir_rotina(con, rid, a_partir=None):
    """Sem data: apaga a rotina e o histórico dela. Com data: encerra a rotina na véspera (o histórico fica)."""
    corte = parse_date(a_partir)
    r = con.execute("SELECT * FROM agenda_rotinas WHERE id=?", (int(rid),)).fetchone()
    if r:
        _pode_mexer(dict(r), "remover")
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
    if tipo == "crm" and ref:                 # tarefa do CRM: concluir aqui conclui lá
        from . import vendas_crm
        a = con.execute("SELECT responsavel_id FROM crm_atividades WHERE id=?", (ref,)).fetchone()
        if not a:
            raise ValueError("Tarefa não encontrada.")
        if not trilha.na_equipe(a["responsavel_id"]):
            raise PermissionError("Esta tarefa do CRM é de outra pessoa.")
        return vendas_crm.concluir_atividade(con, ref, {"reabrir": d.get("feito") in (False, 0, "0")})
    if tipo not in ("cal", "rot") or not ref or not data:
        raise ValueError("Marcação inválida.")
    tab = "agenda_itens" if tipo == "cal" else "agenda_rotinas"
    row = con.execute(f"SELECT * FROM {tab} WHERE id=?", (ref,)).fetchone()
    if not row:
        raise ValueError("Tarefa não encontrada.")
    row = dict(row)
    if row.get("bloqueio"):
        raise ValueError("A trava da agenda não é tarefa: não se marca como feita.")
    _pode_mexer(row, "marcar como feito")
    with db.WRITE_LOCK:
        if d.get("feito") in (False, 0, "0"):
            con.execute("DELETE FROM agenda_feitos WHERE tipo=? AND ref=? AND data=?", (tipo, ref, data.isoformat()))
        else:
            con.execute("INSERT INTO agenda_feitos (tipo, ref, data, por, obs, feito_em) VALUES (?,?,?,?,?,?) ON CONFLICT(tipo, ref, data) "
                        "DO UPDATE SET por=excluded.por, obs=excluded.obs, feito_em=excluded.feito_em",
                        (tipo, ref, data.isoformat(), trilha.autor(d.get("por")), _txt(d.get("obs")), _agora()))
        con.commit()


# ------------------------------------------------------------------ de quem é a agenda que está na tela
def _alvo(ver):
    """De quem é a agenda na tela: None = todos; um id; ou um conjunto de ids ("todos" do gestor = a equipe dele).
    O colaborador vê sempre a própria."""
    eu = _eu()
    todos = trilha.chefe() or trilha.funcao("ver_agenda_todos")
    if not todos and not trilha.gestor():
        return eu, False
    if ver == "todos" or (eu is None and not ver):
        return (None, True) if todos else (trilha.equipe(), False)
    if str(ver or "").isdigit():
        v = int(ver)
        if todos or trilha.na_equipe(v):
            return v, v == eu and trilha.chefe()
    return eu, trilha.chefe()


def _filtro(alvo, inclui_sem_dono):
    def ok(x):
        if x.get("bloqueio"):
            return True
        if alvo is None:
            return True
        if isinstance(alvo, set):
            return x.get("dono_id") in alvo
        return x.get("dono_id") == alvo or (inclui_sem_dono and x.get("dono_id") is None)
    return ok


def tarefas_crm(con, de, ate, alvo, hoje):
    """Tarefas do CRM do responsável no período (e as abertas que já venceram)."""
    sql = ("SELECT a.*, o.numero, o.cliente_nome FROM crm_atividades a JOIN crm_oportunidades o ON o.id=a.oportunidade_id "
           "WHERE COALESCE(a.agendada, CASE WHEN a.feito_em IS NULL THEN 1 ELSE 0 END)=1 AND a.data IS NOT NULL "
           "AND ((a.data BETWEEN ? AND ?) OR (a.feito_em IS NULL AND a.data < ?))")
    args = [de.isoformat(), ate.isoformat(), hoje.isoformat()]
    if isinstance(alvo, set):
        sql += f" AND a.responsavel_id IN ({','.join('?' * len(alvo))})"
        args.extend(sorted(alvo))
    elif alvo is not None:
        sql += " AND a.responsavel_id=?"
        args.append(alvo)
    out = []
    try:
        rows = list(con.execute(sql + " ORDER BY a.data, a.hora, a.id", args))
    except Exception:                          # banco antigo sem as colunas novas do CRM
        return out
    for a in rows:
        out.append({"tipo": "crm", "ref": a["id"], "data": a["data"], "titulo": f"{a['tipo'] or 'Tarefa'}: {a['descricao']}",
                    "descricao": f"{a['numero'] or 'OP'} · {a['cliente_nome']}", "categoria": "CRM", "responsavel": a["responsavel"],
                    "tela": "crm", "op_id": a["oportunidade_id"], "hora_ini": a["hora"], "feito": bool(a["feito_em"]), "por": None,
                    "feito_em": a["feito_em"], "obs": None, "atrasada": not a["feito_em"] and a["data"] < hoje.isoformat()})
    return out


# ------------------------------------------------------------------ consulta do período
def periodo(con, de, ate, hoje=None, dias_atraso=45, ver=None):
    """Tudo para a tela: cadastros, ocorrências do período (compromissos e rotinas, com o feito) e compromissos
    atrasados (venceram antes de hoje, nos últimos `dias_atraso` dias, e não foram marcados).
    Agenda de cada login: só o que é do dono escolhido (ver), mais as travas da agenda, que valem para todos."""
    hoje = hoje or dt.date.today()
    de, ate = parse_date(de), parse_date(ate)
    if not de or not ate or ate < de or (ate - de).days > 800:
        raise ValueError("Período inválido.")
    alvo, sem_dono = _alvo(ver)
    ok = _filtro(alvo, sem_dono)
    fer = _feriados(con)
    cal, rot = [x for x in itens(con) if ok(x)], [x for x in rotinas(con) if ok(x)]
    lim = hoje - dt.timedelta(days=dias_atraso)
    lo = min(de, lim)
    feitos = {(r["tipo"], r["ref"], r["data"]): dict(r) for r in con.execute("SELECT * FROM agenda_feitos WHERE data BETWEEN ? AND ?", (lo.isoformat(), ate.isoformat()))}

    def oc(tipo, x, d, extra=None):
        f = feitos.get((tipo, x["id"], d.isoformat()))
        return {"tipo": tipo, "ref": x["id"], "data": d.isoformat(), "titulo": x["titulo"], "descricao": x["descricao"], "categoria": x["categoria"],
                "responsavel": x["responsavel"], "tela": x["tela"], "feito": bool(f), "por": f["por"] if f else None, "feito_em": f["feito_em"] if f else None,
                "obs": f["obs"] if f else None, **(extra or {})}

    ocs, atrasadas, travas = [], [], []
    for it in cal:
        if not it["ativo"]:
            continue
        if it.get("bloqueio"):                 # trava: um dia ou um período, para todos
            d0, d1 = parse_date(it["data"]), parse_date(it.get("ate_data") or it["data"])
            d = max(d0, de) if d0 else None
            while d and d1 and d <= min(d1, ate):
                o = oc("cal", it, d, {"bloqueio": True, "hora_ini": it.get("hora_ini"), "hora_fim": it.get("hora_fim"), "atrasada": False})
                ocs.append(o)
                travas.append(o)
                d += dt.timedelta(days=1)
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
                    o = oc("rot", r, d, {"hora_ini": r["hora_ini"], "hora_fim": r["hora_fim"]})
                    # a rotina que cai dentro de uma trava aparece riscada: naquele horário a pessoa está na reunião
                    o["travada"] = any(t["data"] == o["data"] and (not t["hora_ini"] or (t["hora_ini"] < r["hora_fim"] and r["hora_ini"] < (t["hora_fim"] or "24:00")))
                                       for t in travas)
                    ocs.append(o)
        d += dt.timedelta(days=1)
    for t in tarefas_crm(con, de, ate, alvo, hoje):
        if de.isoformat() <= t["data"] <= ate.isoformat():
            ocs.append(t)
        if t["atrasada"] and t["data"] >= lim.isoformat():
            atrasadas.append(t)
    ocs.sort(key=lambda o: (o["data"], o.get("hora_ini") or "", o["titulo"]))
    atrasadas.sort(key=lambda o: o["data"])
    eu = trilha.usuario()
    return {"hoje": hoje.isoformat(), "de": de.isoformat(), "ate": ate.isoformat(), "itens": cal, "rotinas": rot, "ocorrencias": ocs, "atrasadas": atrasadas,
            "feriados": {r["data"]: r["nome"] for r in con.execute("SELECT data, nome FROM feriados WHERE data BETWEEN ? AND ?", (de.isoformat(), ate.isoformat()))},
            "categorias": CATEGORIAS, "telas": TELAS, "chefe": trilha.chefe(), "eu": eu["id"] if eu else None,
            "ver": "todos" if alvo is None or isinstance(alvo, set) else alvo, "pessoas": visiveis(con),
            # 8/12/2026: o que a tela libera (quadro de acessos)
            "pode_travar": trilha.funcao("travar_agenda"), "gestor": trilha.gestor(),
            "dono_opcoes": pessoas(con, so_equipe=True) if (trilha.chefe() or trilha.gestor()) else []}


def avisos(con, hoje=None) -> dict:
    """O sino do topo: compromissos e tarefas do CRM de hoje e atrasados do login, e as travas de hoje até 7 dias."""
    hoje = hoje or dt.date.today()
    p = periodo(con, hoje, hoje + dt.timedelta(days=7), hoje=hoje, ver="")
    pend = [o for o in p["ocorrencias"] if o["tipo"] in ("cal", "crm") and not o.get("bloqueio") and not o["feito"] and o["data"] == p["hoje"]]
    atras = [o for o in p["atrasadas"] if o["data"] < p["hoje"]]
    travas, vistos = [], set()
    for o in p["ocorrencias"]:
        if o.get("bloqueio") and o["ref"] not in vistos:
            vistos.add(o["ref"])
            travas.append(o)
    return {"hoje": p["hoje"], "agora": dt.datetime.now().strftime("%H:%M"), "tarefas": pend, "atrasadas": atras, "travas": travas,
            "total": len(pend) + len(atras)}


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
    if not trilha.chefe():
        raise PermissionError("O modelo sugerido (rotina do financeiro) só é carregado pelo administrador ou pelo master.")
    if qual in ("tudo", "agenda") and not con.execute("SELECT 1 FROM agenda_itens LIMIT 1").fetchone():
        for titulo, cat, modo, dia, tela, desc in MODELO_AGENDA:
            salvar_item(con, {"titulo": titulo, "categoria": cat, "rec": "mensal", "modo": modo, "dia": dia, "tela": tela, "descricao": desc})
            criou["agenda"] += 1
    if qual in ("tudo", "rotinas") and not con.execute("SELECT 1 FROM agenda_rotinas LIMIT 1").fetchone():
        for titulo, cat, dias, hi, hf, tela, desc in MODELO_ROTINAS:
            criou["rotinas"] += len(criar_rotinas(con, {"titulo": titulo, "categoria": cat, "dias": dias, "hora_ini": hi, "hora_fim": hf, "tela": tela, "descricao": desc}))
    return criou
