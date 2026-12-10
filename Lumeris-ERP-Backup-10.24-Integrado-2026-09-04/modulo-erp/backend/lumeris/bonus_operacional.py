"""Bonificação operacional (4/12/2026, Pessoas › Bonificação operacional). Regras do usuário:

- Vale para as obras de INSTALAÇÃO com entrega técnica no mês ("Data de conclusão (entrega técnica)" do cadastro) e
  conta pelo "Nº de módulos" do projeto. Começa em novembro/2026 (param bonus_inicio); antes valia a planilha Bônus 2026.
- Participantes (lista editável, valor com vigência "a partir de"):
    coordenador  (Clayton) recebe pelos módulos de TODAS as obras do mês + um valor por obra homologada no mês;
    ajudante     recebe pelos módulos das obras em que aparece no Controle de presença;
    terceiro     (Gustavo, Railan) é marcado na obra; o valor é o campo "Instalação" do projeto (o mesmo que já vai à DRE
                 na linha 20). Obra sem Instalação: módulos × valor do terceiro, gravado no projeto ao marcar.
  Em cada obra dá para incluir ou tirar qualquer participante.
- Homologação: cadastro do projeto "Homologado" (Sim/Não) + data; conta no mês da data.
- Descontos por pessoa e mês (KM etc.); total negativo passa para o mês seguinte.
- Não gera conta a pagar. A parte da equipe própria (coordenador e ajudantes) entra no custo da obra e na DRE, linha 73
  (Bonificação da equipe de instalação), no mês da entrega técnica (homologação: no mês da homologação), na empresa
  da obra. Terceiros não entram de novo: já estão na linha 20 pelo campo Instalação. Descontos só mudam o valor a pagar."""
from __future__ import annotations

import calendar
import datetime as dt

from . import db
from .util import num, parse_date

PAPEIS = {"coordenador": "Coordenador (todas as obras + homologação)", "ajudante": "Ajudante (obras em que trabalhou)",
          "terceiro": "Terceiro (valor da Instalação do projeto)"}
COD_DRE = 73
INICIO_PADRAO = "2026-11"


def _r2(v):
    return round(float(v) + 0.0, 2)


def _inicio(p) -> tuple[int, int]:
    s = str(p.get("bonus_inicio") or INICIO_PADRAO)
    try:
        return int(s[:4]), int(s[5:7])
    except ValueError:
        return 2026, 11


def _prox(a, m):
    return (a + 1, 1) if m == 12 else (a, m + 1)


def _mes_de(d) -> tuple[int, int] | None:
    d = parse_date(d)
    return (d.year, d.month) if d else None


# ------------------------------------------------------------------ cadastro (participantes, valores, obra, descontos)
def participantes(con) -> list[dict]:
    vals = {}
    for r in con.execute("SELECT * FROM bonus_valores ORDER BY inicio"):
        vals.setdefault(r["part_id"], []).append(dict(r))
    out = []
    for r in con.execute("SELECT * FROM bonus_participantes ORDER BY ativo DESC, COALESCE(ordem, 99), id"):
        d = dict(r)
        d["valores"] = vals.get(r["id"], [])
        out.append(d)
    return out


def _valor_em(part, data: str) -> dict:
    """Valores em vigor numa data (o último 'a partir de' até ela). Sem nenhum: zero."""
    v = {"valor_modulo": 0.0, "valor_homologacao": 0.0}
    for x in part["valores"]:
        if x["inicio"] <= (data or "")[:10]:
            v = {"valor_modulo": num(x["valor_modulo"]), "valor_homologacao": num(x["valor_homologacao"])}
    return v


def salvar_participante(con, d: dict) -> int:
    nome = " ".join(str(d.get("nome") or "").split())[:80]
    papel = d.get("papel")
    if not nome:
        raise ValueError("Informe o nome.")
    if papel not in PAPEIS:
        raise ValueError("Papel inválido.")
    fid = d.get("func_id")
    fid = int(fid) if str(fid or "").isdigit() else None
    if papel == "ajudante" and not fid:
        raise ValueError("Escolha o funcionário: o ajudante recebe pelas obras em que aparece no Controle de presença.")
    ativo = 0 if d.get("ativo") in (0, "0", False) else 1
    with db.WRITE_LOCK:
        pid = d.get("id")
        if pid:
            con.execute("UPDATE bonus_participantes SET nome=?, papel=?, func_id=?, ativo=? WHERE id=?", (nome, papel, fid, ativo, int(pid)))
        else:
            pid = con.execute("INSERT INTO bonus_participantes (nome, papel, func_id, ativo, criado_em) VALUES (?,?,?,?,?)",
                              (nome, papel, fid, ativo, dt.datetime.now().isoformat(timespec="seconds"))).lastrowid
        con.commit()
    if d.get("valor_modulo") not in (None, "") and not d.get("id"):
        salvar_valor(con, {"part_id": pid, "inicio": d.get("inicio"), "valor_modulo": d.get("valor_modulo"),
                           "valor_homologacao": d.get("valor_homologacao")})
    return int(pid)


