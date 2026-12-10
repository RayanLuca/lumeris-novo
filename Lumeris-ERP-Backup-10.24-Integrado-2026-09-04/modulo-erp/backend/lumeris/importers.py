"""Importa os dados das planilhas atuais (DRE_LUMERIS.xlsx e Conciliacao_Bancaria.xlsm)."""
from __future__ import annotations

import datetime as dt
import unicodedata
import warnings

from . import conciliacao, db
from .util import eval_simple_formula, iso, norm_empresa, num_or_none

warnings.filterwarnings("ignore")


def _norm(s) -> str:
    s = unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode()
    return " ".join(s.upper().split())


def _find_sheet(wb, *needles):
    for ws in wb.worksheets:
        n = _norm(ws.title)
        if all(x in n for x in needles):
            return ws
    return None


def _v(cell):
    """Valor da célula: usa o número digitado, resolve fórmulas aritméticas simples (=4277*6)
    e ignora fórmulas que dependem de outras células."""
    x = cell.value if hasattr(cell, "value") else cell
    if isinstance(x, str):
        x = x.strip()
        if x.startswith("="):
            return eval_simple_formula(x)
        return x or None
    return x


def _money(cell):
    x = _v(cell)
    if isinstance(x, (int, float)):
        return float(x)
    return None


def _text(cell):
    x = _v(cell)
    if x is None:
        return None
    if isinstance(x, float) and x.is_integer():
        x = int(x)
    return str(x).strip() or None


def _date(cell):
    x = _v(cell)
    return iso(x)


def _col(ws, r, letter):
    return ws[f"{letter}{r}"]


def _insert(con, table, rows):
    if not rows:
        return 0
    cols = list(rows[0].keys())
    q = f"INSERT INTO {table} ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})"
    con.executemany(q, [tuple(r[c] for c in cols) for r in rows])
    return len(rows)


