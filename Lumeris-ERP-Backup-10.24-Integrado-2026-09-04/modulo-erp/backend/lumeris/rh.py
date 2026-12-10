"""RH – gestão de pessoas (18/11/2026), além da folha (pessoas_*.py):

  documentos e vencimentos  ASO, NR-35, NR-10, CNH, contrato… com validade, arquivo anexo e alerta; quem está com
                            ASO/NR-35/NR-10 VENCIDO não entra na escala de obra
  férias (CLT)              períodos aquisitivo/concessivo pela admissão, dias de direito pelas faltas (CLT art. 130),
                            programação com as regras da lei (até 3 partes, uma ≥ 14 dias, demais ≥ 5, abono ≤ 1/3, início
                            fora dos 2 dias antes de feriado/domingo), valor estimado e data de pagamento; marca Férias na presença
  EPI (NR-6)                ficha de entrega por pessoa (item, CA, validade do CA, troca prevista), trazida das requisições
                            do estoque ou lançada à mão; impressão da ficha com a declaração para assinatura
  indicadores               headcount, admissões, desligamentos, turnover, absenteísmo, horas extras, tempo de casa (12 meses)
  admissão                  checklist por vínculo (documentos, ASO, eSocial, contrato, integração, EPI…)
  banco de horas            créditos e débitos por pessoa, saldo e vencimento (acordo individual: 6 meses)
  avaliação de desempenho   critérios de obra/escritório de 1 a 5, pontos fortes, a melhorar e plano de ação
  clima e riscos (NR-1)     pesquisa anônima por dimensão psicossocial, nível de risco e plano de ação (PGR)
"""
from __future__ import annotations

import base64
import calendar
import datetime as dt
import json
import secrets
from pathlib import Path

from . import config, db
from .util import num, parse_date

# ------------------------------------------------------------------ documentos e vencimentos
# tipo: (rótulo, validade padrão em meses ou None, exigido para trabalhar em OBRA)
DOCUMENTOS = {
    "ASO": ("ASO – exame médico ocupacional", 12, True),
    "NR35": ("NR-35 – trabalho em altura", 24, True),
    "NR10": ("NR-10 – segurança em eletricidade", 24, True),
    "NR10SEP": ("NR-10 SEP – sistema elétrico de potência", 24, False),
    "NR06": ("NR-06 – treinamento de uso de EPI", 12, False),
    "NR12": ("NR-12 – máquinas e equipamentos", 24, False),
    "NR18": ("NR-18 – construção civil", 24, False),
    "CNH": ("CNH – carteira de motorista", None, False),
    "CONTRATO": ("Contrato de trabalho / cooperado", None, False),
    "OUTRO": ("Outro documento / certificado", None, False),
}
OBRIGATORIOS_OBRA = tuple(k for k, v in DOCUMENTOS.items() if v[2])
ALERTA_DIAS = 30
EXTENSOES = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _hoje(hoje=None):
    return hoje or dt.date.today()


def _func(con, fid):
    r = con.execute("SELECT * FROM funcionarios WHERE id=?", (int(fid),)).fetchone()
    if not r:
        raise ValueError("Funcionário não encontrado.")
    return dict(r)


def _ativos(con, hoje=None):
    h = _hoje(hoje).isoformat()
    return [dict(r) for r in con.execute("SELECT * FROM funcionarios WHERE ativo=1 AND (desligamento IS NULL OR desligamento >= ?) "
                                         "ORDER BY ordem, nome COLLATE NOCASE", (h,))]


def _mais_meses(d: dt.date, n: int) -> dt.date:
    m = d.month - 1 + n
    a, m = d.year + m // 12, m % 12 + 1
    return dt.date(a, m, min(d.day, calendar.monthrange(a, m)[1]))


def _pasta_docs(fid) -> Path:
    p = config.db_path().parent / "rh" / str(int(fid))
    p.mkdir(parents=True, exist_ok=True)
    return p


def situacao_validade(validade, hoje=None):
    """('ok'|'vence'|'vencido'|'sem', dias até vencer)."""
    v = parse_date(validade)
    if not v:
        return "sem", None
    d = (v - _hoje(hoje)).days
    return ("vencido" if d < 0 else "vence" if d <= ALERTA_DIAS else "ok"), d


def documentos(con, fid=None, hoje=None):
    sql, a = "SELECT d.*, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id", []
    if fid:
        sql += " WHERE d.func_id=?"
        a.append(int(fid))
    out = []
    for r in con.execute(sql + " ORDER BY d.func_id, d.tipo, COALESCE(d.validade, d.emissao) DESC, d.id DESC", a):
        x = dict(r)
        x["situacao"], x["dias"] = situacao_validade(x["validade"], hoje)
        x["rotulo"] = DOCUMENTOS.get(x["tipo"], (x["tipo"],))[0]
        x["tem_arquivo"] = bool(x.get("arquivo"))
        x.pop("arquivo", None)                 # o nome interno do arquivo não sai do servidor
        out.append(x)
    return out


def salvar_documento(con, d, did=None):
    fid = _func(con, d.get("func_id"))["id"] if not did else None
    tipo = (d.get("tipo") or "").upper()
    if not did and tipo not in DOCUMENTOS:
        raise ValueError("Escolha o tipo do documento.")
    emissao, validade = parse_date(d.get("emissao")), parse_date(d.get("validade"))
    if not validade and emissao and tipo in DOCUMENTOS and DOCUMENTOS[tipo][1]:
        validade = _mais_meses(emissao, DOCUMENTOS[tipo][1])       # validade padrão da NR / do exame
    if emissao and validade and validade < emissao:
        raise ValueError("A validade não pode ser antes da emissão.")
    arquivo = None
    if d.get("arquivo_base64"):
        ext = Path(str(d.get("arquivo_nome") or "")).suffix.lower()
        if ext not in EXTENSOES:
            raise ValueError("Anexe PDF ou imagem (JPG, PNG, WEBP).")
        dados = base64.b64decode(d["arquivo_base64"].split(",")[-1])
        if len(dados) > 15 * 1024 * 1024:
            raise ValueError("Arquivo grande demais (máx. 15 MB).")
        alvo_fid = fid or con.execute("SELECT func_id FROM rh_documentos WHERE id=?", (int(did),)).fetchone()[0]
        arquivo = f"{secrets.token_hex(8)}{ext}"
        (_pasta_docs(alvo_fid) / arquivo).write_bytes(dados)
    vals = {"tipo": tipo or None, "descricao": (d.get("descricao") or "").strip() or None,
            "emissao": emissao.isoformat() if emissao else None, "validade": validade.isoformat() if validade else None,
            "obs": (d.get("obs") or "").strip() or None}
    with db.WRITE_LOCK:
        if did:
            if not con.execute("SELECT 1 FROM rh_documentos WHERE id=?", (int(did),)).fetchone():
                raise ValueError("Documento não encontrado.")
            vals = {k: v for k, v in vals.items() if not (k == "tipo" and not v)}
            if arquivo:
                vals["arquivo"] = arquivo
            con.execute(f"UPDATE rh_documentos SET {','.join(k + '=?' for k in vals)} WHERE id=?", [*vals.values(), int(did)])
        else:
            did = con.execute("INSERT INTO rh_documentos (func_id, tipo, descricao, emissao, validade, arquivo, obs, criado_em) VALUES (?,?,?,?,?,?,?,?)",
                              (fid, vals["tipo"], vals["descricao"], vals["emissao"], vals["validade"], arquivo, vals["obs"], _agora())).lastrowid
        con.commit()
    return did


