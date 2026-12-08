"""Modelo fixo dos Custos fixos / variáveis: a lista de contas que abre cada mês (planilha PLANILHA DE CUSTOS).
Quando o mês começa, cada linha ativa do modelo vira uma linha de Custos (AGENDADO) com o valor do mês anterior como
previsão; as contas a pagar lançadas durante o mês entram abaixo delas. Os meses anteriores ao início não são tocados."""
from __future__ import annotations

import calendar
import datetime as dt
import re
import unicodedata

from . import db, tables
from .util import num

INICIO_PADRAO = "2026-12"           # o modelo passa a valer a partir deste mês (novembro/2026 fica como está)

# (código DRE, descrição, dia, parcela "n/total" no mês PARCELA_REF) — ordem da planilha
PARCELA_REF = "2026-11"
PLANILHA = [
    (40, "HDI SEGUROS - PALIO", "03", "7/10"),
    (40, "HDI SEGUROS - STRADA /ETIOS SD", "03", "10/10"),
    (29, "FACEBK", "03", None),
    (38, "google one", "03", None),
    (38, "ebn Canva", "03", None),
    (38, "Vercel mkt neon", "03", None),
    (57, "iof despesa", "03", None),
    (47, "MABMED 1 X 3 clinica medicina do trabalho", "05", None),
    (34, "Salários - CLT (ADMINISTRATIVO)", "05", None),
    (30, "Salários - CLT (VENDEDOR)", "05", None),
    (26, "Salários - CLT (COORDENADOR DE OBRAS)", "05", None),
    (43, "VALE TRANSPORTE", "05", None),
    (25, "Salario COOPERATIVA(AUXILIAR OBRA) PJ", "05", None),
    (25, "Salario COOPERATIVA(AUXILIAR OBRA) PJ", "05", None),
    (42, "Salario COOPERATIVA(ALMOXARIFADO) PJ", "05", None),
    (30, "Salario COOPERATIVA(VENDEDOR) PJ", "05", None),
    (25, "Salario COOPERATIVA (ENGENHEIRO) PJ", "05", None),
    (42, "Taxa Salários - Cooperativa", "05", None),
    (36, "Aluguel Escritório", "05", None),
    (42, "Salario ADM(Financeiro) PJ", "05", None),
    (46, "ESTAGIÁRIO", "05", None),
    (50, "Pagamento 03 x 16 Marcelo Saldania", "05", None),
    (57, "Banco do Brasil", "05", None),
    (57, "Santander", "08", None),
    (23, "Combustivel Ticket solucoes", "09", None),
    (38, "Pampulha Energia(Solarvielw)", "09", None),
    (4, "energia compartilhada", "10", None),
    (36, "Aluguel Estoque(Lava rapido)", "10", None),
    (50, "Compra ponto -Estoque novo(Robson) 8x16", "10", None),
    (9, "ISS Iluminar", "10", None),
    (23, "Rastreadores (LOGSAT)", "10", None),
    (47, "Sindicato  Engenesc", "10", None),
    (37, "Internet (DEB AUT)", "10", None),
    (39, "Escritório Contabil ILUMINAR", "10", None),
    (39, "Escritório Contabil ENGENESC", "10", None),
    (30, "Vale- AD. SALARIO ENGENESC (Comercial)", "15", None),
    (34, "Vale- AD. SALARIO ENGENESC (ADM)", "15", None),
    (26, "Vale- AD. SALARIO ENGENESC (coordenador)", "15", None),
    (23, "Pedágios", "15", None),
    (44, "FGTS LUMERIS", "20", None),
    (45, "INSS -DARF LUMERIS", "20", None),
    (10, "DAS LUMERIS", "20", None),
    (38, "IPPF- Plataforma  Assinaturas", "21", None),
    (37, "CPFL - Energia (DEB. AUT)", "21", None),
    (23, "Ticket Log", "23", None),
    (48, "Água  Escritorio (SANTANDER)", "26", None),
    (48, "Água  Estoque novo (SANTANDER)", "26", None),
    (40, "Seguro de vida LUMERIS", "28", None),
    (37, "CPFL - Energia Escritório", "29", None),
    (43, "Cartão Flash - Cooperados", "30", None),
    (23, "Pedágios", "30", None),
]

