"""Folha da contabilidade (18/11/2026): leitura do "Extrato Mensal" que a contabilidade manda todo mês (PDF com texto,
lido no navegador pelo pdf.js e enviado em linhas, como a nota de compra) — Folha Mensal e Adiantamento.

Cada pessoa vem com as rubricas (código, descrição, referência, valor, P = provento / D = desconto), proventos,
descontos, líquido e as bases (INSS, FGTS, valor do FGTS, IRRF). Gravado em folha_contabil por empresa + competência +
cálculo + CPF; importar de novo o mesmo arquivo substitui. A folha do sistema passa a usar esses valores reais (líquido,
FGTS, INSS e IRRF retidos, consignado, contribuição, VA, desconto do VT) e o recibo sai igual ao da contabilidade.
Contribuintes (pró-labore) são ignorados (decisão do usuário, 18/11/2026)."""
from __future__ import annotations

import datetime as dt
import json
import re
import unicodedata

from . import db
from .util import num

NUM = r"\d{1,3}(?:\.\d{3})*,\d{2}"
RUBRICA = re.compile(rf"(\d{{1,5}})\s+(.+?)\s+({NUM}|\d+:\d{{2}})\s+({NUM})\s*([PD])(?=\s|$)")
CALCULOS = {"FOLHA MENSAL": "mensal", "ADIANTAMENTO": "adiantamento", "FERIAS": "ferias", "13": "13", "RESCIS": "rescisao"}


def _v(s):
    return num(str(s or "0").replace(".", "").replace(",", ".")) if s not in (None, "") else 0.0


def _sem_acento(s):
    return unicodedata.normalize("NFD", str(s or "")).encode("ascii", "ignore").decode().upper()


def _texto(linha):
    return " ".join(str(t[1]) for t in linha).strip()


def _campo(txt, rotulo, padrao=r"[^|]+?"):
    m = re.search(rf"{re.escape(rotulo)}\s*({padrao})(?=\s+[A-ZÀ-Ú][\wÀ-ú.() ]*:|$)", txt)
    return m.group(1).strip() if m else None