def excluir_documento(con, did):
    r = con.execute("SELECT func_id, arquivo FROM rh_documentos WHERE id=?", (int(did),)).fetchone()
    if not r:
        raise ValueError("Documento não encontrado.")
    with db.WRITE_LOCK:
        con.execute("DELETE FROM rh_documentos WHERE id=?", (int(did),))
        con.commit()
    if r["arquivo"]:
        try:
            (_pasta_docs(r["func_id"]) / Path(r["arquivo"]).name).unlink()
        except OSError:
            pass


def arquivo_documento(con, did):
    r = con.execute("SELECT d.*, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id WHERE d.id=?", (int(did),)).fetchone()
    if not r or not r["arquivo"]:
        raise ValueError("Arquivo não encontrado.")
    f = _pasta_docs(r["func_id"]) / Path(r["arquivo"]).name             # só o nome guardado pelo sistema, nunca caminho
    if not f.is_file():
        raise ValueError("Arquivo não encontrado.")
    nome = f'{DOCUMENTOS.get(r["tipo"], (r["tipo"],))[0].split(" – ")[0]} {r["nome"]}{f.suffix}'
    return f.read_bytes(), EXTENSOES.get(f.suffix.lower(), "application/octet-stream"), nome


def vencimentos(con, hoje=None):
    """Quadro de conformidade: por pessoa ativa, o documento mais recente de cada tipo e a situação. Para quem é de OBRA,
    ASO / NR-35 / NR-10 são obrigatórios (sem = pendente)."""
    docs = documentos(con, hoje=hoje)
    ultimo = {}
    for x in docs:                         # já vem do mais recente para o mais antigo dentro do tipo
        ultimo.setdefault((x["func_id"], x["tipo"]), x)
    pessoas, alertas = [], []
    for f in _ativos(con, hoje):
        if f.get("tipo") == "TERCEIRIZADO":
            continue
        obra = (f.get("area") or "OBRA") == "OBRA"
        linha = {"func_id": f["id"], "nome": f["nome"], "funcao": f.get("funcao"), "area": f.get("area"), "tipo": f.get("tipo"), "docs": {}}
        for t in DOCUMENTOS:
            d = ultimo.get((f["id"], t))
            if d:
                linha["docs"][t] = {"id": d["id"], "validade": d["validade"], "situacao": d["situacao"], "dias": d["dias"], "tem_arquivo": d["tem_arquivo"]}
                if d["situacao"] in ("vencido", "vence"):
                    alertas.append({"func_id": f["id"], "nome": f["nome"], "tipo": t, "rotulo": DOCUMENTOS[t][0], "validade": d["validade"],
                                    "situacao": d["situacao"], "dias": d["dias"], "bloqueia": obra and t in OBRIGATORIOS_OBRA and d["situacao"] == "vencido"})
            elif obra and t in OBRIGATORIOS_OBRA:
                linha["docs"][t] = {"situacao": "falta"}
                alertas.append({"func_id": f["id"], "nome": f["nome"], "tipo": t, "rotulo": DOCUMENTOS[t][0], "validade": None,
                                "situacao": "falta", "dias": None, "bloqueia": False})
        linha["pendencias"] = sum(1 for v in linha["docs"].values() if v["situacao"] in ("vencido", "falta"))
        pessoas.append(linha)
    ordem = {"vencido": 0, "falta": 1, "vence": 2}
    alertas.sort(key=lambda a: (ordem.get(a["situacao"], 3), a["dias"] if a["dias"] is not None else 0, a["nome"]))
    return {"tipos": [{"tipo": k, "rotulo": v[0], "meses": v[1], "obra": v[2]} for k, v in DOCUMENTOS.items()],
            "pessoas": pessoas, "alertas": alertas, "alerta_dias": ALERTA_DIAS}


def checar_escala(con, fids, de, ate, hoje=None):
    """Bloqueio combinado (18/11/2026): quem tem ASO, NR-35 ou NR-10 VENCIDO (ou vencendo dentro do período) não entra na
    escala de obra. Documento ainda não cadastrado não bloqueia (aparece como pendente em Vencimentos)."""
    ini, fim = parse_date(de), parse_date(ate) or parse_date(de)
    if not ini:
        return
    probs = []
    for fid in fids:
        for t in OBRIGATORIOS_OBRA:
            r = con.execute("SELECT d.validade, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id WHERE d.func_id=? AND d.tipo=? "
                            "ORDER BY COALESCE(d.validade, d.emissao) DESC, d.id DESC LIMIT 1", (int(fid), t)).fetchone()
            v = parse_date(r["validade"]) if r else None
            if v and v < fim:
                quando = "venceu" if v < (ini if ini > _hoje(hoje) else _hoje(hoje)) else "vence"
                probs.append(f'{r["nome"]}: {DOCUMENTOS[t][0].split(" – ")[0]} {quando} em {v:%d/%m/%Y}')
    if probs:
        raise ValueError("Não dá para escalar em obra com documento de segurança vencido — " + "; ".join(probs)
                         + ". Renove e atualize em RH › Vencimentos.")


# ------------------------------------------------------------------ férias (CLT)
def _dias_direito(faltas: int) -> int:
    """CLT art. 130: dias de férias pelo nº de faltas injustificadas no período aquisitivo."""
    return 30 if faltas <= 5 else 24 if faltas <= 14 else 18 if faltas <= 23 else 12 if faltas <= 32 else 0


def _faltas(con, fid, de: dt.date, ate: dt.date) -> int:
    return con.execute("SELECT COUNT(*) FROM presenca WHERE func_id=? AND situacao='F' AND data BETWEEN ? AND ?",
                       (fid, de.isoformat(), ate.isoformat())).fetchone()[0]