def import_dre(con, path, modo="substituir", ano=None):
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=False)
    res = {"instalacao": 0, "manutencao": 0, "continua": 0, "seguros": 0, "custos": 0, "parametros": 0,
           "dados_mensais": 0, "avisos": []}
    p = db.get_params(con)
    default_emp = norm_empresa(p.get("empresa_conta_azul"))
    default_abas = norm_empresa(p.get("empresa_padrao_abas"), default_emp)

    # ---- parâmetros (pelo rótulo da coluna B)
    ws = _find_sheet(wb, "PARAMETROS")
    novos = {}
    if ws:
        mapa = [("ANO DE REFERENCIA", "ano"), ("MES DE FECHAMENTO (1", "mes_fechamento"),
                ("MARGEM MINIMA", "margem_minima"), ("CUSTO INTERNO", "custo_interno_modulo"),
                ("SALDO DE ESTOQUE INICIAL", "estoque_inicial"), ("VALOR PAGO POR MODULO", "valor_modulo_terceirizado"),
                ("POTENCIA MEDIA", "wp_modulo"), ("EMPRESA DOS LANCAMENTOS", "empresa_conta_azul"),
                ("EMPRESA PADRAO", "empresa_padrao_abas")]
        for r in range(1, ws.max_row + 1):
            rot = _norm(ws.cell(r, 2).value)
            for chave_rot, chave in mapa:
                if rot.startswith(chave_rot):
                    val = _v(ws.cell(r, 3))
                    if val is not None:
                        novos[chave] = norm_empresa(val) if chave in ("empresa_conta_azul", "empresa_padrao_abas") else val
    if novos:
        db.set_params(con, novos)
        res["parametros"] = len(novos)
        p = db.get_params(con)
        default_emp = norm_empresa(p.get("empresa_conta_azul"))
        default_abas = norm_empresa(p.get("empresa_padrao_abas"), default_emp)
    ano = int(ano or p["ano"])

    with db.WRITE_LOCK:
        if modo == "substituir":
            for t in ("instalacao", "manutencao", "continua", "seguros", "custos"):
                con.execute(f"DELETE FROM {t}")

        # bloco "DADOS MENSAIS PARA OS KPIs E O RESUMO" (estoque, saídas, caixa, colaboradores; por empresa)
        wsp = _find_sheet(wb, "PARAMETROS")
        if wsp:
            rotulos = {_norm(nome): chave for chave, nome, _ in db.INDICADORES_MENSAIS}
            pacote = {}
            for r in range(1, wsp.max_row + 1):
                chave = rotulos.get(_norm(wsp.cell(r, 8).value))
                emp = norm_empresa(_text(wsp.cell(r, 9)), "")
                if not chave or not emp:
                    continue
                vals = [_money(wsp.cell(r, 10 + m)) for m in range(12)]
                if any(v is not None for v in vals):
                    pacote.setdefault(chave, {})[emp] = vals
            for ind in db.INDICADORES_GERAIS:        # estoque vale para o grupo: soma das empresas da planilha
                if ind in pacote:
                    soma = [None] * 12
                    for vals in pacote[ind].values():
                        for m, v in enumerate(vals):
                            if v is not None:
                                soma[m] = (soma[m] or 0.0) + v
                    pacote[ind] = {"GERAL": soma}
            if pacote:
                db.set_dados_mensais(con, ano, pacote)
                res["dados_mensais"] = sum(1 for d in pacote.values() for v in d.values() for x in v if x is not None)

        ws = _find_sheet(wb, "PROJETOS", "INSTALA")
        if ws:
            rows = []
            for r in range(6, ws.max_row + 1):
                idp, cli = _text(_col(ws, r, "A")), _text(_col(ws, r, "B"))
                if not idp and not cli:
                    continue
                rows.append({
                    "id_projeto": idp, "cliente": cli, "inicio": _date(_col(ws, r, "C")),
                    "mod_pagto": _text(_col(ws, r, "D")), "venda_valor": _money(_col(ws, r, "E")),
                    "status_projeto": _text(_col(ws, r, "F")), "status_nf": _text(_col(ws, r, "G")),
                    "valor_nf": _money(_col(ws, r, "H")), "data_conclusao": _date(_col(ws, r, "I")),
                    "entrada": _money(_col(ws, r, "J")), "data_entrada": _date(_col(ws, r, "K")),
                    "final": _money(_col(ws, r, "L")), "data_final": _date(_col(ws, r, "M")),
                    "total_recebido_planilha": _money(_col(ws, r, "N")), "nf_repasse": _text(_col(ws, r, "O")), "repasse_valor": _money(_col(ws, r, "P")),
                    "repasse_data": _date(_col(ws, r, "Q")), "compra_kit": _money(_col(ws, r, "R")),
                    "instalacao": _money(_col(ws, r, "S")), "material": _money(_col(ws, r, "T")),
                    "art": _money(_col(ws, r, "U")), "comissao": _money(_col(ws, r, "W")),
                    "equipe": _text(_col(ws, r, "AC")), "empresa": norm_empresa(_text(_col(ws, r, "AD")), default_emp),
                    "modulos": None, "observacao": None})
            res["instalacao"] = _insert(con, "instalacao", rows)
        else:
            res["avisos"].append("Aba 'PROJETOS INSTALAÇÃO' não encontrada.")

        ws = _find_sheet(wb, "PROJETOS", "MANUTEN")
        if ws:
            rows = []
            for r in range(5, ws.max_row + 1):
                idp, cli = _text(_col(ws, r, "A")), _text(_col(ws, r, "B"))
                if not idp and not cli:
                    continue
                rows.append({
                    "id_projeto": idp, "cliente": cli, "data": _date(_col(ws, r, "C")),
                    "mod_pagto": _text(_col(ws, r, "D")), "venda_valor": _money(_col(ws, r, "E")),
                    "status_fin": _text(_col(ws, r, "F")), "status_nf": _text(_col(ws, r, "G")),
                    "valor_nf": None, "data_conclusao": _date(_col(ws, r, "I")),
                    "entrada": _money(_col(ws, r, "J")), "data_entrada": _date(_col(ws, r, "K")),
                    "final": _money(_col(ws, r, "L")), "data_final": _date(_col(ws, r, "M")),
                    "instalacao": _money(_col(ws, r, "O")), "material": _money(_col(ws, r, "Q")),
                    "art": _money(_col(ws, r, "R")), "equipe": _text(_col(ws, r, "X")),
                    "empresa": norm_empresa(_text(_col(ws, r, "Y")), default_emp), "observacao": None})
            res["manutencao"] = _insert(con, "manutencao", rows)

        ws = _find_sheet(wb, "MANUTEN", "CONT")
        if ws:
            rows = []
            for r in range(5, ws.max_row + 1):
                idc, cli = _text(_col(ws, r, "A")), _text(_col(ws, r, "B"))
                if not idc and not cli:
                    continue
                rows.append({
                    "id_contrato": idc, "cliente": cli, "mod_pagto": _text(_col(ws, r, "C")),
                    "venda_valor": _money(_col(ws, r, "D")), "nf": _text(_col(ws, r, "E")),
                    "vencimento": _date(_col(ws, r, "F")), "status": (_text(_col(ws, r, "G")) or "").upper() or None,
                    "data_recebimento": _date(_col(ws, r, "H")), "instalacao": _money(_col(ws, r, "I")),
                    "material": _money(_col(ws, r, "K")), "art": _money(_col(ws, r, "L")),
                    "equipe": "Terceirizada", "empresa": norm_empresa(_text(_col(ws, r, "R")), default_abas),
                    "observacao": None})
            res["continua"] = _insert(con, "continua", rows)

        ws = _find_sheet(wb, "ISS")
        if ws:
            rows = []
            for r in range(6, ws.max_row + 1):
                num_, cli = _text(_col(ws, r, "B")), _text(_col(ws, r, "C"))
                if not num_ and not cli:
                    continue
                dr = _v(_col(ws, r, "H"))
                obs = None
                if isinstance(dr, str) and not iso(dr):
                    obs, dr = f"Datas de recebimento: {dr}", None
                rows.append({
                    "data": _date(_col(ws, r, "A")), "numero": num_, "cliente": cli,
                    "mod_pagto": _text(_col(ws, r, "D")), "valor": _money(_col(ws, r, "E")),
                    "status_fin": _text(_col(ws, r, "F")), "recebido": _money(_col(ws, r, "G")),
                    "data_recebimento": iso(dr), "seguradora": _money(_col(ws, r, "J")),
                    "empresa": norm_empresa(_text(_col(ws, r, "O")), default_abas), "observacao": obs})
            res["seguros"] = _insert(con, "seguros", rows)

        ws = _find_sheet(wb, "CUSTOS")
        if ws:
            rows = []
            for r in range(5, ws.max_row + 1):
                desc = _text(_col(ws, r, "C"))
                mes = _v(_col(ws, r, "A"))
                if not desc or not isinstance(mes, (int, float)):
                    continue
                cod = _v(_col(ws, r, "B"))
                cod = int(cod) if isinstance(cod, (int, float)) else None
                for emp, letter in (("ILUMINAR", "D"), ("LUMERIS", "E")):
                    val = _money(_col(ws, r, letter))
                    if not val:
                        continue
                    rows.append({"ano": ano, "mes": int(mes), "codigo": cod, "descricao": desc, "empresa": emp,
                                 "valor": val, "dia": _text(_col(ws, r, "F")),
                                 "status": (_text(_col(ws, r, "G")) or "").upper(), "observacao": None})
            res["custos"] = _insert(con, "custos", rows)
        con.commit()
    return res