def excluir_participante(con, pid: int) -> None:
    with db.WRITE_LOCK:
        for t in ("bonus_valores", "bonus_obra", "bonus_descontos"):
            con.execute(f"DELETE FROM {t} WHERE part_id=?", (pid,))
        con.execute("DELETE FROM bonus_participantes WHERE id=?", (pid,))
        con.commit()


def salvar_valor(con, d: dict) -> None:
    pid = int(d.get("part_id") or 0)
    ini = parse_date(d.get("inicio"))
    if not ini:
        raise ValueError("Informe a data em que o valor passa a valer.")
    if not con.execute("SELECT 1 FROM bonus_participantes WHERE id=?", (pid,)).fetchone():
        raise ValueError("Participante não encontrado.")
    vm, vh = num(d.get("valor_modulo")), num(d.get("valor_homologacao"))
    if vm < 0 or vh < 0:
        raise ValueError("Valor não pode ser negativo.")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO bonus_valores (part_id, inicio, valor_modulo, valor_homologacao) VALUES (?,?,?,?) "
                    "ON CONFLICT(part_id, inicio) DO UPDATE SET valor_modulo=excluded.valor_modulo, valor_homologacao=excluded.valor_homologacao",
                    (pid, ini.isoformat(), vm, vh))
        con.commit()


def excluir_valor(con, vid: int) -> None:
    with db.WRITE_LOCK:
        con.execute("DELETE FROM bonus_valores WHERE id=?", (vid,))
        con.commit()


def marcar_obra(con, d: dict) -> None:
    """Inclui ou tira um participante de uma obra (vazio = volta à regra). Terceiro marcado numa obra sem Instalação:
    grava módulos × valor do terceiro no campo Instalação do projeto (é o que vai à DRE na linha 20)."""
    ref, pid = int(d.get("ref") or 0), int(d.get("part_id") or 0)
    inc = d.get("incluido")
    part = next((x for x in participantes(con) if x["id"] == pid), None)
    obra = con.execute("SELECT * FROM instalacao WHERE id=?", (ref,)).fetchone()
    if not part or not obra:
        raise ValueError("Obra ou participante não encontrado.")
    with db.WRITE_LOCK:
        if inc in (None, ""):
            con.execute("DELETE FROM bonus_obra WHERE ref=? AND part_id=?", (ref, pid))
        else:
            con.execute("INSERT INTO bonus_obra (ref, part_id, incluido) VALUES (?,?,?) ON CONFLICT(ref, part_id) DO UPDATE SET incluido=excluded.incluido",
                        (ref, pid, 1 if inc in (1, "1", True) else 0))
        con.commit()
    if part["papel"] == "terceiro" and inc in (1, "1", True) and num(obra["instalacao"]) <= 0:
        v = num(obra["modulos"]) * _valor_em(part, obra["data_conclusao"] or "")["valor_modulo"]
        if v > 0:
            salvar_projeto(con, {"ref": ref, "instalacao": _r2(v)})


def salvar_desconto(con, d: dict) -> None:
    a, m, pid = int(d.get("ano")), int(d.get("mes")), int(d.get("part_id") or 0)
    v = d.get("valor")
    with db.WRITE_LOCK:
        if v in (None, "") and not str(d.get("obs") or "").strip():
            con.execute("DELETE FROM bonus_descontos WHERE ano=? AND mes=? AND part_id=?", (a, m, pid))
        else:
            con.execute("INSERT INTO bonus_descontos (ano, mes, part_id, valor, obs) VALUES (?,?,?,?,?) ON CONFLICT(ano, mes, part_id) "
                        "DO UPDATE SET valor=excluded.valor, obs=excluded.obs", (a, m, pid, -abs(num(v)), str(d.get("obs") or "").strip()[:200] or None))
        con.commit()


CAMPOS_PROJETO = ("modulos", "homologado", "data_homologacao", "instalacao")