SQL = """CREATE TABLE IF NOT EXISTS custos_modelo (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ordem INTEGER, codigo INTEGER, descricao TEXT, empresa TEXT, dia TEXT,
    fornecedor TEXT, conta_id INTEGER, parcela TEXT, parcela_ref TEXT, ativo INTEGER DEFAULT 1, observacao TEXT)"""


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b\d{1,2}\s*/\s*\d{1,2}\b", " ", s)          # tira "07/10" (parcela no nome)
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def _empresa(desc) -> str:
    u = str(desc or "").upper()
    return "LUMERIS" if ("LUMERIS" in u or "ENGENESC" in u or "ENGENEX" in u) else "ILUMINAR"


def migrar(cur) -> None:
    """Cria a tabela e, uma única vez, grava o modelo da planilha."""
    cur.execute(SQL)
    cols = {r[1] for r in cur.execute("PRAGMA table_info(custos)")}
    if "modelo_id" not in cols:
        cur.execute("ALTER TABLE custos ADD COLUMN modelo_id INTEGER")
    if cur.execute("SELECT 1 FROM params WHERE chave='modelo_custos_semeado'").fetchone():
        return
    if cur.execute("SELECT COUNT(*) FROM custos_modelo").fetchone()[0] == 0:
        # empresa: a do lançamento mais recente com a mesma descrição (ou mesmo código e dia); sem histórico, pelo nome
        hist = cur.execute("SELECT descricao, empresa, codigo, dia FROM custos WHERE empresa IS NOT NULL "
                           "ORDER BY ano DESC, mes DESC, id DESC").fetchall()
        for i, (cod, desc, dia, parc) in enumerate(PLANILHA, 1):
            emp = next((h[1] for h in hist if _norm(h[0]) == _norm(desc)), None)
            if not emp and not any(x in desc.upper() for x in ("LUMERIS", "ENGENESC")):
                achados = {h[1] for h in hist if h[2] == cod and str(h[3] or "").zfill(2) == dia}
                emp = achados.pop() if len(achados) == 1 else None
            cur.execute("INSERT INTO custos_modelo (ordem, codigo, descricao, empresa, dia, parcela, parcela_ref, ativo) "
                        "VALUES (?,?,?,?,?,?,?,1)", (i * 10, cod, desc, emp or _empresa(desc), dia, parc, PARCELA_REF if parc else None))
    cur.execute("INSERT INTO params (chave, valor) VALUES ('modelo_custos_semeado','1') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor")
    if not cur.execute("SELECT 1 FROM params WHERE chave='modelo_inicio'").fetchone():
        cur.execute("INSERT INTO params (chave, valor) VALUES ('modelo_inicio', ?)", (INICIO_PADRAO,))


def _ym(s):
    try:
        a, m = str(s).split("-")[:2]
        return int(a), int(m)
    except (ValueError, AttributeError):
        return None


def parcela_no_mes(t: dict, ano: int, mes: int):
    """(texto da parcela no mês, acabou?) — a parcela anda um por mês a partir do mês de referência."""
    p, ref = str(t.get("parcela") or "").strip(), _ym(t.get("parcela_ref"))
    if not p or "/" not in p:
        return None, False
    try:
        x, tot = [int(v) for v in p.split("/")[:2]]
    except ValueError:
        return None, False
    if ref:
        x += (ano * 12 + mes) - (ref[0] * 12 + ref[1])
    if x < 1 or x > tot:
        return None, True
    return f"{x}/{tot}", False


def inicio(con):
    v = con.execute("SELECT valor FROM params WHERE chave='modelo_inicio'").fetchone()
    return _ym(v[0] if v else INICIO_PADRAO) or _ym(INICIO_PADRAO)


def gerar_mes(con, ano: int, mes: int, simular: bool = False) -> dict:
    """Cria no mês as linhas do modelo que ainda não estão lá (não duplica). Valor = o do mês anterior (previsão).
    Conferir o que já existe e criar o que falta é uma transação só (e o índice ux_custos_modelo_mes barra repetição)."""
    if simular:
        return _gerar(con, ano, mes, True)
    with db.transacao_imediata(con):
        return _gerar(con, ano, mes, False)


