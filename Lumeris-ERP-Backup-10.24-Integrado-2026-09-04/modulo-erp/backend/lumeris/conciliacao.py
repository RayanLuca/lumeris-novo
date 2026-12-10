"""Conciliação bancária: leitura dos extratos (Inter/Santander), extrato unificado e cruzamento
com os lançamentos (contas a pagar/receber). Mesmas regras da planilha Conciliacao_Bancaria."""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import re

from . import db
from .util import num, parse_date

BANCOS = ("ILUMINAR", "LUMERIS")      # um extrato por empresa (conta bancária da empresa)
MAX_COLS = 26
_ALIAS = {"INTER": "ILUMINAR", "SANTANDER": "LUMERIS"}   # nomes antigos continuam funcionando
_ORIGENS_COM_DATA_PENDENTE = ("instalacao", "manutencao", "continua", "seguros")


def norm_banco(x):
    """Nome do extrato (empresa). Aceita 'Iluminar', 'LUMERIS' e os antigos 'Inter'/'Santander'; None se inválido."""
    k = str(x or "").strip().upper()
    k = _ALIAS.get(k, k)
    return k if k in BANCOS else None


# ------------------------------------------------------------------ leitura de arquivos
def _clean_cell(v):
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    if isinstance(v, dt.date):
        return v.isoformat()
    if isinstance(v, str):
        v = v.strip()
        return v if v else None
    return v


def _decode(content: bytes) -> str:
    for enc in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            return content.decode(enc)
        except UnicodeDecodeError:
            continue
    return content.decode("utf-8", errors="replace")


def grid_from_text(text: str) -> list[list]:
    """Texto colado (do Excel = tabulações) ou CSV (ponto e vírgula / vírgula)."""
    lines = [ln for ln in text.splitlines()]
    sample = "\n".join(lines[:30])
    delim = max([";", "\t", ","], key=lambda d: sample.count(d))
    if sample.count(delim) == 0:
        delim = ";"
    rows = []
    for rec in csv.reader(io.StringIO("\n".join(lines)), delimiter=delim):
        cells = [_clean_cell(c) for c in rec[:MAX_COLS]]
        rows.append(cells)
    return rows


def grid_from_ofx(text: str) -> list[list]:
    rows = []
    for blk in re.findall(r"<STMTTRN>(.*?)</STMTTRN>", text, flags=re.S | re.I):
        def tag(name):
            m = re.search(rf"<{name}>\s*([^<\r\n]+)", blk, flags=re.I)
            return m.group(1).strip() if m else None
        d = tag("DTPOSTED") or ""
        date = f"{d[0:4]}-{d[4:6]}-{d[6:8]}" if len(d) >= 8 else None
        try:
            val = float((tag("TRNAMT") or "0").replace(",", "."))
        except ValueError:
            val = None
        rows.append([date, tag("MEMO") or tag("NAME"), val])
    return rows


def grid_from_xlsx(content: bytes) -> list[list]:
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    ws = wb.worksheets[0]
    rows = []
    for row in ws.iter_rows(values_only=True):
        rows.append([_clean_cell(c) for c in list(row)[:MAX_COLS]])
    wb.close()
    return rows


def parse_extrato_arquivo(nome: str, content: bytes):
    """Devolve (grid, config_sugerida|None)."""
    low = (nome or "").lower()
    if low.endswith((".xlsx", ".xlsm")):
        return grid_from_xlsx(content), None
    if low.endswith(".xls"):
        raise ValueError("Arquivo .xls (Excel antigo) não é suportado. Abra no Excel e salve como .xlsx ou .csv.")
    text = _decode(content)
    if low.endswith((".ofx", ".qfx")) or "<OFX>" in text.upper()[:2000]:
        return grid_from_ofx(text), {"primeira_linha": 1, "col_data": 1, "col_desc": 2,
                                     "col_desc2": None, "col_valor": 3, "col_debito": None}
    return grid_from_text(text), None


# ------------------------------------------------------------------ banco de dados
def get_config(con):
    return {r["banco"]: dict(r) for r in con.execute("SELECT * FROM extrato_config")}