def salvar_projeto(con, d: dict) -> None:
    """Campos do cadastro da obra que a tela do bônus deixa mudar: módulos, homologado (+ data) e Instalação (terceiro)."""
    from . import tables
    ref = int(d.get("ref") or 0)
    if not con.execute("SELECT 1 FROM instalacao WHERE id=?", (ref,)).fetchone():
        raise ValueError("Obra não encontrada.")
    pay = {k: d[k] for k in CAMPOS_PROJETO if k in d}
    if "homologado" in pay:
        h = str(pay["homologado"] or "").strip().capitalize()
        pay["homologado"] = h if h in ("Sim", "Não") else None
        if h == "Sim" and not d.get("data_homologacao"):
            atual = con.execute("SELECT data_homologacao FROM instalacao WHERE id=?", (ref,)).fetchone()[0]
            pay["data_homologacao"] = atual or dt.date.today().isoformat()
        if h != "Sim":
            pay["data_homologacao"] = None
    tables.update(con, "instalacao", ref, pay)


# ------------------------------------------------------------------ cálculo
def _base(con):
    p = db.get_params(con)
    parts = participantes(con)
    obras = [dict(r) for r in con.execute("SELECT id, id_projeto, cliente, data_conclusao, modulos, equipe, empresa, instalacao, "
                                          "homologado, data_homologacao FROM instalacao")]
    pres = {}
    for r in con.execute("SELECT DISTINCT func_id, destino FROM presenca_locais WHERE destino LIKE 'instalacao:%'"):
        ref = r["destino"].partition(":")[2]
        if ref.isdigit():
            pres.setdefault(int(ref), set()).add(r["func_id"])
    marc = {(r["ref"], r["part_id"]): r["incluido"] for r in con.execute("SELECT * FROM bonus_obra")}
    # 4/12/2026 (usuário): funcionário desligado não aparece no bônus (nem conta no custo) a partir do mês da saída
    funcs = {r["id"]: dict(r) for r in con.execute("SELECT id, ativo, desligamento FROM funcionarios")}
    for x in parts:
        f = funcs.get(x.get("func_id")) if x.get("func_id") else None
        x["_saida"] = None if f is None else (dt.date.min if not f["ativo"] and not parse_date(f["desligamento"]) else parse_date(f["desligamento"]))
    return p, parts, obras, pres, marc


def _no_quadro(x, a, m) -> bool:
    """Participante ativo e não desligado até o fim do mês (a, m)."""
    fim = dt.date(a, m, calendar.monthrange(a, m)[1])
    return bool(x["ativo"]) and (x.get("_saida") is None or x["_saida"] > fim)


def _celula(part, o, pres, marc):
    """(incluído, padrão da regra) do participante na obra."""
    if part["papel"] == "coordenador":
        padrao = True
    elif part["papel"] == "ajudante":
        padrao = part.get("func_id") in pres.get(o["id"], set())
    else:
        padrao = False
    m = marc.get((o["id"], part["id"]))
    return (padrao if m is None else bool(m)), padrao


def _bruto_mes(base, a, m):
    """Obras, homologações e o bruto de cada participante no mês (sem descontos)."""
    p, parts, obras, pres, marc = base
    ini = _inicio(p)
    vale = (a, m) >= ini
    ativos = [x for x in parts if _no_quadro(x, a, m)]
    do_mes = sorted([o for o in obras if _mes_de(o["data_conclusao"]) == (a, m)], key=lambda o: (o["data_conclusao"], o["id"])) if vale else []
    linhas = []
    pp = {x["id"]: {"modulos": 0.0, "obras": 0, "valor_obras": 0.0, "homologacoes": 0, "valor_homologacao": 0.0} for x in parts}
    for o in do_mes:
        mod = num(o["modulos"])
        cel = {}
        for x in ativos:
            inc, padrao = _celula(x, o, pres, marc)
            vm = _valor_em(x, o["data_conclusao"])["valor_modulo"]
            if x["papel"] == "terceiro":
                v = num(o["instalacao"]) if inc else 0.0
            else:
                v = mod * vm if inc else 0.0
            cel[x["id"]] = {"incluido": inc, "padrao": padrao, "valor": _r2(v), "taxa": vm,
                            "na_presenca": x.get("func_id") in pres.get(o["id"], set())}
            if inc:
                pp[x["id"]]["modulos"] += mod if x["papel"] != "terceiro" else 0
                pp[x["id"]]["obras"] += 1
                pp[x["id"]]["valor_obras"] += v
        linhas.append({"id": o["id"], "id_projeto": o["id_projeto"], "cliente": o["cliente"], "data": o["data_conclusao"],
                       "modulos": o["modulos"], "equipe": o["equipe"], "empresa": o["empresa"], "instalacao": o["instalacao"],
                       "homologado": o["homologado"], "data_homologacao": o["data_homologacao"], "celulas": cel})
    homolog = sorted([o for o in obras if vale and str(o["homologado"] or "") == "Sim" and _mes_de(o["data_homologacao"]) == (a, m)],
                     key=lambda o: (o["data_homologacao"], o["id"]))
    for x in ativos:
        if x["papel"] == "coordenador":
            for o in homolog:
                pp[x["id"]]["homologacoes"] += 1
                pp[x["id"]]["valor_homologacao"] += _valor_em(x, o["data_homologacao"])["valor_homologacao"]
    return linhas, homolog, pp, vale


