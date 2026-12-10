"""Pessoas – presença e escala: locais possíveis (projetos e Escritório), grade do mês para a tela, escala (quem está
previsto em qual projeto por um período), presença prevista e confirmação, marcar a presença do dia (com locais e
horas extras) e alocar várias pessoas em vários dias de uma vez (sem sobrescrever o que já está marcado).
Separado do pessoas.py em 16/11/2026 sem mudar comportamento; o pessoas.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt

from . import db
from .util import num, parse_date
from .pessoas_base import ESCRITORIO, SITUACOES, TRABALHO, _dias, _no_mes, _vinculado, regras
from .pessoas_cadastro import funcionarios


def destinos(con):
    """Locais possíveis: Escritório + projetos de instalação e manutenção."""
    from . import estoque
    out = [{"valor": ESCRITORIO, "rotulo": "Escritório", "curto": "ESC", "tipo": "Escritório"}]
    for p in estoque.opcoes(con)["projetos"]:
        out.append({**p, "curto": (p["rotulo"].split(" ")[0] + " " + (p["rotulo"].split(" ")[1] if " " in p["rotulo"] else "")).strip()})
    return out


def grade(con, ano, mes):
    """Tudo para a tela de presença do mês: dias (com fim de semana/feriado), funcionários, marcações e o último
    local de cada pessoa (para sugerir no dia)."""
    ano, mes = int(ano), int(mes)
    fer = {r["data"]: r["nome"] for r in con.execute("SELECT * FROM feriados WHERE substr(data,1,7)=?", (f"{ano}-{mes:02d}",))}
    dias = [{"data": d.isoformat(), "dia": d.day, "semana": d.weekday(), "fim_semana": d.weekday() >= 5,
             "feriado": fer.get(d.isoformat())} for d in _dias(ano, mes)]
    funcs = [f for f in funcionarios(con) if f["ativo"] and _no_mes(f, ano, mes)]
    ini, fim = f"{ano}-{mes:02d}-01", f"{ano}-{mes:02d}-31"
    marc = {}
    for r in con.execute("SELECT * FROM presenca WHERE data BETWEEN ? AND ?", (ini, fim)):
        marc[f'{r["func_id"]}:{r["data"]}'] = {"situacao": r["situacao"], "obs": r["obs"], "locais": [], "horas_extra": r["horas_extra"] or 0,
                                               "atraso_min": r["atraso_min"] or 0}
    for r in con.execute("SELECT * FROM presenca_locais WHERE data BETWEEN ? AND ? ORDER BY destino", (ini, fim)):
        k = f'{r["func_id"]}:{r["data"]}'
        if k in marc:
            marc[k]["locais"].append(r["destino"])
    for f in funcs:
        f["vinculo"] = [d["data"] for d in dias if _vinculado(f, dt.date.fromisoformat(d["data"]))]
        ult = con.execute("SELECT data FROM presenca_locais WHERE func_id=? AND data < ? ORDER BY data DESC LIMIT 1", (f["id"], ini)).fetchone()
        f["ultimo_local"] = [r["destino"] for r in con.execute("SELECT destino FROM presenca_locais WHERE func_id=? AND data=?", (f["id"], ult["data"]))] if ult else []
    return {"ano": ano, "mes": mes, "dias": dias, "funcionarios": funcs, "marcacoes": marc,
            "situacoes": SITUACOES, "destinos": destinos(con), "regras": regras(db.get_params(con)),
            "previstos": {k: v for k, v in _previstos(con, funcs, [dt.date.fromisoformat(d["data"]) for d in dias], set(fer)).items() if k not in marc},
            "escala": escala_lista(con, ini, fim)}


# ------------------------------------------------------------------ escala por projeto (presença prevista)
def _previstos(con, funcs, dias, fer):
    """{'func:data': [locais]} dos dias úteis: o que a escala diz; sem escala, administrativo e comercial ficam no Escritório."""
    if not dias:
        return {}
    esc = {}
    for r in con.execute("SELECT * FROM escala WHERE de<=? AND ate>=? ORDER BY id", (dias[-1].isoformat(), dias[0].isoformat())):
        esc.setdefault(r["func_id"], []).append(r)
    out = {}
    for f in funcs:
        for d in dias:
            if d.weekday() >= 5 or d.isoformat() in fer or not _vinculado(f, d):
                continue
            locs = list(dict.fromkeys(r["destino"] for r in esc.get(f["id"], []) if r["de"] <= d.isoformat() <= r["ate"]))
            if not locs and f.get("area") in ("ADM", "COMERCIAL"):
                locs = [ESCRITORIO]
            if locs:
                out[f'{f["id"]}:{d.isoformat()}'] = locs
    return out


def escala_lista(con, de=None, ate=None):
    rot = {d["valor"]: d["rotulo"] for d in destinos(con)}
    nomes = {f["id"]: f["nome"] for f in funcionarios(con)}
    sql, args = "SELECT * FROM escala", []
    if de and ate:
        sql, args = sql + " WHERE de<=? AND ate>=?", [ate, de]
    return [{**dict(r), "nome": nomes.get(r["func_id"], "?"), "rotulo": rot.get(r["destino"], r["destino"])}
            for r in con.execute(sql + " ORDER BY de DESC, id DESC", args)]


def salvar_escala(con, d):
    """Põe uma ou mais pessoas num projeto/local por um período: {funcionarios: [ids], destino, de, ate}."""
    ini, fim = parse_date(d.get("de")), parse_date(d.get("ate"))
    if not ini or not fim or fim < ini:
        raise ValueError("Informe o período (de / até).")
    if (fim - ini).days > 366:
        raise ValueError("Período muito longo (máx. 1 ano).")
    dest = str(d.get("destino") or "")
    if dest not in {x["valor"] for x in destinos(con)}:
        raise ValueError("Escolha o projeto ou local.")
    fids = [int(x) for x in d.get("funcionarios") or []]
    validos = {f["id"] for f in funcionarios(con)}
    if not fids or any(f not in validos for f in fids):
        raise ValueError("Escolha pelo menos uma pessoa.")
    if dest != ESCRITORIO:                     # obra: ASO / NR-35 / NR-10 vencido não entra na escala (RH, 18/11/2026)
        from . import rh
        rh.checar_escala(con, fids, ini, fim)
    agora =dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with db.WRITE_LOCK:
        for fid in fids:
            con.execute("INSERT INTO escala (func_id, destino, de, ate, criado_em) VALUES (?,?,?,?,?)", (fid, dest, ini.isoformat(), fim.isoformat(), agora))
        con.commit()
    return {"criadas": len(fids)}


def excluir_escala(con, eid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM escala WHERE id=?", (int(eid),))
        con.commit()


def confirmar_previstos(con, de, ate, hoje=None):
    """Confirma como Presente, no local previsto, os dias do período (até hoje) que ainda não têm marcação."""
    hoje = hoje or dt.date.today()
    ini, fim = parse_date(de), parse_date(ate)
    if not ini or not fim or fim < ini or (fim - ini).days > 62:
        raise ValueError("Período inválido (máx. 2 meses).")
    fim = min(fim, hoje)
    if fim < ini:
        return {"confirmados": 0}
    dias = [ini + dt.timedelta(days=k) for k in range((fim - ini).days + 1)]
    fer = {r["data"] for r in con.execute("SELECT data FROM feriados")}
    ocupados = {f'{r["func_id"]}:{r["data"]}' for r in con.execute("SELECT func_id, data FROM presenca WHERE data BETWEEN ? AND ?", (ini.isoformat(), fim.isoformat()))}
    prev = _previstos(con, [f for f in funcionarios(con) if f["ativo"]], dias, fer)
    lista = [{"func_id": int(k.split(":")[0]), "data": k.split(":")[1], "situacao": "P", "locais": v} for k, v in prev.items() if k not in ocupados]
    marcar(con, lista)
    return {"confirmados": len(lista)}


def marcar(con, lista):
    """Grava marcações: [{func_id, data, situacao (None apaga), locais: [...], horas_extra, obs}]."""
    validos = {d["valor"] for d in destinos(con)}
    rg = regras(db.get_params(con))
    with db.WRITE_LOCK:
        for x in lista:
            fid, d = int(x.get("func_id") or 0), parse_date(x.get("data"))
            if not fid or not d:
                raise ValueError("Marcação inválida.")
            sit = x.get("situacao")
            con.execute("DELETE FROM presenca_locais WHERE func_id=? AND data=?", (fid, d.isoformat()))
            if not sit:
                con.execute("DELETE FROM presenca WHERE func_id=? AND data=?", (fid, d.isoformat()))
                continue
            if sit not in SITUACOES:
                raise ValueError("Situação inválida.")
            he = num(x.get("horas_extra")) if sit in TRABALHO else 0.0
            if he < 0 or he > 16:
                raise ValueError("Horas extras inválidas.")
            # atraso / saída antecipada em minutos (2/12/2026). Sem o campo na marcação, fica o que já estava gravado;
            # dia sem trabalho (falta, folga…) zera
            if sit not in TRABALHO:
                at = 0
            elif "atraso_min" in x:
                at = num(x.get("atraso_min"))
                jornada_min = (rg["jornada"] if sit == "P" else rg["meio"]) * 60
                if at < 0 or at > jornada_min or at != int(at):
                    raise ValueError("Atraso inválido: informe os minutos (até a jornada do dia).")
                at = int(at)
            else:
                at = None
            con.execute("INSERT INTO presenca (func_id, data, situacao, obs, horas_extra, atraso_min) VALUES (?,?,?,?,?,?) ON CONFLICT(func_id, data) "
                        "DO UPDATE SET situacao=excluded.situacao, obs=excluded.obs, horas_extra=excluded.horas_extra, "
                        "atraso_min=COALESCE(excluded.atraso_min, presenca.atraso_min)",
                        (fid, d.isoformat(), sit, (x.get("obs") or "").strip() or None, he or None, at))
            if sit in TRABALHO:
                for loc in dict.fromkeys(x.get("locais") or []):
                    if loc not in validos:
                        raise ValueError("Local inválido.")
                    con.execute("INSERT INTO presenca_locais (func_id, data, destino) VALUES (?,?,?) ON CONFLICT DO NOTHING", (fid, d.isoformat(), loc))
        con.commit()


def alocar(con, d):
    """Escala por período: várias pessoas, um ou mais locais, de/até. Por padrão só dias úteis e só onde não há marcação."""
    ini, fim = parse_date(d.get("de")), parse_date(d.get("ate"))
    if not ini or not fim or fim < ini:
        raise ValueError("Informe o período (de / até).")
    if (fim - ini).days > 62:
        raise ValueError("Período muito longo (máx. 2 meses por vez).")
    fids = [int(x) for x in d.get("funcionarios") or []]
    if not fids:
        raise ValueError("Escolha pelo menos uma pessoa.")
    sit = d.get("situacao") or "P"
    if sit in TRABALHO and any(x != ESCRITORIO for x in d.get("locais") or []):    # obra: documentos de segurança em dia
        from . import rh
        rh.checar_escala(con, fids, ini, fim)
    fer = {r["data"] for r in con.execute("SELECT data FROM feriados")}
    funcs = {f["id"]: f for f in funcionarios(con)}
    ocupados = {(r["func_id"], r["data"]) for r in con.execute("SELECT func_id, data FROM presenca WHERE data BETWEEN ? AND ?", (ini.isoformat(), fim.isoformat()))}
    lista = []
    dia = ini
    while dia <= fim:
        util = dia.weekday() < 5 and dia.isoformat() not in fer
        if util or d.get("fins_de_semana"):
            for fid in fids:
                f = funcs.get(fid)
                if f and _vinculado(f, dia) and (d.get("sobrescrever") or (fid, dia.isoformat()) not in ocupados):
                    lista.append({"func_id": fid, "data": dia.isoformat(), "situacao": sit, "locais": d.get("locais") or []})
        dia += dt.timedelta(days=1)
    marcar(con, lista)
    return {"marcados": len(lista)}