def save_config(con, banco, cfg):
    banco = norm_banco(banco) or banco
    with db.WRITE_LOCK:
        con.execute("""INSERT INTO extrato_config (banco, primeira_linha, col_data, col_desc, col_desc2, col_valor, col_debito)
                       VALUES (?,?,?,?,?,?,?) ON CONFLICT(banco) DO UPDATE SET
                       primeira_linha=excluded.primeira_linha, col_data=excluded.col_data, col_desc=excluded.col_desc,
                       col_desc2=excluded.col_desc2, col_valor=excluded.col_valor, col_debito=excluded.col_debito""",
                    (banco, _int(cfg.get("primeira_linha")), _int(cfg.get("col_data")), _int(cfg.get("col_desc")),
                     _int(cfg.get("col_desc2")), _int(cfg.get("col_valor")), _int(cfg.get("col_debito"))))
        con.commit()


def _int(x):
    try:
        return None if x in (None, "") else int(x)
    except (TypeError, ValueError):
        return None


def save_extrato_raw(con, banco, grid):
    banco = norm_banco(banco) or banco
    with db.WRITE_LOCK:
        con.execute("DELETE FROM extrato_bruto WHERE banco=?", (banco,))
        con.executemany("INSERT INTO extrato_bruto (banco, linha, dados) VALUES (?,?,?)",
                        [(banco, i + 1, json.dumps(r, ensure_ascii=False)) for i, r in enumerate(grid)])
        con.commit()


def get_extrato_raw(con, banco):
    banco = norm_banco(banco) or banco
    return [json.loads(r["dados"]) for r in
            con.execute("SELECT dados FROM extrato_bruto WHERE banco=? ORDER BY linha", (banco,))]


# ------------------------------------------------------------------ extrato unificado
def parse_valor(x):
    if isinstance(x, (int, float)):
        return round(float(x), 2)
    if x is None or str(x).strip() == "":
        return 0.0
    s = str(x).strip().replace("R$", "").replace(" ", "").replace(" ", "")
    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg, s = True, s[1:-1]
    if s.endswith("-"):
        neg, s = True, s[:-1]
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    try:
        v = float(s)
    except ValueError:
        return None
    return round(-abs(v) if neg else v, 2)


def _cell(row, col):
    if not col or col < 1 or col > len(row):
        return None
    return row[col - 1]


def categoria_sugerida(desc, depara):
    up = (desc or "").upper()
    for palavra, cat in depara:
        if palavra and palavra.upper() in up:
            return cat
    return ""


def extrato_unificado_legado(con):
    """Extrato a partir das grades brutas antigas (só usado na migração para o extrato permanente)."""
    cfg = get_config(con)
    depara = [(r["palavra"], r["categoria"]) for r in
              con.execute("SELECT palavra, categoria FROM depara_extrato ORDER BY id")]
    out, n = [], 0
    for banco in BANCOS:
        c = cfg.get(banco)
        grid = get_extrato_raw(con, banco)
        if not c or not grid or not c.get("primeira_linha") or not c.get("col_data"):
            continue
        ini = c["primeira_linha"]
        # até a última linha preenchida na coluna da Data
        ultima = 0
        for i, row in enumerate(grid, start=1):
            if _cell(row, c["col_data"]) not in (None, ""):
                ultima = i
        for i in range(ini, ultima + 1):
            row = grid[i - 1]
            bruto_data = _cell(row, c["col_data"])
            if all(v in (None, "") for v in row):
                continue
            n += 1
            d = parse_date(bruto_data)
            d1 = _cell(row, c["col_desc"])
            d2 = _cell(row, c.get("col_desc2"))
            desc = " | ".join(str(x).strip() for x in (d1, d2) if x not in (None, "")).strip()
            val_raw = _cell(row, c["col_valor"])
            val = parse_valor(val_raw)
            deb_raw = _cell(row, c.get("col_debito"))
            if val is not None and c.get("col_debito") and deb_raw not in (None, ""):
                deb = parse_valor(deb_raw)
                val = None if deb is None else round(val - abs(deb), 2)
            out.append({"n": n, "banco": banco, "linha_banco": i,
                        "data": d.isoformat() if d else None, "descricao": desc, "valor": val,
                        "categoria_sugerida": categoria_sugerida(desc, depara)})
    return out