def import_conciliacao(con, path, modo="substituir"):
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=False)
    res = {"categorias": 0, "depara": 0, "lancamentos": 0, "extrato_inter": 0, "extrato_santander": 0,
           "avisos": []}
    with db.WRITE_LOCK:
        ws = _find_sheet(wb, "LISTAS")
        if ws:
            cats = [str(ws.cell(r, 1).value).strip() for r in range(5, ws.max_row + 1) if ws.cell(r, 1).value]
            for c in cats:
                con.execute("INSERT INTO categorias (nome) VALUES (?) ON CONFLICT DO NOTHING", (c,))
            res["categorias"] = len(cats)
            dep = [(str(ws.cell(r, 4).value).strip(), str(ws.cell(r, 5).value or "").strip())
                   for r in range(5, ws.max_row + 1) if ws.cell(r, 4).value]
            if dep:
                con.execute("DELETE FROM depara_extrato")
                con.executemany("INSERT INTO depara_extrato (palavra, categoria) VALUES (?,?)", dep)
            res["depara"] = len(dep)

        ws = _find_sheet(wb, "CONFIG")
        if ws:
            tol = _v(ws["B4"])
            if isinstance(tol, (int, float)):
                db.set_params(con, {"tolerancia_dias": int(tol)})
            for banco, letter in (("Inter", 2), ("Santander", 3)):
                g = lambda r: _v(ws.cell(r, letter))
                conciliacao.save_config(con, banco, {
                    "primeira_linha": g(8), "col_data": g(9), "col_desc": g(10), "col_desc2": g(11),
                    "col_valor": g(12), "col_debito": g(13)})

        ws = _find_sheet(wb, "LANCAMENTOS")
        if ws:
            if modo == "substituir":
                con.execute("DELETE FROM lancamentos")
            rows = []
            for r in range(5, ws.max_row + 1):
                tipo, valor = _text(ws.cell(r, 2)), _money(ws.cell(r, 4))
                if not tipo or valor is None:
                    continue
                man = _v(ws.cell(r, 9))
                rows.append({"tipo": "Receber" if tipo.lower().startswith("rec") else "Pagar",
                             "vencimento": iso(_v(ws.cell(r, 3))), "valor": abs(valor),
                             "fornecedor_cliente": _text(ws.cell(r, 5)), "categoria": _text(ws.cell(r, 6)),
                             "centro_custos": _text(ws.cell(r, 7)), "observacao": _text(ws.cell(r, 8)),
                             "conciliar_manual": int(man) if isinstance(man, (int, float)) else None})
            res["lancamentos"] = _insert(con, "lancamentos", rows)

        # a planilha antiga tinha abas Inter e Santander; aqui o extrato é por empresa
        # (a aba Inter alimenta o extrato Iluminar e a Santander o da Lumeris — ajuste em Conciliação se for diferente)
        for banco, slot in (("Inter", "ILUMINAR"), ("Santander", "LUMERIS")):
            ws = _find_sheet(wb, _norm(banco))
            if not ws:
                continue
            grid = []
            for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row, 2500), max_col=26, values_only=True):
                cells = []
                for c in row:
                    if isinstance(c, (dt.datetime, dt.date)):
                        c = c.isoformat()[:10]
                    elif isinstance(c, str):
                        c = c.strip() or None
                    cells.append(c)
                grid.append(cells)
            while grid and all(v is None for v in grid[-1]):
                grid.pop()
            if grid:
                from . import banco as banco_mod
                nome_conta = "Banco Inter Iluminar" if slot == "ILUMINAR" else "Banco Inter Lumeris"
                r = con.execute("SELECT id FROM contas_fin WHERE nome=?", (nome_conta,)).fetchone()
                if r:
                    out = banco_mod.importar(con, r["id"], "planilha de conciliação", grid, cfg=conciliacao.get_config(con).get(slot))
                    res["extrato_" + banco.lower()] = out.get("novas", 0)
        con.commit()
    return res