def periodos_ferias(con, f, hoje=None):
    h = _hoje(hoje)
    adm = parse_date(f.get("admissao"))
    if not adm:
        return []
    saida = parse_date(f.get("desligamento"))
    gozos = [dict(r) for r in con.execute("SELECT * FROM rh_ferias WHERE func_id=? ORDER BY inicio", (f["id"],))]
    out, k = [], 0
    while True:
        ini = _mais_meses(adm, 12 * k)
        if ini > h or (saida and ini > saida):
            break
        fim_aq = _mais_meses(adm, 12 * (k + 1)) - dt.timedelta(days=1)
        lim = _mais_meses(adm, 12 * (k + 2)) - dt.timedelta(days=1)
        completo = fim_aq < h
        faltas = _faltas(con, f["id"], ini, min(fim_aq, h))
        direito = _dias_direito(faltas)
        usados = [g for g in gozos if g["periodo_inicio"] == ini.isoformat()]
        tirados = sum(int(g["dias"]) + int(g["abono_dias"] or 0) for g in usados)
        saldo = max(direito - tirados, 0)
        if not completo:
            st = "aquisicao"
        elif saldo <= 0:
            st = "quitado"
        elif lim < h:
            st = "vencido"                    # passou do concessivo: em dobro (art. 137)
        elif (lim - h).days <= 60:
            st = "vence"
        else:
            st = "aberto"
        out.append({"periodo_inicio": ini.isoformat(), "periodo_fim": fim_aq.isoformat(), "limite": lim.isoformat(), "faltas": faltas,
                    "direito": direito, "tirados": tirados, "saldo": saldo, "situacao": st, "dias_limite": (lim - h).days,
                    "programacoes": usados})
        k += 1
    return out


def ferias(con, hoje=None):
    h = _hoje(hoje)
    pessoas, alertas = [], []
    for f in _ativos(con, hoje):
        if f.get("tipo") not in ("CLT", "ESTAGIARIO"):
            continue
        per = periodos_ferias(con, f, hoje)
        sal = num(f.get("salario"))
        for p in per:
            if p["situacao"] in ("vencido", "vence"):
                alertas.append({"func_id": f["id"], "nome": f["nome"], **{k: p[k] for k in ("periodo_inicio", "limite", "saldo", "situacao", "dias_limite")}})
        pessoas.append({"func_id": f["id"], "nome": f["nome"], "tipo": f["tipo"], "admissao": f.get("admissao"), "salario": sal,
                        "periodos": per, "saldo_total": sum(p["saldo"] for p in per if p["situacao"] != "aquisicao")})
    prox = []                               # programadas: de 1 mês atrás em diante
    for r in con.execute("SELECT g.*, f.nome FROM rh_ferias g JOIN funcionarios f ON f.id=g.func_id ORDER BY g.inicio"):
        x = dict(r)
        ini = parse_date(x["inicio"])
        fim = ini + dt.timedelta(days=int(x["dias"]) - 1)
        if fim >= h - dt.timedelta(days=31):
            x["fim"], x["retorno"] = fim.isoformat(), (fim + dt.timedelta(days=1)).isoformat()
            x["pagar_ate"] = (ini - dt.timedelta(days=2)).isoformat()
            prox.append(x)
    alertas.sort(key=lambda a: a["dias_limite"])
    return {"pessoas": pessoas, "alertas": alertas, "programadas": prox}


def _feriados(con):
    return {r["data"] for r in con.execute("SELECT data FROM feriados")}


def validar_ferias(con, f, periodo_inicio, inicio: dt.date, dias: int, abono: int, ignorar_id=None, hoje=None):
    per = {p["periodo_inicio"]: p for p in periodos_ferias(con, f, hoje)}
    p = per.get(periodo_inicio)
    if not p:
        raise ValueError("Período aquisitivo inválido.")
    if p["situacao"] == "aquisicao":
        raise ValueError(f"Este período ainda está em aquisição (completa em {parse_date(p['periodo_fim']) + dt.timedelta(days=1):%d/%m/%Y}).")
    outros = [g for g in p["programacoes"] if g["id"] != ignorar_id]
    usado = sum(int(g["dias"]) + int(g["abono_dias"] or 0) for g in outros)
    if dias + abono > p["direito"] - usado:
        raise ValueError(f"Saldo do período: {p['direito'] - usado} dia(s). Pedido: {dias + abono}.")
    if abono > p["direito"] // 3:
        raise ValueError(f"Abono pecuniário (vender dias): no máximo 1/3, ou seja {p['direito'] // 3} dias.")
    if abono and any(int(g["abono_dias"] or 0) for g in outros):
        raise ValueError("O abono já foi usado neste período.")
    partes = [int(g["dias"]) for g in outros] + [dias]
    if len(partes) > 3:
        raise ValueError("As férias podem ser divididas em no máximo 3 partes (CLT art. 134 §1º).")
    if dias < 5:
        raise ValueError("Cada parte das férias precisa ter pelo menos 5 dias corridos.")
    restante = p["direito"] - usado - dias - abono
    if max(partes) < 14 and (restante < 14 or len(partes) == 3):
        raise ValueError("Uma das partes precisa ter pelo menos 14 dias corridos (CLT art. 134 §1º).")
    fer = _feriados(con)
    for k in (1, 2):                       # art. 134 §3º: não começa nos 2 dias antes de feriado ou do repouso (domingo)
        d = inicio + dt.timedelta(days=k)
        if d.weekday() == 6 or d.isoformat() in fer:
            raise ValueError(f"As férias não podem começar nos 2 dias antes de feriado ou domingo ({d:%d/%m/%Y}). Escolha outro início.")
    fim = inicio + dt.timedelta(days=dias - 1)
    for g in con.execute("SELECT * FROM rh_ferias WHERE func_id=?", (f["id"],)):
        if g["id"] == ignorar_id:
            continue
        gi = parse_date(g["inicio"])
        gf = gi + dt.timedelta(days=int(g["dias"]) - 1)
        if not (fim < gi or inicio > gf):
            raise ValueError(f"Conflita com as férias de {gi:%d/%m/%Y} a {gf:%d/%m/%Y}.")
    return p


def salvar_ferias(con, d, gid=None, hoje=None):
    f = _func(con, d.get("func_id"))
    inicio = parse_date(d.get("inicio"))
    if not inicio:
        raise ValueError("Informe o início das férias.")
    dias, abono = int(num(d.get("dias"))), int(num(d.get("abono_dias")))
    pi = d.get("periodo_inicio")
    validar_ferias(con, f, pi, inicio, dias, abono, gid, hoje)
    fim = inicio + dt.timedelta(days=dias - 1)
    with db.WRITE_LOCK:
        if gid:
            antigo = con.execute("SELECT * FROM rh_ferias WHERE id=?", (int(gid),)).fetchone()
            if antigo:
                _desmarcar_presenca(con, f["id"], parse_date(antigo["inicio"]), int(antigo["dias"]))
            con.execute("UPDATE rh_ferias SET periodo_inicio=?, inicio=?, dias=?, abono_dias=?, obs=? WHERE id=?",
                        (pi, inicio.isoformat(), dias, abono, (d.get("obs") or "").strip() or None, int(gid)))
        else:
            gid = con.execute("INSERT INTO rh_ferias (func_id, periodo_inicio, inicio, dias, abono_dias, obs, criado_em) VALUES (?,?,?,?,?,?,?)",
                              (f["id"], pi, inicio.isoformat(), dias, abono, (d.get("obs") or "").strip() or None, _agora())).lastrowid
        # presença: os dias de férias aparecem como Férias (só onde ainda não há marcação)
        dia = inicio
        while dia <= fim:
            con.execute("INSERT INTO presenca (func_id, data, situacao, obs) VALUES (?,?, 'FE', 'férias programadas no RH') ON CONFLICT(func_id, data) DO NOTHING",
                        (f["id"], dia.isoformat()))
            dia += dt.timedelta(days=1)
        con.commit()
    sal = num(f.get("salario"))
    return {"id": gid, "fim": fim.isoformat(), "retorno": (fim + dt.timedelta(days=1)).isoformat(),
            "pagar_ate": (inicio - dt.timedelta(days=2)).isoformat(),
            "valor_estimado": round(sal / 30 * dias * (4 / 3) + sal / 30 * abono * (4 / 3), 2) if sal else None}