def extrato_unificado(con, todos=False):
    """Movimentações do extrato permanente (todas as contas financeiras), no formato usado pelo cruzamento, fluxo e
    relatórios. `banco` = empresa da conta; arquivadas e transferências entre contas ficam de fora."""
    depara = [(r["palavra"], r["categoria"]) for r in
              con.execute("SELECT palavra, categoria FROM depara_extrato ORDER BY id")]
    out = []
    rows = con.execute(
        "SELECT m.*, c.empresa AS empresa, c.nome AS conta_nome FROM extrato_mov m JOIN contas_fin c ON c.id=m.conta_id "
        + ("" if todos else "WHERE m.arquivado=0 AND m.id NOT IN (SELECT mov_id FROM conc_link WHERE origem IN ('transferencia','ajuste')) ")
        + "ORDER BY m.data, m.id").fetchall()
    for r in rows:
        out.append({"n": r["id"], "banco": r["empresa"], "conta_id": r["conta_id"], "conta": r["conta_nome"],
                    "linha_banco": r["id"], "data": r["data"], "descricao": r["descricao"] or "", "valor": r["valor"],
                    "categoria_sugerida": categoria_sugerida(r["descricao"], depara)})
    return out


# ------------------------------------------------------------------ cruzamento
def conciliar(titulos, ext, hoje, tol, auto=True):
    """Cruza títulos (a pagar/receber de qualquer origem) com o extrato da MESMA empresa.
    Preenche em cada título: valor_sinal, no_periodo, n_extrato, data_baixa, conciliado, ambiguo e status_conciliacao.
    Ordem: vínculos manuais; depois mesmo valor com data dentro da tolerância (títulos já baixados têm prioridade)."""
    validos = [e for e in ext if e["data"] and isinstance(e["valor"], (int, float))]
    faixa = {}
    for e in validos:
        d = parse_date(e["data"])
        f = faixa.setdefault(e["banco"], [d, d])
        f[0], f[1] = min(f[0], d), max(f[1], d)
    geral = [min(f[0] for f in faixa.values()), max(f[1] for f in faixa.values())] if faixa else None
    ext_by_n = {e["n"]: e for e in ext}
    um_dia = dt.timedelta(days=1)

    for t in titulos:
        t["valor_sinal"] = round(-abs(t["valor"]) if t["tipo"] == "pagar" else abs(t["valor"]), 2)
        ref = parse_date(t.get("baixa_data")) if t.get("baixado_manual") and t.get("baixa_data") else parse_date(t.get("data_efetiva"))
        t["_ref"] = ref
        banco_t = t.get("empresa") if t.get("empresa_definida", True) else None   # sem empresa definida: vale qualquer extrato
        t["_banco"] = banco_t
        f = faixa.get(banco_t) if banco_t else geral
        t["no_periodo"] = bool(ref and f and f[0] - tol * um_dia <= ref <= f[1] + tol * um_dia)
        t["n_extrato"], t["data_baixa"], t["conciliado"], t["ambiguo"], t["status_conciliacao"] = None, None, False, False, ""

    # 1) vínculos manuais
    claimed = set()
    for t in titulos:
        m = t.get("conciliar_manual")
        if m in (None, ""):
            continue
        m = int(m)
        if m in ext_by_n:
            t["n_extrato"] = m
            claimed.add(m)
        else:
            t["n_extrato"] = "Nº inválido"

    # 2) cruzamento automático
    livres = {}
    for e in validos:
        if e["n"] not in claimed:
            livres.setdefault((e["banco"], e["valor"]), []).append(e)
    for lst in livres.values():
        lst.sort(key=lambda e: (e["data"], e["n"]))
    cand = [t for t in titulos if auto and t["no_periodo"] and t.get("conciliar_manual") in (None, "")]
    cand.sort(key=lambda t: (0 if t.get("baixado_manual") else 1, t["_ref"], t["chave"]))
    for t in cand:
        melhor = None
        for b in ([t["_banco"]] if t["_banco"] else list(BANCOS)):
            for e in livres.get((b, t["valor_sinal"]), []):
                gap = abs((parse_date(e["data"]) - t["_ref"]).days)
                if gap <= tol and (melhor is None or gap < melhor[0]):
                    melhor = (gap, e, b)
        if melhor:
            livres[(melhor[2], t["valor_sinal"])].remove(melhor[1])
            t["n_extrato"] = melhor[1]["n"]

    # ambiguidade: outro título da mesma empresa e valor também caberia na data do lançamento do extrato
    grupos = {}
    for t in titulos:
        if t["no_periodo"]:
            grupos.setdefault((t["_banco"], t["valor_sinal"]), []).append(t)
    for t in titulos:
        n = t["n_extrato"]
        if isinstance(n, int) and n in ext_by_n and t.get("conciliar_manual") in (None, ""):
            dx = parse_date(ext_by_n[n]["data"])
            t["ambiguo"] = any(o is not t and abs((o["_ref"] - dx).days) <= tol
                               for o in grupos.get((t["_banco"], t["valor_sinal"]), []))

    # 3) status
    uso = {}
    for t in titulos:
        m = t.get("conciliar_manual")
        if m not in (None, ""):
            uso[int(m)] = uso.get(int(m), 0) + 1
    # lote: vários títulos (ex.: folha paga num Pix só) apontando para a mesma linha do extrato; vale se a soma bater
    soma_lote = {}
    for t in titulos:
        m = t.get("conciliar_manual")
        if m not in (None, "") and uso.get(int(m), 0) > 1:
            soma_lote[int(m)] = round(soma_lote.get(int(m), 0) + t["valor_sinal"], 2)
    for t in titulos:
        n, m, ref = t["n_extrato"], t.get("conciliar_manual"), t["_ref"]
        lote = m not in (None, "") and uso.get(int(m), 0) > 1 and int(m) in ext_by_n
        if lote and abs(soma_lote[int(m)] - ext_by_n[int(m)]["valor"]) > 0.01:
            st = "Soma do lote diferente do extrato"
            t["n_extrato"] = n = None
            t["diferenca_lote"] = round(ext_by_n[int(m)]["valor"] - soma_lote[int(m)], 2)
        elif m not in (None, "") and uso.get(int(m), 0) > 1 and not lote:
            st = "Nº inválido"
        elif n == "Nº inválido":
            st = "Nº inválido"
        elif isinstance(n, int):
            st = "Conciliado (manual)" if m not in (None, "") else "Conciliado"
            t["conciliado"] = True
            t["data_baixa"] = ext_by_n[n]["data"]
        elif t.get("baixado_manual"):
            st = "Baixado (manual)"
            t["data_baixa"] = t.get("baixa_data")
        elif ref is None:
            st = "Sem previsão" if t.get("origem") in _ORIGENS_COM_DATA_PENDENTE else "Verificar vencimento"
        elif not t["no_periodo"]:
            st = "Fora do período do extrato" if ref < hoje else "Em aberto"
        else:
            st = "Atrasado / não localizado" if ref < hoje else "Em aberto"
        t["status_conciliacao"] = st
        t.pop("_ref", None)
        t.pop("_banco", None)
    return titulos