def ler_extrato(paginas) -> dict:
    """paginas = [[linha, …], …], linha = [[x, texto, largura, y], …] (formato do lerNota.js). Devolve o extrato."""
    linhas = [_texto(l) for pg in paginas or [] for l in pg]
    out = {"empresa": None, "cnpj": None, "competencia": None, "calculo": None, "pessoas": [], "resumo": {}}
    atual, no_resumo = None, False
    for t in linhas:
        if not t:
            continue
        if t.startswith("Empresa:") and not out["empresa"]:
            out["empresa"] = re.sub(r"\s*Página:.*$", "", t[8:]).strip()
            continue
        if t.startswith("CNPJ:") and not out["cnpj"]:
            out["cnpj"] = re.sub(r"\D", "", t.split("Emissão")[0])
            continue
        if t.startswith("Cálculo:") and not out["calculo"]:
            c = _sem_acento(re.sub(r"\s*Horas:.*$", "", t[8:]).strip())
            out["calculo"] = next((v for k, v in CALCULOS.items() if k in c), c.lower())
            continue
        if t.startswith("Competência:") and not out["competencia"]:
            m = re.search(r"(\d{2})/(\d{4})", t)
            out["competencia"] = f"{m.group(2)}-{m.group(1)}" if m else None
            continue
        m = re.match(r"^(Empr|Contr)\.?:\s*(\d+)\s+(.+?)\s+Situação:", t)
        if m:
            atual = {"codigo": m.group(2), "nome": m.group(3).strip(), "contribuinte": m.group(1) == "Contr",
                     "cpf": re.sub(r"\D", "", _campo(t, "CPF:") or ""), "admissao": None, "rubricas": []}
            a = re.search(r"Adm:\s*(\d{2})/(\d{2})/(\d{4})", t)
            if a:
                atual["admissao"] = f"{a.group(3)}-{a.group(2)}-{a.group(1)}"
            out["pessoas"].append(atual)
            no_resumo = False
            continue
        if t.startswith("Resumo por Rubrica") or t.startswith("Total Geral"):
            atual, no_resumo = None, t.startswith("Resumo")
            continue
        if atual is None:
            if True:                              # quadro INSS / FGTS / IRRF da empresa (página do resumo)
                for rot, k in (("Segurados:", "inss_segurados"), ("Empresa:", "inss_empresa"), ("RAT:", "rat"), ("Terceiros:", "terceiros"),
                               ("Total INSS:", "inss_total"), ("Valor do FGTS:", "fgts"), ("Valor Total do IRRF:", "irrf")):
                    m = re.search(rf"(?:^|\s){re.escape(rot)}\s*({NUM})", t)
                    if m and k not in out["resumo"]:
                        out["resumo"][k] = _v(m.group(1))
            continue
        if t.startswith("Vínculo:"):
            atual["vinculo"] = (_campo(t, "Vínculo:") or "").strip()
            hm = re.search(r"Horas Mês:\s*(" + NUM + ")", t)
            atual["horas_mes"] = _v(hm.group(1)) if hm else None
            continue
        if t.startswith("Cargo:"):
            m = re.match(r"Cargo:\s*\d+\s+(.+?)\s+C\.B\.O:\s*(\d+)", t)
            if m:
                atual["cargo"], atual["cbo"] = m.group(1).strip(), m.group(2)
            s = re.search(r"Salário:\s*(" + NUM + ")", t)
            atual["salario"] = _v(s.group(1)) if s else None
            continue
        if t.startswith("ND:"):
            for rot, k in (("Proventos:", "proventos"), ("Descontos:", "descontos"), ("Líquido:", "liquido")):
                m = re.search(rf"{re.escape(rot)}\s*({NUM})", t)
                atual[k] = _v(m.group(1)) if m else 0.0
            if "liquido" in atual and not re.search(rf"Líquido:\s*{NUM}", t):      # o valor do líquido vem no fim da linha
                ult = re.findall(NUM, t)
                atual["liquido"] = _v(ult[-1]) if ult else 0.0
            continue
        if t.startswith("NF:"):
            for rot, k in (("Base INSS:", "base_inss"), ("Excedente INSS:", "excedente_inss"), ("Base FGTS:", "base_fgts"),
                           ("Valor FGTS:", "valor_fgts"), ("Base IRRF:", "base_irrf")):
                m = re.search(rf"{re.escape(rot)}\s*({NUM})", t)
                atual[k] = _v(m.group(1)) if m else 0.0
            continue
        for m in RUBRICA.finditer(t):
            atual["rubricas"].append({"codigo": m.group(1), "descricao": m.group(2).strip(), "referencia": m.group(3),
                                      "valor": _v(m.group(4)), "tipo": m.group(5)})
    if not out["competencia"] or not out["pessoas"]:
        raise ValueError("Não reconheci este arquivo como o Extrato Mensal da contabilidade (falta a competência ou os funcionários).")
    for p in out["pessoas"]:                     # conferência: a soma das rubricas tem de bater com os totais do extrato
        pv = round(sum(r["valor"] for r in p["rubricas"] if r["tipo"] == "P"), 2)
        ds = round(sum(r["valor"] for r in p["rubricas"] if r["tipo"] == "D"), 2)
        p["confere"] = abs(pv - p.get("proventos", pv)) < 0.02 and abs(ds - p.get("descontos", ds)) < 0.02 \
            and abs(round(pv - ds, 2) - p.get("liquido", pv - ds)) < 0.02
    return out


# ------------------------------------------------------------------ classificação das rubricas
def classificar(r) -> str:
    """Para que serve a rubrica no financeiro (independe do código, que muda de contabilidade para contabilidade)."""
    d = _sem_acento(r["descricao"])
    if r["tipo"] == "P":
        if "ALIMENTA" in d or "REFEICAO" in d:
            return "va"
        if "ESTORNO" in d and "EMPREST" in d:
            return "consignado_estorno"
        if "FERIAS" in d or "ABONO" in d:
            return "ferias"
        if "ADIANTAMENTO" in d:
            return "adiantamento"
        return "salario"
    if "I.N.S.S" in d or d.startswith("INSS") or " INSS" in d:
        return "inss"
    if "IRRF" in d or "IMPOSTO DE RENDA" in d:
        return "irrf"
    if "TRANSPORTE" in d:
        return "vt"
    if "CONTRIBUI" in d or "SINDIC" in d:
        return "sindicato"
    if "EMP" in d and ("CRED" in d or "EMPREST" in d or "CONSIG" in d):
        return "consignado"
    if "SEGURO" in d:
        return "seguro"
    if "ADIANT" in d:
        return "adiant_desconto"
    return "outro_desconto"


def resumo_pessoa(reg: dict) -> dict:
    """Totais por classe de um registro (mensal ou adiantamento)."""
    s = {}
    for r in reg.get("rubricas") or []:
        k = classificar(r)
        s[k] = round(s.get(k, 0.0) + r["valor"], 2)
    return s