def _custos_layout_dre(ws, ano):
    rows = []
    for r in range(5, ws.max_row + 1):
        desc = _text(_col(ws, r, "C"))
        mes = _v(_col(ws, r, "A"))
        if not desc or not isinstance(mes, (int, float)):
            continue
        cod = _v(_col(ws, r, "B"))
        cod = int(cod) if isinstance(cod, (int, float)) else None
        for emp, letter in (("ILUMINAR", "D"), ("LUMERIS", "E")):
            val = _money(_col(ws, r, letter))
            if val:
                rows.append({"ano": ano, "mes": int(mes), "codigo": cod, "descricao": desc, "empresa": emp, "valor": val,
                             "dia": _text(_col(ws, r, "F")), "status": (_text(_col(ws, r, "G")) or "").upper(),
                             "observacao": None})
    return rows


def _custos_por_cabecalho(ws, ano, default_emp):
    """Aceita qualquer planilha de custos com cabeçalho: Mês ou Data, Código, Descrição, Iluminar/Lumeris
    (colunas de valor) ou Valor + Empresa, Dia, Status, Observação."""
    hdr = None
    for r in range(1, min(ws.max_row, 30) + 1):
        cels = {c: _norm(ws.cell(r, c).value) for c in range(1, ws.max_column + 1) if ws.cell(r, c).value is not None}
        if any(v.startswith("DESCRI") or "CUSTO" in v for v in cels.values()) and len(cels) >= 3:
            hdr = (r, cels)
            break
    if not hdr:
        return None
    r0, cels = hdr
    m = {}
    for c, v in cels.items():
        if v.startswith("DESCRI") or v.startswith("CUSTOS FIXOS"):
            m.setdefault("desc", c)
        elif v in ("MES", "MES (1-12)") or v.startswith("MES"):
            m.setdefault("mes", c)
        elif v == "ANO":
            m["ano"] = c
        elif v.startswith("DATA") or v.startswith("VENC"):
            m.setdefault("data", c)
        elif v.startswith("COD") or v == "DRE" or v.startswith("DRE "):
            m.setdefault("cod", c)
        elif v == "ILUMINAR":
            m["ILUMINAR"] = c
        elif v == "LUMERIS":
            m["LUMERIS"] = c
        elif v.startswith("VALOR"):
            m.setdefault("valor", c)
        elif v.startswith("EMPRESA"):
            m["emp"] = c
        elif v == "DIA":
            m["dia"] = c
        elif v.startswith("STATUS"):
            m["status"] = c
        elif v.startswith("OBS"):
            m["obs"] = c
    if "desc" not in m or ("mes" not in m and "data" not in m) or not ("valor" in m or "ILUMINAR" in m or "LUMERIS" in m):
        return None
    rows = []
    for r in range(r0 + 1, ws.max_row + 1):
        desc = _text(ws.cell(r, m["desc"]))
        if not desc:
            continue
        a, mes = ano, None
        dia_txt = None
        if "data" in m:
            raw = _v(ws.cell(r, m["data"]))
            d = iso(raw) if isinstance(raw, (dt.date, dt.datetime)) or (isinstance(raw, str) and len(raw) >= 8) else None
            if d:
                a, mes = int(d[:4]), int(d[5:7])
            else:
                dia_txt = _text(ws.cell(r, m["data"]))
        if "mes" in m:
            x = _v(ws.cell(r, m["mes"]))
            if isinstance(x, (int, float)) and 1 <= int(x) <= 12:
                mes = int(x)
            elif isinstance(x, (dt.date, dt.datetime)):
                a, mes = x.year, x.month
        if "ano" in m:
            x = _v(ws.cell(r, m["ano"]))
            if isinstance(x, (int, float)):
                a = int(x)
        if not mes:
            continue
        cod = _v(ws.cell(r, m["cod"])) if "cod" in m else None
        cod = int(cod) if isinstance(cod, (int, float)) else None
        comuns = {"ano": a, "mes": mes, "codigo": cod, "descricao": desc,
                  "dia": _text(ws.cell(r, m["dia"])) if "dia" in m else dia_txt,
                  "status": ((_text(ws.cell(r, m["status"])) or "") if "status" in m else "").upper(),
                  "observacao": _text(ws.cell(r, m["obs"])) if "obs" in m else None}
        if "ILUMINAR" in m or "LUMERIS" in m:
            for emp in ("ILUMINAR", "LUMERIS"):
                val = _money(ws.cell(r, m[emp])) if emp in m else None
                if val:
                    rows.append({**comuns, "empresa": emp, "valor": val})
        else:
            val = _money(ws.cell(r, m["valor"]))
            if val:
                emp = norm_empresa(_text(ws.cell(r, m["emp"])) if "emp" in m else None, default_emp)
                rows.append({**comuns, "empresa": emp, "valor": val})
    return rows