def calcular(con, ano, mes) -> dict:
    a, m = int(ano), int(mes)
    base = _base(con)
    p, parts = base[0], base[1]
    ini = _inicio(p)
    desc = {}
    for r in con.execute("SELECT * FROM bonus_descontos"):
        desc[(r["ano"], r["mes"], r["part_id"])] = (num(r["valor"]), r["obs"])
    # saldo negativo que passa de um mês para o outro, desde o início
    saldo = {x["id"]: 0.0 for x in parts}
    cur = ini
    while cur < (a, m):
        _, _, pp, _ = _bruto_mes(base, *cur)
        for x in parts:
            t = pp[x["id"]]["valor_obras"] + pp[x["id"]]["valor_homologacao"] + desc.get((*cur, x["id"]), (0.0, None))[0] + saldo[x["id"]]
            saldo[x["id"]] = t if t < 0 else 0.0
        cur = _prox(*cur)
    linhas, homolog, pp, vale = _bruto_mes(base, a, m)
    pessoas = []
    for x in parts:
        if not _no_quadro(x, a, m):
            continue
        q = pp[x["id"]]
        dv, dobs = desc.get((a, m, x["id"]), (0.0, None))
        bruto = q["valor_obras"] + q["valor_homologacao"]
        v = _valor_em(x, f"{a}-{m:02d}-28")
        pessoas.append({"id": x["id"], "nome": x["nome"], "papel": x["papel"], "func_id": x.get("func_id"), "ativo": x["ativo"],
                        "valor_modulo": v["valor_modulo"], "valor_homologacao": v["valor_homologacao"],
                        "modulos": q["modulos"], "obras": q["obras"], "valor_obras": _r2(q["valor_obras"]),
                        "homologacoes": q["homologacoes"], "valor_homologacao_total": _r2(q["valor_homologacao"]),
                        "bruto": _r2(bruto), "desconto": _r2(dv), "desconto_obs": dobs, "saldo_anterior": _r2(saldo[x["id"]]),
                        "total": _r2(bruto + dv + saldo[x["id"]])})
    tot = lambda f: _r2(sum(max(x["total"], 0) for x in pessoas if f(x)))
    sem_mod = [o["id_projeto"] or o["cliente"] for o in linhas if num(o["modulos"]) <= 0]
    return {"ano": a, "mes": m, "vale": vale, "inicio": f"{ini[0]}-{ini[1]:02d}", "obras": linhas,
            "homologacoes": [{"id": o["id"], "id_projeto": o["id_projeto"], "cliente": o["cliente"], "data": o["data_homologacao"],
                              "empresa": o["empresa"]} for o in homolog],
            "pessoas": pessoas, "papeis": PAPEIS, "sem_modulos": sem_mod,
            "participantes": [{**{k: v for k, v in x.items() if k != "_saida"}, "no_mes": _no_quadro(x, a, m),
                               "desligado": x.get("_saida") is not None and x["_saida"] <= dt.date.today()} for x in parts],
            "modulos_mes": sum(num(o["modulos"]) for o in linhas),
            "totais": {"geral": tot(lambda x: True), "equipe": tot(lambda x: x["papel"] != "terceiro"),
                       "terceiros": tot(lambda x: x["papel"] == "terceiro")},
            "funcionarios": [dict(r) for r in con.execute("SELECT id, nome, funcao, tipo FROM funcionarios WHERE ativo=1 "
                                                          "AND (desligamento IS NULL OR desligamento='' OR desligamento > ?) ORDER BY nome",
                                                          (dt.date.today().isoformat(),))],
            "pagamento": f"{_prox(a, m)[0]}-{_prox(a, m)[1]:02d}-01"}