# ------------------------------------------------------------------ importar
def _empresa_por_cnpj(con, cnpj):
    from .fiscal_cadastros import empresa_cfg
    from .fiscal_regras import EMPRESAS, so_digitos
    return next((e for e in EMPRESAS if cnpj and so_digitos(empresa_cfg(con, e).get("cnpj")) == cnpj), None)


def _casar(funcs, p):
    """Funcionário do sistema para a pessoa do extrato: pelo CPF; sem CPF, pelo nome (todas as palavras do nome curto
    do sistema dentro do nome completo, e só um candidato)."""
    if p.get("cpf"):
        f = next((f for f in funcs if re.sub(r"\D", "", f.get("cpf") or "") == p["cpf"]), None)
        if f:
            return f
    alvo = set(_sem_acento(p["nome"]).split())
    cands = [f for f in funcs if f.get("nome") and set(_sem_acento(f["nome"]).split()) <= alvo and (f.get("tipo") or "CLT") == "CLT"]
    if len(cands) != 1:
        cands = [f for f in funcs if f.get("nome") and set(_sem_acento(f["nome"]).split()) <= alvo]
    return cands[0] if len(cands) == 1 else None


def importar(con, paginas, arquivo=None, vinculos=None) -> dict:
    """Grava o extrato. vinculos = {cpf: func_id} para quem não foi reconhecido automaticamente.
    Também completa CPF e admissão no cadastro (quando vazios) e atualiza o salário do cadastro pelo da competência
    mais recente importada (combinado com o usuário: "igual ao do holerite")."""
    ext = ler_extrato(paginas)
    emp = _empresa_por_cnpj(con, ext["cnpj"])
    if not emp:
        raise ValueError(f"O CNPJ do extrato ({ext['cnpj'] or 'não encontrado'}) não é de nenhuma das empresas cadastradas na Configuração fiscal.")
    funcs = [dict(r) for r in con.execute("SELECT * FROM funcionarios")]
    vinc = {re.sub(r"\D", "", str(k)): int(v) for k, v in (vinculos or {}).items() if v}
    ultima = con.execute("SELECT MAX(competencia) FROM folha_contabil WHERE empresa=? AND calculo='mensal'", (emp,)).fetchone()[0]
    res = {"empresa": emp, "competencia": ext["competencia"], "calculo": ext["calculo"], "gravados": [], "sem_cadastro": [],
           "ignorados": [], "salarios": [], "nao_confere": []}
    agora = dt.datetime.now().isoformat(timespec="seconds")
    with db.WRITE_LOCK:
        for p in ext["pessoas"]:
            if p["contribuinte"]:
                res["ignorados"].append(p["nome"])           # pró-labore: fica fora (decisão do usuário)
                continue
            f = next((x for x in funcs if x["id"] == vinc.get(p["cpf"])), None) if p["cpf"] in vinc else _casar(funcs, p)
            if not p.get("confere", True):
                res["nao_confere"].append(p["nome"])
            dados = json.dumps({k: p.get(k) for k in ("codigo", "nome", "cargo", "cbo", "vinculo", "horas_mes", "admissao", "salario", "rubricas",
                                                       "proventos", "descontos", "liquido", "base_inss", "excedente_inss", "base_fgts",
                                                       "valor_fgts", "base_irrf")}, ensure_ascii=False)
            con.execute("INSERT INTO folha_contabil (empresa, competencia, calculo, cpf, func_id, nome, dados, liquido, arquivo, importado_em) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(empresa, competencia, calculo, cpf) DO UPDATE SET func_id=excluded.func_id, "
                        "nome=excluded.nome, dados=excluded.dados, liquido=excluded.liquido, arquivo=excluded.arquivo, importado_em=excluded.importado_em",
                        (emp, ext["competencia"], ext["calculo"], p["cpf"] or p["nome"], f["id"] if f else None, p["nome"], dados,
                         p.get("liquido"), (arquivo or "")[:200] or None, agora))
            if not f:
                res["sem_cadastro"].append({"nome": p["nome"], "cpf": p["cpf"]})
                continue
            res["gravados"].append({"func_id": f["id"], "nome": f["nome"], "liquido": p.get("liquido")})
            sets = {}
            if p["cpf"] and not f.get("cpf"):
                sets["cpf"] = f"{p['cpf'][:3]}.{p['cpf'][3:6]}.{p['cpf'][6:9]}-{p['cpf'][9:]}"
            if p.get("admissao") and not f.get("admissao"):
                sets["admissao"] = p["admissao"]
            if p.get("cargo") and not f.get("funcao"):
                sets["funcao"] = p["cargo"].title()
            if ext["calculo"] == "mensal" and p.get("salario") and ext["competencia"] >= (ultima or "") \
                    and abs(num(f.get("salario")) - p["salario"]) > 0.005:
                res["salarios"].append({"nome": f["nome"], "de": num(f.get("salario")), "para": p["salario"]})
                sets["salario"] = p["salario"]
            if sets:
                con.execute(f"UPDATE funcionarios SET {','.join(k + '=?' for k in sets)} WHERE id=?", [*sets.values(), f["id"]])
        con.execute("INSERT INTO folha_contabil_resumo (empresa, competencia, calculo, dados, arquivo, importado_em) VALUES (?,?,?,?,?,?) "
                    "ON CONFLICT(empresa, competencia, calculo) DO UPDATE SET dados=excluded.dados, arquivo=excluded.arquivo, importado_em=excluded.importado_em",
                    (emp, ext["competencia"], ext["calculo"], json.dumps({**ext["resumo"], "razao_social": re.sub(r"^\d+\s*-\s*", "", ext["empresa"] or "")},
                                                                        ensure_ascii=False), (arquivo or "")[:200] or None, agora))
        con.commit()
    return res