def _desmarcar_presenca(con, fid, inicio, dias):
    if not inicio:
        return
    fim = inicio + dt.timedelta(days=dias - 1)
    con.execute("DELETE FROM presenca WHERE func_id=? AND situacao='FE' AND obs='férias programadas no RH' AND data BETWEEN ? AND ?",
                (fid, inicio.isoformat(), fim.isoformat()))


def excluir_ferias(con, gid):
    g = con.execute("SELECT * FROM rh_ferias WHERE id=?", (int(gid),)).fetchone()
    if not g:
        raise ValueError("Férias não encontradas.")
    with db.WRITE_LOCK:
        _desmarcar_presenca(con, g["func_id"], parse_date(g["inicio"]), int(g["dias"]))
        con.execute("DELETE FROM rh_ferias WHERE id=?", (int(gid),))
        con.commit()


# ------------------------------------------------------------------ EPI (NR-6)
def epi_ficha(con, fid, hoje=None):
    f = _func(con, fid)
    h = _hoje(hoje)
    linhas = []
    for r in con.execute("SELECT e.*, i.nome AS item_nome, i.ca AS item_ca, i.ca_validade AS item_ca_validade, i.vida_util_dias "
                         "FROM rh_epi e LEFT JOIN estoque_itens i ON i.id=e.item_id WHERE e.func_id=? ORDER BY e.data DESC, e.id DESC", (f["id"],)):
        x = dict(r)
        x["item"] = x.get("descricao") or x.get("item_nome")
        x["ca"] = x.get("ca") or x.get("item_ca")
        ca_val = parse_date(x.get("ca_validade") or x.get("item_ca_validade"))
        x["ca_validade"] = ca_val.isoformat() if ca_val else None
        x["ca_situacao"] = situacao_validade(x["ca_validade"], h)[0] if ca_val else "sem"
        vida = int(x.get("vida_util_dias") or 0)
        troca = parse_date(x["data"]) + dt.timedelta(days=vida) if vida and parse_date(x["data"]) and not x.get("devolvido_em") else None
        x["troca_prevista"] = troca.isoformat() if troca else None
        x["troca_situacao"] = ("vencido" if troca < h else "vence" if (troca - h).days <= ALERTA_DIAS else "ok") if troca else "sem"
        linhas.append(x)
    vinc = {r[0] for r in con.execute("SELECT saida_id FROM rh_epi WHERE saida_id IS NOT NULL")}
    p1 = _primeiro_nome(f["nome"])
    sugestoes = []
    # 4/12/2026: entra também a retirada de uso interno (centro de custo + linha da DRE) de produto da categoria EPI/uniforme
    for s in con.execute("SELECT s.*, i.nome AS item, i.categoria, COALESCE(c.nome, s.centro_custos) AS centro FROM estoque_saidas s "
                         "JOIN estoque_itens i ON i.id=s.item_id LEFT JOIN estoque_centros c ON c.id=s.centro_id "
                         "WHERE s.centro_id IS NOT NULL OR s.codigo_dre IS NOT NULL ORDER BY s.data DESC"):
        if s["id"] in vinc or _primeiro_nome(s["quem"] or "") != p1:
            continue
        if not any(k in f'{s["centro"] or ""} {s["categoria"] or ""}'.upper() for k in ("EPI", "UNIFORME", "FERRAMENTA")):
            continue
        sugestoes.append({"saida_id": s["id"], "data": s["data"], "item": s["item"], "qtd": s["qtd"], "centro": s["centro"], "quem": s["quem"]})
    return {"funcionario": {k: f.get(k) for k in ("id", "nome", "funcao", "cpf", "admissao", "empresa", "area")}, "entregas": linhas,
            "sugestoes": sugestoes}


def _primeiro_nome(s):
    import unicodedata
    s = unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().strip().lower()
    return s.split(" ")[0] if s else ""


def salvar_epi(con, d, eid=None):
    fid = _func(con, d.get("func_id"))["id"]
    vals = []
    itens = d.get("lista") or [d]
    with db.WRITE_LOCK:
        for x in itens:
            data = parse_date(x.get("data"))
            if not data:
                raise ValueError("Informe a data da entrega.")
            qtd = num(x.get("qtd")) or 1
            item_id = int(num(x.get("item_id"))) or None
            desc = (x.get("descricao") or "").strip() or None
            saida = int(num(x.get("saida_id"))) or None
            if saida and not eid:                # trazida da requisição do estoque: item, quantidade e data vêm de lá
                s = con.execute("SELECT item_id, qtd, data FROM estoque_saidas WHERE id=?", (saida,)).fetchone()
                if not s:
                    raise ValueError("Requisição do estoque não encontrada.")
                item_id, qtd, data = s["item_id"], s["qtd"], parse_date(s["data"])
            if not item_id and not desc:
                raise ValueError("Escolha o item do estoque ou escreva o EPI entregue.")
            row = (fid, data.isoformat(), item_id, desc, qtd, (x.get("ca") or "").strip() or None, parse_date(x.get("ca_validade")) and parse_date(x.get("ca_validade")).isoformat(),
                   saida, (x.get("motivo") or "").strip() or None)
            if eid:
                con.execute("UPDATE rh_epi SET data=?, item_id=?, descricao=?, qtd=?, ca=?, ca_validade=?, motivo=?, devolvido_em=? WHERE id=?",
                            (row[1], row[2], row[3], row[4], row[5], row[6], row[8], parse_date(x.get("devolvido_em")) and parse_date(x.get("devolvido_em")).isoformat(), int(eid)))
                vals.append(int(eid))
            else:
                try:
                    vals.append(con.execute("INSERT INTO rh_epi (func_id, data, item_id, descricao, qtd, ca, ca_validade, saida_id, motivo, criado_em) "
                                            "VALUES (?,?,?,?,?,?,?,?,?,?)", (*row, _agora())).lastrowid)
                except db.IntegrityError:
                    raise ValueError("Esta requisição do estoque já está na ficha de EPI.")
        con.commit()
    return {"ids": vals}