def _gerar(con, ano, mes, simular):
    """Sem commit: roda dentro da transação de quem chamou."""
    ano, mes = int(ano), int(mes)
    pa, pm = (ano, mes - 1) if mes > 1 else (ano - 1, 12)
    modelo = [dict(r) for r in con.execute("SELECT * FROM custos_modelo WHERE COALESCE(ativo,1)=1 ORDER BY ordem, id")]
    ja = {r[0] for r in con.execute("SELECT modelo_id FROM custos WHERE ano=? AND mes=? AND modelo_id IS NOT NULL", (ano, mes))}
    anteriores = [dict(r) for r in con.execute("SELECT * FROM custos WHERE ano=? AND mes=? ORDER BY id", (pa, pm))]
    usados = set()

    def anterior(t):
        # 1) a linha que o próprio modelo gerou no mês passado
        for r in anteriores:
            if r.get("modelo_id") == t["id"] and r["id"] not in usados:
                return r
        # 2) mesma descrição e empresa (preferindo o mesmo dia)  3) mesmo código, empresa e dia, se for único
        cands = [r for r in anteriores if r["id"] not in usados and not r.get("modelo_id")
                 and _norm(r["descricao"]) == _norm(t["descricao"]) and r["empresa"] == t["empresa"]]
        if not cands:
            c3 = [r for r in anteriores if r["id"] not in usados and not r.get("modelo_id") and r["codigo"] == t["codigo"]
                  and r["empresa"] == t["empresa"] and str(r.get("dia") or "").zfill(2) == str(t.get("dia") or "").zfill(2)]
            cands = c3 if len(c3) == 1 else []
        cands.sort(key=lambda r: str(r.get("dia") or "").zfill(2) != str(t.get("dia") or "").zfill(2))
        return cands[0] if cands else None

    criar = []
    for t in modelo:
        if t["id"] in ja:
            continue
        parcela, acabou = parcela_no_mes(t, ano, mes)
        if acabou:
            continue
        a = anterior(t)
        if a:
            usados.add(a["id"])
        criar.append((t, parcela, num(a["valor"]) if a else 0.0))
    if simular:
        return {"a_criar": len(criar), "destino": [ano, mes], "modelo": len(modelo)}
    for t, parcela, valor in criar:
        venc = None
        try:
            dia = int(float(str(t.get("dia") or "").strip()))
            venc = dt.date(ano, mes, min(max(dia, 1), calendar.monthrange(ano, mes)[1])).isoformat()
        except ValueError:
            pass
        # o vínculo com o modelo vai no mesmo INSERT: é ele que o índice único usa para barrar a linha repetida
        con.execute("INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, dia, status, vencimento, fornecedor, conta_id, parcela, "
                    "observacao, modelo_id) VALUES (?,?,?,?,?,?,?, 'AGENDADO', ?,?,?,?,?,?)",
                    (ano, mes, t["codigo"], t["descricao"], t["empresa"], round(valor, 2), None if t.get("dia") is None else str(t.get("dia")),
                     venc, t.get("fornecedor"), t.get("conta_id"), parcela, t.get("observacao"), t["id"]))
    return {"criados": len(criar), "destino": [ano, mes]}


_feito = {"mes": None}


def garantir_mes_atual(con, hoje=None) -> None:
    """Roda sozinho: na primeira chamada de cada mês (a partir do início do modelo) abre o mês com o modelo."""
    hoje = hoje or dt.date.today()
    alvo = (hoje.year, hoje.month)
    if _feito["mes"] == alvo:
        return
    try:
        if alvo >= inicio(con):
            r = con.execute("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'").fetchone()
            if not r or (_ym(r[0]) or (0, 0)) < alvo:
                try:
                    db.make_backup(con, "antes_abrir_mes")
                except Exception:
                    pass
                # a rotina de fundo e uma gravação podem chegar juntas na virada do mês: quem entrar na transação primeiro
                # abre o mês e marca; a outra confere de novo lá dentro e não faz nada
                with db.transacao_imediata(con):
                    r = con.execute("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'").fetchone()
                    if not r or (_ym(r[0]) or (0, 0)) < alvo:
                        _gerar(con, *alvo, False)
                        con.execute("INSERT INTO params (chave, valor) VALUES ('modelo_ultimo_mes', ?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor", (f"{alvo[0]}-{alvo[1]:02d}",))
        _feito["mes"] = alvo
    except Exception:
        import traceback
        traceback.print_exc()