def registros(con, ano, mes) -> dict:
    """{func_id: {"mensal": reg, "adiantamento": reg}} da competência ano-mes."""
    out = {}
    for r in con.execute("SELECT * FROM folha_contabil WHERE competencia=? AND func_id IS NOT NULL", (f"{int(ano)}-{int(mes):02d}",)):
        reg = json.loads(r["dados"])
        reg["empresa"] = r["empresa"]
        out.setdefault(r["func_id"], {})[r["calculo"]] = reg
    return out


def importados(con) -> list:
    out = []
    for r in con.execute("SELECT empresa, competencia, calculo, COUNT(*) n, SUM(CASE WHEN func_id IS NULL THEN 1 ELSE 0 END) sem, "
                         "SUM(liquido) liq, MAX(importado_em) quando, MAX(arquivo) arquivo FROM folha_contabil "
                         "GROUP BY empresa, competencia, calculo ORDER BY competencia DESC, empresa, calculo"):
        out.append(dict(r))
    return out


# ------------------------------------------------------------------ recibo de pagamento (holerite)
def _fmt_ref(v):
    return f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _empresa_recibo(con, emp):
    from .fiscal_cadastros import empresa_cfg
    cfg = empresa_cfg(con, emp)
    r = con.execute("SELECT dados FROM folha_contabil_resumo WHERE empresa=? ORDER BY competencia DESC LIMIT 1", (emp,)).fetchone()
    nome = (json.loads(r["dados"]).get("razao_social") if r else None) or cfg.get("razao_social") or cfg.get("nome") or emp
    cnpj = re.sub(r"\D", "", cfg.get("cnpj") or "")
    return {"nome": nome, "cnpj": f"{cnpj[:2]}.{cnpj[2:5]}.{cnpj[5:8]}/{cnpj[8:12]}-{cnpj[12:]}" if len(cnpj) == 14 else cnpj}