# ------------------------------------------------------------------ custo da obra e DRE (linha 73)
def custos_equipe(con) -> list[dict]:
    """Bônus da equipe própria (coordenador e ajudantes), um item por obra e mês: módulos no mês da entrega técnica e
    homologação no mês da homologação. Terceiros ficam de fora (já estão na linha 20 pelo campo Instalação)."""
    base = _base(con)
    p, parts, obras, pres, marc = base
    ini = _inicio(p)
    equipe = [x for x in parts if x["ativo"] and x["papel"] != "terceiro"]
    if not equipe:
        return []
    out = []
    for o in obras:
        mm = _mes_de(o["data_conclusao"])
        if mm and mm >= ini and num(o["modulos"]) > 0:
            v = 0.0
            for x in (y for y in equipe if _no_quadro(y, *mm)):
                if _celula(x, o, pres, marc)[0]:
                    v += num(o["modulos"]) * _valor_em(x, o["data_conclusao"])["valor_modulo"]
            if v:
                out.append({"ref": o["id"], "data": parse_date(o["data_conclusao"]).isoformat(), "valor": _r2(v), "empresa": o["empresa"],
                            "rotulo": f"Bônus por módulo · {o['id_projeto'] or ''} · {o['cliente'] or ''}"})
        mh = _mes_de(o["data_homologacao"])
        if str(o["homologado"] or "") == "Sim" and mh and mh >= ini:
            v = sum(_valor_em(x, o["data_homologacao"])["valor_homologacao"] for x in equipe if x["papel"] == "coordenador" and _no_quadro(x, *mh))
            if v:
                out.append({"ref": o["id"], "data": parse_date(o["data_homologacao"]).isoformat(), "valor": _r2(v), "empresa": o["empresa"],
                            "rotulo": f"Bônus de homologação · {o['id_projeto'] or ''} · {o['cliente'] or ''}"})
    return out


def por_obra(con) -> dict:
    """{id da obra de instalação: bônus da equipe própria} para o custo do projeto."""
    out = {}
    for x in custos_equipe(con):
        out[x["ref"]] = _r2(out.get(x["ref"], 0.0) + x["valor"])
    return out


# ------------------------------------------------------------------ participantes iniciais (planilha Bônus 2026, outubro)
def semear(cur) -> None:
    """Uma vez: Clayton coordenador (2 por módulo, 35 por homologação), ajudantes de instalação da obra (Felipe e César 1,
    os outros 2) e os terceiros Gustavo e Railan (110 por módulo), valendo de 1º/11/2026. Tudo editável na tela."""
    if cur.execute("SELECT 1 FROM params WHERE chave='bonus_semente_v1'").fetchone():
        return
    cur.execute("INSERT INTO params (chave, valor) VALUES ('bonus_semente_v1', '1') ON CONFLICT DO NOTHING")
    if cur.execute("SELECT COUNT(*) FROM bonus_participantes").fetchone()[0]:
        return
    fs = cur.execute("SELECT id, nome, funcao, area FROM funcionarios WHERE ativo=1 ORDER BY id").fetchall()
    if not fs:
        return
    agora, ini = dt.datetime.now().isoformat(timespec="seconds"), "2026-11-01"

    def add(nome, papel, fid, vm, vh=0.0):
        pid = cur.execute("INSERT INTO bonus_participantes (nome, papel, func_id, ativo, criado_em) VALUES (?,?,?,1,?)",
                          (nome, papel, fid, agora)).lastrowid
        cur.execute("INSERT INTO bonus_valores (part_id, inicio, valor_modulo, valor_homologacao) VALUES (?,?,?,?)", (pid, ini, vm, vh))
    for f in fs:
        nome = str(f[1] or "").strip()
        n = nome.lower()
        if n.startswith("clayton"):
            add(nome, "coordenador", f[0], 2.0, 35.0)
    for f in fs:
        nome, func = str(f[1] or "").strip(), str(f[2] or "").lower()
        if "ajudante" in func and str(f[3] or "").upper() == "OBRA":
            n = nome.lower()
            add(nome, "ajudante", f[0], 1.0 if n.startswith(("felipe", "césar", "cesar")) else 2.0)
    for nome in ("Gustavo", "Railan"):
        add(nome, "terceiro", None, 110.0)