def lancamentos_com_status(con, ext=None, hoje=None):
    """Visão 'lançamentos' de todos os títulos (a pagar de Custos, a receber dos cadastros e avulsos) com o status
    do cruzamento com o extrato. Mantém os nomes de campos usados pela conciliação e pelo relatório."""
    from . import contas
    tits = contas.titulos_conciliados(con, ext=ext, hoje=hoje)
    out = []
    for t in tits:
        out.append({
            "id": t["ref"] if t["origem"] == "lancamento" else t["chave"], "cod": t["cod"] or t["chave"],
            "tipo": "Receber" if t["tipo"] == "receber" else "Pagar", "vencimento": t["data_efetiva"],
            "valor": t["valor"], "valor_sinal": t["valor_sinal"], "fornecedor_cliente": t["cliente"],
            "categoria": t["categoria"], "centro_custos": t["centro_custos"],
            "observacao": t["observacao_original"] or t["descricao"], "descricao": t["descricao"],
            "conciliar_manual": t["conciliar_manual"], "empresa": t["empresa"], "origem": t["origem"],
            "ref": t["ref"], "n": t["n"], "n_extrato": t["n_extrato"], "data_baixa": t["data_baixa"],
            "status": t["status_conciliacao"], "no_periodo": t["no_periodo"], "ambiguo": t["ambiguo"],
            "baixado_manual": t["baixado_manual"]})
    return out