def holerite(con, fid, ano, mes, calculo="mensal") -> dict:
    """Recibo de pagamento do mês. Com o Extrato da contabilidade importado: as rubricas, totais e bases EXATAMENTE
    como ela calculou (recibo fiel). Sem ele: prévia calculada pelo sistema, no mesmo formato, marcada como prévia."""
    from .pessoas_folha import folha
    from .util import norm_empresa
    f = con.execute("SELECT * FROM funcionarios WHERE id=?", (int(fid),)).fetchone()
    if not f:
        raise ValueError("Funcionário não encontrado.")
    f = dict(f)
    emp = norm_empresa(f.get("empresa"), "ILUMINAR")
    reg = registros(con, ano, mes).get(f["id"], {}).get(calculo)
    base = {"empresa": _empresa_recibo(con, emp), "competencia": f"{int(ano)}-{int(mes):02d}",
            "calculo": calculo, "calculo_rotulo": {"mensal": "Folha Mensal", "adiantamento": "Adiantamento"}.get(calculo, calculo.title())}
    if reg:
        return {**base, "fonte": "contabilidade",
                "funcionario": {"codigo": reg.get("codigo"), "nome": reg.get("nome"), "cbo": reg.get("cbo"), "cargo": reg.get("cargo"),
                                "admissao": reg.get("admissao"), "vinculo": reg.get("vinculo")},
                # o extrato traz 2 colunas por linha (proventos | descontos): no recibo, proventos primeiro, como o original
                "rubricas": sorted(reg["rubricas"], key=lambda r: r["tipo"] != "P"), "proventos": reg.get("proventos"), "descontos": reg.get("descontos"), "liquido": reg.get("liquido"),
                "bases": {"salario_base": reg.get("salario"), "sal_contr_inss": reg.get("base_inss"), "base_fgts": reg.get("base_fgts"),
                          "fgts_mes": reg.get("valor_fgts"), "base_irrf": reg.get("base_irrf")}}
    linha = next((l for l in folha(con, ano, mes)["linhas"] if l["funcionario"]["id"] == f["id"]), None)
    if not linha:
        raise ValueError("Esta pessoa não está na folha deste mês.")
    v, c = linha["verbas"], linha["contagem"]
    rub = []

    def add(cod, desc, ref, valor, tipo):
        if round(valor or 0, 2) > 0:
            rub.append({"codigo": cod, "descricao": desc, "referencia": ref, "valor": round(valor, 2), "tipo": tipo})
    if linha["tipo"] != "CLT":
        add("", "VALOR DO MÊS" if linha["tipo"] == "COOPERADO" else "BOLSA ESTÁGIO", f"{c['presentes']} d", v.get("remuneracao", 0), "P")
        add("", "BENEFÍCIO (FLASH / VT)", "", v.get("flash", v.get("vt", 0)), "P")
    elif calculo == "adiantamento":
        add("980", "ADIANTAMENTO SALARIAL", _fmt_ref(num(f.get("adiantamento_pct") if f.get("adiantamento_pct") is not None else 40)),
            v.get("adiantamento", 0), "P")
    else:
        hx = c.get("horas_extras") or 0
        add("8781", "DIAS NORMAIS", _fmt_ref(min(c["dias_vinculo"], 30)), v.get("salario_base", 0), "P")
        add("205", "VALE ALIMENTAÇÃO", _fmt_ref(v.get("vale_alimentacao", 0)), v.get("vale_alimentacao", 0), "P")
        add("202", "HORAS EXTRAS 60%", f"{int(hx)}:{round((hx - int(hx)) * 60):02d}", v.get("horas_extras", 0), "P")
        add("8125", "REFLEXO HORAS EXTRAS DSR", "0:00", v.get("reflexo_dsr", 0), "P")
        add("", "FALTAS", _fmt_ref(c.get("faltas", 0)), -v.get("desconto_faltas", 0), "D")
        ha = c.get("horas_atraso") or 0
        add("", "ATRASOS / SAÍDAS ANTECIPADAS", f"{int(ha)}:{round((ha - int(ha)) * 60):02d}", -v.get("desconto_atraso", 0), "D")
        bruto = v.get("salario_bruto", 0)
        add("998", "I.N.S.S.", _fmt_ref(v.get("inss_empregado", 0) / bruto * 100 if bruto else 0), v.get("inss_empregado", 0), "D")
        add("206", "CONTRIBUIÇÃO CONFEDERATIVA/ASSISTENCIAL", "1,00", v.get("contribuicao", 0), "D")
        add("981", "DESC.ADIANT.SALARIAL", _fmt_ref(v.get("adiantamento", 0)), v.get("adiantamento", 0), "D")
        add("48", "VALE TRANSPORTE", _fmt_ref(v.get("vt_desconto", 0)), v.get("vt_desconto", 0), "D")
    pv = round(sum(r["valor"] for r in rub if r["tipo"] == "P"), 2)
    ds = round(sum(r["valor"] for r in rub if r["tipo"] == "D"), 2)
    bruto = v.get("salario_bruto", v.get("remuneracao", 0))
    return {**base, "fonte": "previa",
            "funcionario": {"codigo": str(f["id"]), "nome": f["nome"].upper(), "cbo": "", "cargo": (f.get("funcao") or "").upper(),
                            "admissao": f.get("admissao"), "vinculo": linha["tipo"]},
            "rubricas": rub, "proventos": pv, "descontos": ds, "liquido": round(pv - ds, 2),
            "bases": {"salario_base": num(f.get("salario")), "sal_contr_inss": bruto if linha["tipo"] == "CLT" else 0,
                      "base_fgts": bruto if linha["tipo"] == "CLT" else 0, "fgts_mes": v.get("fgts", 0),
                      "base_irrf": round(bruto - v.get("inss_empregado", 0), 2) if linha["tipo"] == "CLT" else 0}}


def excluir(con, empresa, competencia, calculo):
    with db.WRITE_LOCK:
        con.execute("DELETE FROM folha_contabil WHERE empresa=? AND competencia=? AND calculo=?", (empresa, competencia, calculo))
        con.execute("DELETE FROM folha_contabil_resumo WHERE empresa=? AND competencia=? AND calculo=?", (empresa, competencia, calculo))
        con.commit()