def excluir_epi(con, eid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM rh_epi WHERE id=?", (int(eid),))
        con.commit()


def salvar_ca_item(con, item_id, d):
    """CA, validade do CA e vida útil (dias até a troca) no item do estoque."""
    if not con.execute("SELECT 1 FROM estoque_itens WHERE id=?", (int(item_id),)).fetchone():
        raise ValueError("Item não encontrado.")
    v = parse_date(d.get("ca_validade"))
    with db.WRITE_LOCK:
        con.execute("UPDATE estoque_itens SET ca=?, ca_validade=?, vida_util_dias=? WHERE id=?",
                    ((d.get("ca") or "").strip() or None, v.isoformat() if v else None, int(num(d.get("vida_util_dias"))) or None, int(item_id)))
        con.commit()


def epi_itens(con):
    """Itens do estoque que são EPI/uniforme (categoria ou nome) com o CA, para o cadastro e a ficha."""
    out = []
    for r in con.execute("SELECT id, nome, categoria, ca, ca_validade, vida_util_dias FROM estoque_itens WHERE ativo=1 ORDER BY nome COLLATE NOCASE"):
        x = dict(r)
        cat = (x.get("categoria") or "").upper()
        x["epi"] = bool(x.get("ca")) or any(k in cat for k in ("EPI", "UNIFORME", "SEGURAN"))
        x["ca_situacao"] = situacao_validade(x.get("ca_validade"))[0]
        out.append(x)
    return out


def epi_alertas(con, hoje=None):
    out = []
    for f in _ativos(con, hoje):
        try:
            fic = epi_ficha(con, f["id"], hoje)
        except ValueError:
            continue
        for e in fic["entregas"]:
            if e["troca_situacao"] in ("vencido", "vence"):
                out.append({"func_id": f["id"], "nome": f["nome"], "item": e["item"], "quando": e["troca_prevista"], "motivo": "troca", "situacao": e["troca_situacao"]})
            if e["ca_situacao"] == "vencido" and not e.get("devolvido_em"):
                out.append({"func_id": f["id"], "nome": f["nome"], "item": e["item"], "quando": e["ca_validade"], "motivo": "CA vencido", "situacao": "vencido"})
    return out


# ------------------------------------------------------------------ indicadores (people analytics)
def indicadores(con, ano, mes, hoje=None):
    ano, mes = int(ano), int(mes)
    funcs = [dict(r) for r in con.execute("SELECT * FROM funcionarios WHERE COALESCE(tipo,'CLT') <> 'TERCEIRIZADO'")]
    fer = _feriados(con)
    meses = []
    for k in range(11, -1, -1):
        t = ano * 12 + (mes - 1) - k
        a, m = t // 12, t % 12 + 1
        ini, fim = dt.date(a, m, 1), dt.date(a, m, calendar.monthrange(a, m)[1])
        no_fim = [f for f in funcs if (not parse_date(f["admissao"]) or parse_date(f["admissao"]) <= fim)
                  and (not parse_date(f["desligamento"]) or parse_date(f["desligamento"]) > fim) and (f["ativo"] or parse_date(f["desligamento"]))]
        no_ini = [f for f in funcs if (not parse_date(f["admissao"]) or parse_date(f["admissao"]) < ini)
                  and (not parse_date(f["desligamento"]) or parse_date(f["desligamento"]) >= ini) and (f["ativo"] or parse_date(f["desligamento"]))]
        adm = sum(1 for f in funcs if parse_date(f["admissao"]) and ini <= parse_date(f["admissao"]) <= fim)
        desl = sum(1 for f in funcs if parse_date(f["desligamento"]) and ini <= parse_date(f["desligamento"]) <= fim)
        uteis = sum(1 for d in range(1, fim.day + 1) if dt.date(a, m, d).weekday() < 5 and dt.date(a, m, d).isoformat() not in fer)
        p = {r["situacao"]: r["n"] for r in con.execute("SELECT situacao, COUNT(*) n FROM presenca WHERE data BETWEEN ? AND ? GROUP BY situacao", (ini.isoformat(), fim.isoformat()))}
        he = con.execute("SELECT COALESCE(SUM(horas_extra),0) FROM presenca WHERE data BETWEEN ? AND ?", (ini.isoformat(), fim.isoformat())).fetchone()[0]
        media = (len(no_ini) + len(no_fim)) / 2 or 1
        lancados = sum(p.values())
        meses.append({"mes": f"{a}-{m:02d}", "headcount": len(no_fim), "admissoes": adm, "desligamentos": desl,
                      "turnover": round(((adm + desl) / 2) / media * 100, 1), "faltas": p.get("F", 0), "atestados": p.get("A", 0),
                      "absenteismo": round((p.get("F", 0) + p.get("A", 0)) / (len(no_fim) * uteis) * 100, 1) if no_fim and uteis else 0.0,
                      "horas_extras": round(num(he), 1), "dias_lancados": lancados})
    h = _hoje(hoje)
    ativos = [f for f in _ativos(con, hoje) if f.get("tipo") != "TERCEIRIZADO"]
    casa = [(h - parse_date(f["admissao"])).days / 365.25 for f in ativos if parse_date(f["admissao"])]
    faixas = {"até 6 meses": 0, "6 meses a 1 ano": 0, "1 a 2 anos": 0, "2 a 5 anos": 0, "mais de 5 anos": 0}
    for c in casa:
        faixas["até 6 meses" if c < .5 else "6 meses a 1 ano" if c < 1 else "1 a 2 anos" if c < 2 else "2 a 5 anos" if c < 5 else "mais de 5 anos"] += 1
    por = lambda k: {v: sum(1 for f in ativos if (f.get(k) or "—") == v) for v in sorted({f.get(k) or "—" for f in ativos})}  # noqa: E731
    aniversarios = []
    for f in ativos:
        n = parse_date(f.get("nascimento"))
        if n and n.month == mes:
            aniversarios.append({"nome": f["nome"], "dia": n.day})
        a0 = parse_date(f.get("admissao"))
        if a0 and a0.month == mes and a0.year < ano:
            aniversarios.append({"nome": f["nome"], "dia": a0.day, "empresa_anos": ano - a0.year})
    he_pessoa = [{"nome": r["nome"], "horas": round(num(r["h"]), 1)} for r in con.execute(
        "SELECT f.nome, SUM(p.horas_extra) h FROM presenca p JOIN funcionarios f ON f.id=p.func_id WHERE p.data BETWEEN ? AND ? "
        "AND p.horas_extra > 0 GROUP BY f.id ORDER BY h DESC", (dt.date(ano, mes, 1).isoformat(), dt.date(ano, mes, calendar.monthrange(ano, mes)[1]).isoformat()))]
    faltas_pessoa = [{"nome": r["nome"], "faltas": r["f"], "atestados": r["a"]} for r in con.execute(
        "SELECT f.nome, SUM(CASE WHEN p.situacao='F' THEN 1 ELSE 0 END) f, SUM(CASE WHEN p.situacao='A' THEN 1 ELSE 0 END) a FROM presenca p "
        "JOIN funcionarios f ON f.id=p.func_id WHERE p.data BETWEEN ? AND ? AND p.situacao IN ('F','A') GROUP BY f.id ORDER BY f DESC, a DESC",
        (_mais_meses(dt.date(ano, mes, 1), -11).isoformat(), dt.date(ano, mes, calendar.monthrange(ano, mes)[1]).isoformat()))]
    return {"meses": meses, "ativos": len(ativos), "tempo_medio_anos": round(sum(casa) / len(casa), 1) if casa else None,
            "tempo_de_casa": faixas, "por_tipo": por("tipo"), "por_area": por("area"), "aniversarios": sorted(aniversarios, key=lambda x: x["dia"]),
            "horas_extras_pessoa": he_pessoa, "faltas_pessoa_12m": faltas_pessoa,
            "turnover_12m": round(sum(x["turnover"] for x in meses), 1), "absenteismo_12m": round(sum(x["absenteismo"] for x in meses) / 12, 1)}


# ------------------------------------------------------------------ admissão (checklist)
CHECKLIST = {
    "CLT": [("docs", "Documentos pessoais (RG, CPF, CTPS digital, título, reservista, certidões)"), ("residencia", "Comprovante de residência"),
            ("aso", "Exame admissional (ASO) antes de começar"), ("contrato", "Contrato de trabalho e de experiência (45 + 45 dias) assinados"),
            ("esocial", "Registro no eSocial (S-2200) até o dia anterior ao início"), ("banco", "Conta para salário"),
            ("vt", "Opção / declaração de vale-transporte"), ("dependentes", "Dependentes (salário-família e IR)"),
            ("integracao", "Integração de segurança e ordem de serviço (NR-1)"), ("nr06", "Treinamento de EPI (NR-6) e ficha de EPI assinada"),
            ("nrs_obra", "NR-35 e NR-10 válidas (quem vai para obra)"), ("uniforme", "Uniforme entregue"), ("presenca", "Cadastro no controle de presença")],
    "COOPERADO": [("docs", "Documentos pessoais e comprovante de residência"), ("contrato", "Termo de adesão / contrato com a cooperativa"),
                  ("aso", "ASO válido"), ("integracao", "Integração de segurança (NR-1)"), ("nr06", "Treinamento de EPI (NR-6) e ficha de EPI assinada"),
                  ("nrs_obra", "NR-35 e NR-10 válidas"), ("uniforme", "Uniforme entregue"), ("presenca", "Cadastro no controle de presença")],
    "ESTAGIARIO": [("docs", "Documentos pessoais e comprovante de matrícula"), ("tce", "Termo de compromisso de estágio (escola + empresa)"),
                   ("seguro", "Seguro contra acidentes pessoais"), ("supervisor", "Supervisor de estágio definido"),
                   ("integracao", "Integração de segurança (NR-1)"), ("presenca", "Cadastro no controle de presença")],
}


def checklist(con, fid=None, hoje=None):
    h = _hoje(hoje)
    feitos = {}
    for r in con.execute("SELECT * FROM rh_checklist"):
        feitos.setdefault(r["func_id"], {})[r["chave"]] = dict(r)
    out = []
    for f in _ativos(con, hoje):
        if fid and f["id"] != int(fid):
            continue
        itens = CHECKLIST.get(f.get("tipo") or "CLT")
        if not itens:
            continue
        adm = parse_date(f.get("admissao"))
        fe = feitos.get(f["id"], {})
        lista = [{"chave": k, "texto": t, "feito": bool(fe.get(k, {}).get("feito_em")), "feito_em": fe.get(k, {}).get("feito_em"),
                  "obs": fe.get(k, {}).get("obs"), "na": bool(fe.get(k, {}).get("nao_aplica"))} for k, t in itens]
        validos = [x for x in lista if not x["na"]]
        out.append({"func_id": f["id"], "nome": f["nome"], "tipo": f.get("tipo"), "admissao": f.get("admissao"),
                    "recente": bool(adm and (h - adm).days <= 90), "itens": lista,
                    "feitos": sum(1 for x in validos if x["feito"]), "total": len(validos)})
    out.sort(key=lambda x: (x["feitos"] >= x["total"], not x["recente"], x["nome"]))
    return out


CAMPOS_FICHA = ("nome", "cpf", "rg", "nascimento", "telefone", "endereco", "escolaridade", "cnh_categoria", "contato_emergencia",
                "funcao", "area", "admissao", "pis", "banco_pix", "dependentes", "tam_camiseta", "tam_calca", "tam_botina")


def ficha_admissao(con, fid=None, tipo=None, empresa=None):
    """Ficha de onboarding para imprimir e assinar: com func_id sai preenchida com o cadastro e o checklist marcado;
    sem ele sai em branco para o vínculo e a empresa escolhidos. Sem salário (decisão de 25/11/2026)."""
    from .folha_contabil import _empresa_recibo
    if fid:
        f = _func(con, fid)
        tipo = f.get("tipo") or "CLT"
        pessoa = {k: f.get(k) for k in CAMPOS_FICHA}
        itens = (checklist(con, f["id"]) or [{}])[0].get("itens")
        if itens is None:                       # inativo/desligado: checklist() só lista ativos
            itens = [{"chave": k, "texto": t, "feito": False, "na": False} for k, t in CHECKLIST.get(tipo, [])]
        empresa = f.get("empresa")
    else:
        tipo = tipo if tipo in CHECKLIST else "CLT"
        pessoa = {k: None for k in CAMPOS_FICHA}
        itens = [{"chave": k, "texto": t, "feito": False, "na": False} for k, t in CHECKLIST[tipo]]
    if tipo not in CHECKLIST:
        raise ValueError("A ficha de admissão é para CLT, cooperado ou estagiário.")
    from .fiscal_cadastros import empresa_cfg
    emp = _empresa_recibo(con, empresa or "ILUMINAR")
    emp["nome"] = empresa_cfg(con, empresa or "ILUMINAR").get("razao") or emp["nome"]    # razão social da Config. fiscal
    return {"tipo": tipo, "empresa": emp, "pessoa": pessoa, "itens": itens}


def marcar_checklist(con, d):
    fid = _func(con, d.get("func_id"))["id"]
    chave = str(d.get("chave") or "")
    if not any(chave == k for itens in CHECKLIST.values() for k, _ in itens):
        raise ValueError("Item inválido.")
    feito = _hoje().isoformat() if d.get("feito") else None
    with db.WRITE_LOCK:
        con.execute("INSERT INTO rh_checklist (func_id, chave, feito_em, nao_aplica, obs) VALUES (?,?,?,?,?) ON CONFLICT(func_id, chave) DO UPDATE SET "
                    "feito_em=excluded.feito_em, nao_aplica=excluded.nao_aplica, obs=excluded.obs",
                    (fid, chave, feito, 1 if d.get("na") else 0, (d.get("obs") or "").strip() or None))
        con.commit()


# ------------------------------------------------------------------ banco de horas
VALIDADE_BANCO_MESES = 6          # acordo individual escrito (CLT art. 59 §5º)


def banco_horas(con, hoje=None):
    h = _hoje(hoje)
    pessoas = []
    for f in _ativos(con, hoje):
        if f.get("tipo") == "TERCEIRIZADO":
            continue
        movs = [dict(r) for r in con.execute("SELECT * FROM rh_banco_horas WHERE func_id=? ORDER BY data, id", (f["id"],))]
        # créditos abatidos pelos débitos na ordem (o mais antigo primeiro), para saber o que vence
        abertos = []
        for m in movs:
            v = num(m["horas"])
            if v > 0:
                abertos.append([parse_date(m["data"]), v])
            else:
                deb = -v
                while deb > 1e-9 and abertos:
                    usa = min(abertos[0][1], deb)
                    abertos[0][1] -= usa
                    deb -= usa
                    if abertos[0][1] <= 1e-9:
                        abertos.pop(0)
        saldo = round(sum(num(m["horas"]) for m in movs), 2)
        vencendo = [{"data": d.isoformat(), "horas": round(v, 2), "vence": _mais_meses(d, VALIDADE_BANCO_MESES).isoformat(),
                     "dias": (_mais_meses(d, VALIDADE_BANCO_MESES) - h).days} for d, v in abertos if v > 1e-9]
        pessoas.append({"func_id": f["id"], "nome": f["nome"], "saldo": saldo, "movimentos": movs[::-1],
                        "a_vencer": [x for x in vencendo if x["dias"] <= 30], "vencidas": round(sum(x["horas"] for x in vencendo if x["dias"] < 0), 2)})
    return {"pessoas": pessoas, "validade_meses": VALIDADE_BANCO_MESES}


def lancar_banco(con, d):
    fid = _func(con, d.get("func_id"))["id"]
    data = parse_date(d.get("data"))
    horas = num(d.get("horas"))
    if not data or not horas:
        raise ValueError("Informe a data e as horas (positivo = crédito, negativo = compensação).")
    if abs(horas) > 24 * 31:
        raise ValueError("Horas inválidas.")
    with db.WRITE_LOCK:
        bid = con.execute("INSERT INTO rh_banco_horas (func_id, data, horas, motivo, criado_em) VALUES (?,?,?,?,?)",
                          (fid, data.isoformat(), horas, (d.get("motivo") or "").strip() or None, _agora())).lastrowid
        if d.get("folga") and horas < 0:       # compensação de dia inteiro: a presença do dia fica como Folga
            con.execute("INSERT INTO presenca (func_id, data, situacao, obs) VALUES (?,?, 'FO', 'folga do banco de horas') "
                        "ON CONFLICT(func_id, data) DO UPDATE SET situacao='FO', obs=excluded.obs", (fid, data.isoformat()))
            con.execute("DELETE FROM presenca_locais WHERE func_id=? AND data=?", (fid, data.isoformat()))
        con.commit()
    return bid


def excluir_banco(con, bid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM rh_banco_horas WHERE id=?", (int(bid),))
        con.commit()


# ------------------------------------------------------------------ avaliação de desempenho
CRITERIOS = {
    "OBRA": [("seguranca", "Segurança: usa EPI e segue os procedimentos"), ("qualidade", "Qualidade da instalação / do serviço"),
             ("produtividade", "Produtividade e cumprimento de prazo"), ("assiduidade", "Pontualidade e assiduidade"),
             ("equipe", "Trabalho em equipe"), ("cuidado", "Cuidado com ferramentas, veículo e material"),
             ("cliente", "Postura com o cliente"), ("iniciativa", "Iniciativa e resolução de problemas")],
    "ADM": [("qualidade", "Qualidade e precisão do trabalho"), ("produtividade", "Organização e cumprimento de prazo"),
            ("assiduidade", "Pontualidade e assiduidade"), ("equipe", "Trabalho em equipe e comunicação"),
            ("cliente", "Atendimento (cliente interno e externo)"), ("iniciativa", "Iniciativa e melhoria contínua"),
            ("conhecimento", "Domínio das ferramentas e processos")],
}
CRITERIOS["COMERCIAL"] = CRITERIOS["ADM"]


def avaliacoes(con, fid=None):
    sql, a = "SELECT v.*, f.nome, f.area FROM rh_avaliacoes v JOIN funcionarios f ON f.id=v.func_id", []
    if fid:
        sql += " WHERE v.func_id=?"
        a.append(int(fid))
    out = []
    for r in con.execute(sql + " ORDER BY v.data DESC, v.id DESC", a):
        x = dict(r)
        x["notas"] = json.loads(x["notas"] or "{}")
        out.append(x)
    ult = {}
    for x in out:
        ult.setdefault(x["func_id"], x)
    equipe = []
    for f in _ativos(con):
        if f.get("tipo") == "TERCEIRIZADO":
            continue
        u = ult.get(f["id"])
        hist = [x["media"] for x in out if x["func_id"] == f["id"]][::-1]
        equipe.append({"func_id": f["id"], "nome": f["nome"], "area": f.get("area"), "ultima": u["data"] if u else None,
                       "media": u["media"] if u else None, "historico": hist})
    return {"avaliacoes": out, "equipe": equipe, "criterios": {k: [{"chave": c, "texto": t} for c, t in v] for k, v in CRITERIOS.items()}}


def salvar_avaliacao(con, d, aid=None):
    f = _func(con, d.get("func_id"))
    crit = CRITERIOS.get(f.get("area") or "OBRA", CRITERIOS["OBRA"])
    notas = {}
    for c, _ in crit:
        v = (d.get("notas") or {}).get(c)
        if v in (None, ""):
            raise ValueError("Dê uma nota de 1 a 5 em todos os critérios.")
        v = int(num(v))
        if not 1 <= v <= 5:
            raise ValueError("As notas vão de 1 a 5.")
        notas[c] = v
    data = parse_date(d.get("data")) or _hoje()
    media = round(sum(notas.values()) / len(notas), 2)
    vals = (f["id"], data.isoformat(), (d.get("periodo") or "").strip() or None, (d.get("avaliador") or "").strip() or None,
            json.dumps(notas), media, (d.get("pontos_fortes") or "").strip() or None, (d.get("melhorar") or "").strip() or None,
            (d.get("plano") or "").strip() or None)
    with db.WRITE_LOCK:
        if aid:
            con.execute("UPDATE rh_avaliacoes SET func_id=?, data=?, periodo=?, avaliador=?, notas=?, media=?, pontos_fortes=?, melhorar=?, plano=? WHERE id=?",
                        (*vals, int(aid)))
        else:
            aid = con.execute("INSERT INTO rh_avaliacoes (func_id, data, periodo, avaliador, notas, media, pontos_fortes, melhorar, plano, criado_em) "
                              "VALUES (?,?,?,?,?,?,?,?,?,?)", (*vals, _agora())).lastrowid
        con.commit()
    return {"id": aid, "media": media}


def excluir_avaliacao(con, aid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM rh_avaliacoes WHERE id=?", (int(aid),))
        con.commit()


# ------------------------------------------------------------------ clima e riscos psicossociais (NR-1)
# (dimensão, pergunta, invertida) — 1 = discordo totalmente … 5 = concordo totalmente; invertida: concordar é ruim
CLIMA = [
    ("carga", "Consigo fazer meu trabalho no tempo combinado, sem correria constante.", False),
    ("carga", "Com frequência preciso trabalhar além do horário para dar conta.", True),
    ("autonomia", "Tenho liberdade para decidir como fazer meu trabalho.", False),
    ("autonomia", "Sou ouvido quando dou sugestões.", False),
    ("lideranca", "Meu líder me orienta e ajuda quando tenho dificuldade.", False),
    ("lideranca", "Recebo retorno (feedback) sobre o meu trabalho.", False),
    ("respeito", "Sou tratado com respeito por colegas e líderes.", False),
    ("respeito", "Já presenciei ou sofri humilhação, gritos ou assédio no trabalho.", True),
    ("reconhecimento", "Meu esforço é reconhecido.", False),
    ("reconhecimento", "Vejo possibilidade de crescer na empresa.", False),
    ("clareza", "Sei exatamente o que se espera de mim.", False),
    ("clareza", "Recebo ordens contraditórias de pessoas diferentes.", True),
    ("seguranca", "Tenho EPI e ferramentas adequados para trabalhar com segurança.", False),
    ("seguranca", "Sinto medo de me acidentar no trabalho.", True),
    ("equilibrio", "Consigo equilibrar o trabalho com a vida pessoal e a família.", False),
    ("equilibrio", "Termino o dia esgotado física ou mentalmente.", True),
    ("comunicacao", "As informações importantes chegam até mim a tempo.", False),
    ("comunicacao", "Sei a quem recorrer quando tenho um problema.", False),
]
DIMENSOES = {"carga": "Carga e ritmo de trabalho", "autonomia": "Autonomia e participação", "lideranca": "Apoio da liderança",
             "respeito": "Respeito e assédio", "reconhecimento": "Reconhecimento e crescimento", "clareza": "Clareza do papel",
             "seguranca": "Segurança física", "equilibrio": "Equilíbrio trabalho e vida", "comunicacao": "Comunicação"}
MIN_RESPOSTAS = 3                 # menos que isso não mostra resultado (anonimato)


def clima(con):
    pesq = []
    for p in con.execute("SELECT * FROM rh_clima ORDER BY inicio DESC, id DESC"):
        x = dict(p)
        x["acoes"] = json.loads(x.get("acoes") or "{}")
        resp = [json.loads(r["respostas"]) | {"_setor": r["setor"], "_comentario": r["comentario"]}
                for r in con.execute("SELECT * FROM rh_clima_respostas WHERE pesquisa_id=?", (x["id"],))]
        x["n"] = len(resp)
        x["resultado"] = _resultado_clima(resp) if len(resp) >= MIN_RESPOSTAS else None
        x["comentarios"] = [r["_comentario"] for r in resp if r.get("_comentario")] if len(resp) >= MIN_RESPOSTAS else []
        pesq.append(x)
    return {"pesquisas": pesq, "perguntas": [{"i": i, "dimensao": d, "texto": t} for i, (d, t, _) in enumerate(CLIMA)],
            "dimensoes": DIMENSOES, "minimo": MIN_RESPOSTAS}


def _resultado_clima(resps):
    soma, cont = {}, {}
    for r in resps:
        for i, (dim, _, inv) in enumerate(CLIMA):
            v = r.get(str(i))
            if v in (None, ""):
                continue
            v = int(v)
            v = 6 - v if inv else v
            soma[dim] = soma.get(dim, 0) + v
            cont[dim] = cont.get(dim, 0) + 1
    out = []
    for dim, nome in DIMENSOES.items():
        if not cont.get(dim):
            continue
        m = round(soma[dim] / cont[dim], 2)
        out.append({"dimensao": dim, "nome": nome, "media": m, "risco": "baixo" if m >= 4 else "moderado" if m >= 3 else "alto"})
    return out


def salvar_pesquisa(con, d, pid=None):
    titulo = (d.get("titulo") or "").strip() or f"Pesquisa de clima {_hoje():%m/%Y}"
    with db.WRITE_LOCK:
        if pid:
            sets = {"titulo": titulo, "status": d.get("status") or "aberta"}
            if "acoes" in d:
                sets["acoes"] = json.dumps(d.get("acoes") or {}, ensure_ascii=False)
            con.execute(f"UPDATE rh_clima SET {','.join(k + '=?' for k in sets)} WHERE id=?", [*sets.values(), int(pid)])
        else:
            pid = con.execute("INSERT INTO rh_clima (titulo, inicio, status, acoes) VALUES (?,?, 'aberta', '{}')", (titulo, _hoje().isoformat())).lastrowid
        con.commit()
    return pid


def responder(con, pid, d):
    p = con.execute("SELECT status FROM rh_clima WHERE id=?", (int(pid),)).fetchone()
    if not p:
        raise ValueError("Pesquisa não encontrada.")
    if p["status"] != "aberta":
        raise ValueError("Esta pesquisa já foi encerrada.")
    resp = {}
    for i in range(len(CLIMA)):
        v = (d.get("respostas") or {}).get(str(i))
        if v in (None, ""):
            raise ValueError("Responda todas as perguntas.")
        if int(num(v)) not in (1, 2, 3, 4, 5):
            raise ValueError("Respostas de 1 a 5.")
        resp[str(i)] = int(num(v))
    with db.WRITE_LOCK:                    # sem nome, sem horário exato: anônima
        con.execute("INSERT INTO rh_clima_respostas (pesquisa_id, setor, respostas, comentario) VALUES (?,?,?,?)",
                    (int(pid), (d.get("setor") or "").strip().upper() or None, json.dumps(resp), (d.get("comentario") or "").strip()[:1000] or None))
        con.commit()


def excluir_pesquisa(con, pid):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM rh_clima_respostas WHERE pesquisa_id=?", (int(pid),))
        con.execute("DELETE FROM rh_clima WHERE id=?", (int(pid),))
        con.commit()


# ------------------------------------------------------------------ resumo para o painel de alertas do RH
def alertas(con, hoje=None):
    v = vencimentos(con, hoje)
    fe = ferias(con, hoje)
    ep = epi_alertas(con, hoje)
    ck = [c for c in checklist(con, hoje=hoje) if c["recente"] and c["feitos"] < c["total"]]
    bh = [p for p in banco_horas(con, hoje)["pessoas"] if p["a_vencer"] or p["vencidas"]]
    return {"documentos": v["alertas"], "ferias": fe["alertas"], "epi": ep, "admissao": [{"func_id": c["func_id"], "nome": c["nome"],
            "feitos": c["feitos"], "total": c["total"]} for c in ck], "banco_horas": [{"func_id": p["func_id"], "nome": p["nome"],
            "vencidas": p["vencidas"], "a_vencer": sum(x["horas"] for x in p["a_vencer"] if x["dias"] >= 0)} for p in bh]}
