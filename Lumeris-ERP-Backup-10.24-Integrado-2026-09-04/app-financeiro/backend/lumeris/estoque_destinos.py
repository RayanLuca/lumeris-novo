"""Bloco Estoque – destinos das requisições: conferir o destino (projeto ou centro), achar o projeto pelo texto escrito
na planilha ou na tela (sugerir / resolver), lista de destinos sem vínculo, vincular um texto a um destino, cadastro de
centros, os centros especiais (ajuste de inventário e perdas) e a soma do material de cada projeto (campo Estoque).
Separado do estoque.py em 16/11/2026 sem mudar comportamento; o estoque.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import re

from . import db
from .util import norm_empresa, num
from .estoque_base import AJUSTE, PERDAS, PROJ_TABS, _chave_id, _norm


def _destino(con, alvo):
    """'instalacao:12' | 'manutencao:3' | 'centro:2' | '' -> (vinc_tab, vinc_ref, centro_id)."""
    alvo = str(alvo or "").strip()
    if not alvo:
        return None, None, None
    tipo, _, ref = alvo.partition(":")
    if tipo in PROJ_TABS and ref.isdigit():
        if not con.execute(f"SELECT 1 FROM {tipo} WHERE id=?", (int(ref),)).fetchone():
            raise ValueError("Projeto não encontrado.")
        return tipo, int(ref), None
    if tipo == "centro" and ref.isdigit():
        if not con.execute("SELECT 1 FROM estoque_centros WHERE id=?", (int(ref),)).fetchone():
            raise ValueError("Centro de custo não encontrado.")
        return None, None, int(ref)
    raise ValueError("Destino inválido.")


def _rotulo_destino(con, vinc_tab, vinc_ref, centro_id):
    if vinc_tab in PROJ_TABS:
        r = con.execute(f"SELECT id_projeto, cliente FROM {vinc_tab} WHERE id=?", (vinc_ref,)).fetchone()
        return f'{r["id_projeto"] or ""} {r["cliente"] or ""}'.strip() if r else None
    if centro_id:
        r = con.execute("SELECT nome FROM estoque_centros WHERE id=?", (centro_id,)).fetchone()
        return r["nome"] if r else None
    return None


def salvar_centro(con, d, cid=None):
    nome = (d.get("nome") or "").strip()
    if not nome:
        raise ValueError("Informe o nome do centro de custo.")
    cod = d.get("codigo_dre")
    cod = int(cod) if str(cod or "").isdigit() else None
    if cod is not None and not con.execute("SELECT 1 FROM plano_contas WHERE codigo=?", (cod,)).fetchone():
        raise ValueError("Linha da DRE inválida.")
    emp = norm_empresa(d.get("empresa"), "ILUMINAR")
    repetido = "Já existe um centro com esse nome."
    try:
        with db.WRITE_LOCK:
            if con.execute("SELECT 1 FROM estoque_centros WHERE nome=? AND id<>?", (nome, cid or 0)).fetchone():
                raise ValueError(repetido)
            if cid:
                con.execute("UPDATE estoque_centros SET nome=?, codigo_dre=?, empresa=?, ativo=? WHERE id=?",
                            (nome, cod, emp, 0 if d.get("ativo") in (0, False, "0") else 1, cid))
            else:
                cid = con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", (nome, cod, emp)).lastrowid
            con.commit()
    except db.IntegrityError:               # outro cadastro com o mesmo nome chegou junto (nome é único na tabela)
        con.rollback()
        raise ValueError(repetido)
    return cid


# ------------------------------------------------------------------ vínculo com projetos
PALAVRAS_VAZIAS = {"MN", "IE", "IEV", "LE", "LEV", "IEP", "DE", "DA", "DO", "DOS", "DAS", "E", "TROCA", "PREVENTIVA", "INVERSOR",
                   "PLACAS", "PLACA", "RETIRADA", "HIBRIDO", "CASA", "USINA", "AMPLIACAO", "SISTEMA", "COMPLETO", "MANUTENCAO",
                   "REDE", "PAINEL", "GERAL", "CABOS", "SOLAR", "RECOLOCACAO", "REPOSICIONAMENTO", "ESCRITORIO", "LIMPEZA"}


def _palavras(s):
    # letras repetidas viram uma só (GIOVANNI = GIOVANI); acentos já saem no _norm (LAÉRCIO = LAERCIO)
    return {re.sub(r"(.)\1+", r"\1", w) for w in re.findall(r"[A-Z]{3,}", _norm(s)) if w not in PALAVRAS_VAZIAS}


def _projetos(con):
    out = []
    for t in PROJ_TABS:
        for r in con.execute(f"SELECT id, id_projeto, cliente FROM {t}"):
            out.append({"tab": t, "id": r["id"], "id_projeto": r["id_projeto"], "cliente": r["cliente"],
                        "chave": _chave_id(r["id_projeto"]), "palavras": _palavras(f'{r["id_projeto"]} {r["cliente"]}')})
    return out


def _indice_projetos(con):
    """ID do projeto -> lista de projetos com esse ID (ID repetido é desempatado pelo nome do cliente)."""
    idx = {}
    for p in _projetos(con):
        if p["chave"]:
            idx.setdefault(p["chave"], []).append((p["tab"], p["id"], p["palavras"]))
    return idx


def sugerir(con, texto, projetos=None):
    """Projetos prováveis para um texto de destino. Pontos: número do projeto (mesmo mês/ano ou não, prefixo IE/IEV/LE…
    tanto faz) e palavras do nome do cliente. 'forte' = número e nome batem, ou número+mês+ano iguais com só um candidato."""
    projetos = projetos if projetos is not None else _projetos(con)
    k, pal = _chave_id(texto), _palavras(texto)
    num = int(m.group(1)) if (m := re.search(r"\b0*(\d{3,4})\b", _norm(texto))) else None
    cands = []
    for p in projetos:
        pk = p["chave"]
        pts, motivo = 0, []
        if pk and k and pk[1] == k[1] and pk[2:] == k[2:]:
            pts += 70
            motivo.append("mesmo nº, mês e ano" + ("" if pk[0] == k[0] else f" (prefixo {pk[0]})"))
        elif pk and num is not None and pk[1] == num:
            pts += 45
            motivo.append("mesmo nº do projeto")
        comuns = pal & p["palavras"]
        if comuns:
            pts += min(50, 25 * len(comuns))
            motivo.append("nome: " + ", ".join(sorted(comuns)).title())
        if pts >= 25:
            cands.append({"destino": f'{p["tab"]}:{p["id"]}', "rotulo": f'{p["id_projeto"] or ""} {p["cliente"] or ""}'.strip(),
                          "pontos": pts, "motivo": " · ".join(motivo)})
    cands.sort(key=lambda c: -c["pontos"])
    top = cands[:4]
    forte = bool(top) and top[0]["pontos"] >= 70 and (len(top) == 1 or top[0]["pontos"] - top[1]["pontos"] >= 25)
    return {"candidatos": top, "forte": forte}


def _centro_por_texto(con, texto):
    n = _norm(texto)
    for c in con.execute("SELECT id, nome FROM estoque_centros WHERE ativo=1"):
        cn = _norm(c["nome"])
        if n == cn or (cn == "FERRAMENTAS" and "FERRAMENTA" in n) or (cn == "UNIFORME" and "UNIFORME" in n) \
                or (cn == "EPI" and re.search(r"\bEPI\b", n)):
            return c["id"]
    return None


def resolver(con, texto, idx=None, mapa=None):
    """Destino de uma requisição pelo texto livre: vínculo salvo > ID do projeto > nome do centro interno."""
    mapa = mapa if mapa is not None else {r["chave"]: dict(r) for r in con.execute("SELECT * FROM estoque_destinos")}
    m = mapa.get(_norm(texto))
    if m:
        return m["vinc_tab"], m["vinc_ref"], m["centro_id"]
    k = _chave_id(texto)
    idx = idx if idx is not None else _indice_projetos(con)
    lista = idx.get(k) or []
    if len(lista) > 1:                       # ID repetido: fica o projeto cujo nome bate com o texto
        pal = _palavras(texto)
        com_nome = [x for x in lista if x[2] & pal]
        lista = com_nome if len(com_nome) == 1 else []
    if len(lista) == 1:
        return lista[0][0], lista[0][1], None
    return None, None, _centro_por_texto(con, texto)


def destinos(con):
    """Textos de destino das requisições, agrupados, com o vínculo atual (para vincular de uma vez)."""
    out = {}
    for s in con.execute("SELECT destino_texto, vinc_tab, vinc_ref, centro_id, valor - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d "
                         "WHERE d.saida_id=estoque_saidas.id), 0) * COALESCE(custo_unit, 0) AS valor FROM estoque_saidas WHERE codigo_dre IS NULL"):
        ch = _norm(s["destino_texto"]) or "(SEM DESTINO)"
        x = out.setdefault(ch, {"chave": ch, "texto": s["destino_texto"] or "(sem destino)", "qtd": 0, "valor": 0.0,
                                "vinc_tab": s["vinc_tab"], "vinc_ref": s["vinc_ref"], "centro_id": s["centro_id"]})
        x["qtd"] += 1
        x["valor"] = round(x["valor"] + num(s["valor"]), 2)
    lista = list(out.values())
    projetos = _projetos(con)
    for x in lista:
        x["vinculado"] = bool(x["vinc_tab"] or x["centro_id"])
        x["sugestao"] = None if x["vinculado"] else sugerir(con, x["texto"], projetos)
        x["destino"] = (f'{x["vinc_tab"]}:{x["vinc_ref"]}' if x["vinc_tab"] else f'centro:{x["centro_id"]}' if x["centro_id"] else "")
        x["rotulo"] = _rotulo_destino(con, x["vinc_tab"], x["vinc_ref"], x["centro_id"])
    return sorted(lista, key=lambda x: (x["vinculado"], -x["valor"]))


def vincular_destino(con, chave, alvo):
    """Liga um texto de destino a um projeto/centro (ou desliga). Vale para todas as requisições com esse texto
    e para as próximas importações da planilha."""
    vt, vr, cid = _destino(con, alvo)
    chave = _norm(chave)
    textos = [r["destino_texto"] for r in con.execute("SELECT DISTINCT destino_texto FROM estoque_saidas") if _norm(r["destino_texto"]) == chave]
    with db.WRITE_LOCK:
        con.execute("INSERT INTO estoque_destinos (chave, texto, vinc_tab, vinc_ref, centro_id) VALUES (?,?,?,?,?) "
                    "ON CONFLICT(chave) DO UPDATE SET vinc_tab=excluded.vinc_tab, vinc_ref=excluded.vinc_ref, centro_id=excluded.centro_id",
                    (chave, textos[0] if textos else chave, vt, vr, cid))
        for t in textos:
            con.execute("UPDATE estoque_saidas SET vinc_tab=?, vinc_ref=?, centro_id=? WHERE destino_texto IS ?", (vt, vr, cid, t))
        con.commit()
    sincronizar_projetos(con)


def sincronizar_projetos(con):
    """Campo Estoque (material) dos projetos = soma das requisições vinculadas a eles. Projeto que já recebeu
    requisição fica automático (estoque_auto=1) e volta a 0 se todas forem desvinculadas. Projeto com valor
    digitado à mão (estoque_manual=1) não é alterado até o usuário voltar para o automático."""
    soma = {(r["vinc_tab"], r["vinc_ref"]): round(num(r["v"]), 2) for r in con.execute(
        "SELECT vinc_tab, vinc_ref, SUM(valor - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id), 0) * COALESCE(custo_unit, 0)) v "
        "FROM estoque_saidas s WHERE vinc_tab IS NOT NULL GROUP BY vinc_tab, vinc_ref")}
    with db.WRITE_LOCK:
        for t in PROJ_TABS:
            for r in con.execute(f"SELECT id, material, estoque_auto, estoque_manual FROM {t}").fetchall():
                if r["estoque_manual"] == 1:
                    continue
                v = soma.get((t, r["id"]))
                if v is not None:
                    if r["estoque_auto"] != 1 or abs(num(r["material"]) - v) > 0.004:
                        con.execute(f"UPDATE {t} SET material=?, estoque_auto=1 WHERE id=?", (v, r["id"]))
                elif r["estoque_auto"] == 1 and num(r["material"]) != 0:
                    con.execute(f"UPDATE {t} SET material=0 WHERE id=?", (r["id"],))
        con.commit()


def _centro_perdas(con, criar=False):
    r = con.execute("SELECT id FROM estoque_centros WHERE nome=?", (PERDAS,)).fetchone()
    if r:
        return r["id"]
    if not criar:
        return None
    with db.WRITE_LOCK:
        cid = con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", (PERDAS, 50, "ILUMINAR")).lastrowid
        con.commit()
    return cid


def _centros_fora_consumo(con):
    """Centros cujas saídas não são consumo (não entram no giro nem na reposição): ajuste de contagem e perdas."""
    return {c for c in (_centro_ajuste(con), _centro_perdas(con)) if c}


def _centro_ajuste(con, criar=False):
    r = con.execute("SELECT id FROM estoque_centros WHERE nome=?", (AJUSTE,)).fetchone()
    if r:
        return r["id"]
    if not criar:
        return None
    with db.WRITE_LOCK:
        cid = con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", (AJUSTE, None, "ILUMINAR")).lastrowid
        con.commit()
    return cid