def extrato_com_status(con, ext=None, lans=None):
    ext = extrato_unificado(con) if ext is None else ext
    lans = lancamentos_com_status(con, ext=ext) if lans is None else lans
    por_n, qtd_n = {}, {}
    for d in lans:
        if isinstance(d["n_extrato"], int) and str(d["status"]).startswith("Conciliado"):
            por_n[d["n_extrato"]] = d
            qtd_n[d["n_extrato"]] = qtd_n.get(d["n_extrato"], 0) + 1
    out = []
    for e in ext:
        e = dict(e)
        d = por_n.get(e["n"])
        e["lancamento"] = (d["cod"] if qtd_n.get(e["n"], 0) <= 1 else f'Lote de {qtd_n[e["n"]]} lançamentos') if d else ""
        e["lancamento_manual"] = bool(d and d.get("conciliar_manual") not in (None, ""))
        if not e["data"] or not isinstance(e["valor"], (int, float)):
            e["status"] = "Verificar leitura"
        elif d:
            e["status"] = "Conciliado (manual)" if e["lancamento_manual"] else "Conciliado"
        else:
            e["status"] = "Só no banco"
        out.append(e)
    return out


def painel(con):
    ext = extrato_unificado(con)
    lans = lancamentos_com_status(con, ext=ext)
    exs = extrato_com_status(con, ext=ext, lans=lans)

    def soma(items, key, cond):
        sel = [i for i in items if cond(i)]
        return len(sel), round(sum(i[key] for i in sel if isinstance(i.get(key), (int, float))), 2)

    e_tot = soma(exs, "valor", lambda i: i["status"] != "")
    e_con = soma(exs, "valor", lambda i: i["status"].startswith("Conciliado"))
    e_sb = soma(exs, "valor", lambda i: i["status"] == "Só no banco")
    e_vl = soma(exs, "valor", lambda i: i["status"] == "Verificar leitura")
    l_tot = soma(lans, "valor_sinal", lambda i: i["status"] not in ("", "Baixado (manual)", "Sem previsão"))
    l_con = soma(lans, "valor_sinal", lambda i: i["status"].startswith("Conciliado"))
    l_ab = soma(lans, "valor_sinal", lambda i: i["status"] == "Em aberto")
    l_at = soma(lans, "valor_sinal", lambda i: i["status"] == "Atrasado / não localizado")
    l_fp = soma(lans, "valor_sinal", lambda i: i["status"] == "Fora do período do extrato")
    l_pb = soma(lans, "valor_sinal", lambda i: i["status"].startswith("Nº ") or i["status"] == "Verificar vencimento")
    bancos = []
    for b in BANCOS:
        ent = soma(exs, "valor", lambda i, b=b: i["banco"] == b and isinstance(i["valor"], (int, float)) and i["valor"] > 0)
        sai = soma(exs, "valor", lambda i, b=b: i["banco"] == b and isinstance(i["valor"], (int, float)) and i["valor"] < 0)
        bancos.append({"banco": b, "entradas": {"qtd": ent[0], "valor": ent[1]},
                       "saidas": {"qtd": sai[0], "valor": sai[1]}})
    datas = [e["data"] for e in ext if e["data"]]
    row = lambda t: {"qtd": t[0], "valor": t[1]}
    return {
        "extrato": {"linhas": row(e_tot), "conciliadas": row(e_con), "so_no_banco": row(e_sb),
                    "verificar_leitura": row(e_vl)},
        "lancamentos": {"cadastrados": row(l_tot), "conciliados": row(l_con), "em_aberto": row(l_ab),
                        "atrasados": row(l_at), "fora_periodo": row(l_fp), "com_problema": row(l_pb)},
        "bancos": bancos,
        "conferencia": round(e_con[1] - l_con[1], 2),
        "periodo": {"inicio": min(datas) if datas else None, "fim": max(datas) if datas else None},
    }


def cadastrar_lancamento(con, d: dict) -> int:
    from .util import iso
    with db.WRITE_LOCK:
        cur = con.execute(
            "INSERT INTO lancamentos (tipo, vencimento, valor, fornecedor_cliente, categoria, centro_custos, observacao, conciliar_manual, empresa) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            (d.get("tipo"), iso(d.get("vencimento")), num(d.get("valor")), d.get("fornecedor_cliente"),
             d.get("categoria"), d.get("centro_custos"), d.get("observacao"), _int(d.get("conciliar_manual")),
             (str(d["empresa"]).strip().upper() if d.get("empresa") else None)))
        con.commit()
        return cur.lastrowid