def import_custos(con, path, modo="substituir", ano=None):
    """Importa só os custos. Lê a aba CUSTOS (ou a primeira aba com cabeçalho reconhecível);
    se não achar cabeçalho, usa o layout da planilha DRE_LUMERIS (A=mês, B=código, C=descrição, D/E=valores)."""
    import openpyxl
    wb = openpyxl.load_workbook(path, data_only=False)
    p = db.get_params(con)
    ano = int(ano or p["ano"])
    default_emp = norm_empresa(p.get("empresa_conta_azul"))
    cand = [w for w in wb.worksheets if "CUSTO" in _norm(w.title)] + list(wb.worksheets)
    rows, usada, avisos = None, None, []
    for ws in cand:
        rows = _custos_por_cabecalho(ws, ano, default_emp)
        if rows:
            usada = ws.title
            break
    if not rows:
        ws = _find_sheet(wb, "CUSTOS") or wb.worksheets[0]
        rows = _custos_layout_dre(ws, ano)
        usada = ws.title
        if rows:
            avisos.append("Cabeçalho não reconhecido; usei o layout da aba CUSTOS da DRE_LUMERIS.")
    if not rows:
        raise ValueError("Não encontrei custos. A planilha precisa ter colunas como Mês (ou Data), Descrição e Valor "
                         "(ou Iluminar / Lumeris).")
    anos = sorted({r["ano"] for r in rows})
    meses = sorted({(r["ano"], r["mes"]) for r in rows})
    ignorados = 0
    with db.WRITE_LOCK:
        if modo == "substituir":
            con.executemany("DELETE FROM custos WHERE ano=?", [(a,) for a in anos])
        elif modo == "meses":
            con.executemany("DELETE FROM custos WHERE ano=? AND mes=?", meses)
        elif modo == "acrescentar":
            # não duplica: ignora o que já existe com o mesmo mês, código, descrição, empresa e valor
            chave = lambda r: (int(r["ano"] or 0), int(r["mes"] or 0), r["codigo"] or None, _norm(r["descricao"]), r["empresa"], round(float(r["valor"] or 0), 2))
            ja = {}
            for x in con.execute("SELECT ano, mes, codigo, descricao, empresa, valor FROM custos"):
                k = chave(dict(x))
                ja[k] = ja.get(k, 0) + 1
            novos = []
            for r in rows:
                k = chave(r)
                if ja.get(k, 0) > 0:
                    ja[k] -= 1
                    ignorados += 1
                else:
                    novos.append(r)
            rows = novos
        n = _insert(con, "custos", rows) if rows else 0
        con.commit()
    rot = {"substituir": " (custos desses anos foram substituídos).", "meses": " (só os meses da planilha foram substituídos; os demais ficaram intactos).",
           "acrescentar": ""}.get(modo, "")
    avisos.append(f"Aba lida: {usada}. Anos: {', '.join(map(str, anos))}" + (rot or "."))
    if ignorados:
        avisos.append(f"{ignorados} linha(s) já existiam e foram ignoradas (sem duplicar).")
    if any(not (r.get("status") or "").strip() for r in rows):
        avisos.append("Linhas sem Status entram como contas a pagar em aberto; use OK para o que já foi pago.")
    sem_cod = sum(1 for r in rows if r["codigo"] is None)
    if sem_cod:
        avisos.append(f"{sem_cod} linha(s) sem código DRE ficam fora da DRE até você informar o código.")
    return {"custos": n, "avisos": avisos}
