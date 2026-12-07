"""Tabelas oficiais da Reforma Tributária e conferência com a calculadora oficial da Receita (23/11/2026).

1. Tabelas (CST do IBS/CBS, cClassTrib, NBS e NCM vigentes) ficam em tabelas_rtc.json, ao lado deste arquivo. Saem do
   banco da calculadora oficial (github.com/ReceitaFederal/calculadora-rtc-regime-regular, pasta flyway — IT 2025.002)
   por gerar(); para atualizar: baixe a versão nova da calculadora, rode o flyway e chame gerar() (ver a skill
   emissao-nf-lumeris, references/calculadora-receita.md). O cadastro de produtos só aceita CST/cClassTrib que existam
   na tabela; a conferência da nota avisa NCM/NBS fora da tabela e CST × cClassTrib que não combinam.
2. Conferente: se a calculadora estiver rodando neste computador (configuracao.json "calculadora_rtc"), cada NF-e/NFS-e
   do regime regular é recalculada por ela e as diferenças viram AVISO na conferência — nunca impedem a emissão
   (decisão do usuário). Calculadora desligada = segue sem conferir, com um aviso discreto.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import sqlite3
import subprocess
import threading
import urllib.error
import urllib.request
from pathlib import Path

from . import config
from .util import num

ARQ = Path(__file__).with_name("tabelas_rtc.json")
URL_PADRAO = "http://127.0.0.1:8080/api/calculadora"
PREFIXO = "Calculadora oficial da Receita"
_CACHE = {"mtime": None, "dados": None}
_RESP = {}                       # payload → resposta da calculadora (a conferência roda a cada edição da nota)
_LOCK = threading.Lock()


def _dig(v) -> str:
    return "".join(c for c in str(v or "") if c.isdigit())


# ------------------------------------------------------------------ geração a partir do banco da calculadora
def gerar(origem_db, destino=ARQ, hoje=None) -> dict:
    """Lê o SQLite da calculadora oficial (só leitura) e grava tabelas_rtc.json. Devolve as contagens."""
    hoje = (hoje or dt.date.today()).isoformat()
    c = sqlite3.connect(f"file:{Path(origem_db).as_posix()}?mode=ro", uri=True)
    c.row_factory = sqlite3.Row
    versao = dict(c.execute("SELECT VRBD_VERSAO_BASE_DADO v, VRBD_DATA d, VRBD_DESCRICAO x FROM VERSAO_BASE_DADO "
                            "ORDER BY VRBD_ID DESC LIMIT 1").fetchone())
    # CST que valem para IBS/CBS (a mesma tabela traz os do Imposto Seletivo, que não usamos)
    trib = {r["TRST_SITR_ID"]: set() for r in c.execute("SELECT TRST_SITR_ID FROM TRIBUTO_SITUACAO_TRIBUTARIA")}
    for r in c.execute("SELECT TRST_SITR_ID s, TBTO_SIGLA t FROM TRIBUTO_SITUACAO_TRIBUTARIA JOIN TRIBUTO ON TRST_TBTO_ID=TBTO_ID"):
        trib[r["s"]].add(r["t"])
    sitr_ibs = {sid for sid, ts in trib.items() if ts & {"CBS", "IBS", "IBSUF", "IBSMun", "IBS UF", "IBS Mun"} or
                any(t.upper().startswith(("CBS", "IBS")) for t in ts)}
    cst = {}
    for r in c.execute("SELECT * FROM SITUACAO_TRIBUTARIA"):
        if r["SITR_ID"] in sitr_ibs:
            cst[r["SITR_CD"]] = {"desc": r["SITR_DESCRICAO"], "ini": r["SITR_INICIO_VIGENCIA"], "fim": r["SITR_FIM_VIGENCIA"]}
    dfe = {r["TDCL_CLTR_ID"]: [] for r in c.execute("SELECT TDCL_CLTR_ID FROM TIPO_DFE_CLASSIFICACAO")}
    for r in c.execute("SELECT TDCL_CLTR_ID i, TPDF_SIGLA s FROM TIPO_DFE_CLASSIFICACAO JOIN TIPO_DFE ON TDCL_TPDF_ID=TPDF_ID "
                       "WHERE TDCL_FIM_VIGENCIA IS NULL OR TDCL_FIM_VIGENCIA >= ?", (hoje,)):
        dfe[r["i"]].append(r["s"])
    ncm_apl = {}
    for r in c.execute("SELECT NCMA_CLTR_ID i, NCMA_NCM_CD n FROM NCM_APLICAVEL WHERE NCMA_FIM_VIGENCIA IS NULL OR NCMA_FIM_VIGENCIA >= ?", (hoje,)):
        ncm_apl.setdefault(r["i"], []).append(r["n"])
    nbs_apl = {}
    for r in c.execute("SELECT NBSA_CLTR_ID i, NBSA_NBS_CD n FROM NBS_APLICAVEL WHERE NBSA_FIM_VIGENCIA IS NULL OR NBSA_FIM_VIGENCIA >= ?", (hoje,)):
        nbs_apl.setdefault(r["i"], []).append(r["n"])
    red = {}
    for r in c.execute("SELECT PERE_CLTR_ID i, TBTO_SIGLA t, PERE_VALOR v FROM PERCENTUAL_REDUCAO JOIN TRIBUTO ON PERE_TBTO_ID=TBTO_ID "
                       "WHERE PERE_FIM_VIGENCIA IS NULL OR PERE_FIM_VIGENCIA >= ?", (hoje,)):
        red.setdefault(r["i"], {})[r["t"]] = r["v"]
    sitr_cd = {r["SITR_ID"]: r["SITR_CD"] for r in c.execute("SELECT SITR_ID, SITR_CD FROM SITUACAO_TRIBUTARIA")}
    cclass = {}
    for r in c.execute("SELECT * FROM CLASSIFICACAO_TRIBUTARIA ORDER BY CLTR_CD"):
        if r["CLTR_SITR_ID"] not in sitr_ibs:
            continue
        cclass.setdefault(r["CLTR_CD"], []).append({
            "desc": r["CLTR_DESCRICAO"], "cst": sitr_cd[r["CLTR_SITR_ID"]], "tipo_aliq": r["CLTR_TIPO_ALIQUOTA"],
            "nomenclatura": r["CLTR_NOMENCLATURA"], "ini": r["CLTR_INICIO_VIGENCIA"], "fim": r["CLTR_FIM_VIGENCIA"],
            "dfe": sorted(dfe.get(r["CLTR_ID"], [])), "ncm": sorted(ncm_apl.get(r["CLTR_ID"], [])),
            "nbs": sorted(nbs_apl.get(r["CLTR_ID"], [])), "reducao": red.get(r["CLTR_ID"], {})})
    nbs = {r["NBS_CD"]: r["NBS_DESCRICAO"] for r in c.execute(
        "SELECT NBS_CD, NBS_DESCRICAO FROM NBS WHERE NBS_FIM_VIGENCIA IS NULL OR NBS_FIM_VIGENCIA >= ?", (hoje,))}
    ncm = {r["NCM_CD"]: r["NCM_DESCRICAO"] for r in c.execute(
        "SELECT NCM_CD, NCM_DESCRICAO FROM NCM WHERE length(NCM_CD)=8 AND (NCM_FIM_VIGENCIA IS NULL OR NCM_FIM_VIGENCIA >= ?)", (hoje,))}
    c.close()
    dados = {"fonte": "github.com/ReceitaFederal/calculadora-rtc-regime-regular (banco gerado pelo flyway)",
             "versao": versao["v"], "data_base": str(versao["d"])[:10], "descricao": versao["x"], "gerado_em": hoje,
             "cst": cst, "cclasstrib": cclass, "nbs": nbs, "ncm": ncm}
    Path(destino).write_text(json.dumps(dados, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    _CACHE["mtime"] = None
    return {k: len(dados[k]) for k in ("cst", "cclasstrib", "nbs", "ncm")} | {"versao": versao["v"]}


# ------------------------------------------------------------------ leitura e conferência dos códigos
def carregar() -> dict | None:
    try:
        m = ARQ.stat().st_mtime
    except OSError:
        return None
    if _CACHE["mtime"] != m:
        _CACHE["dados"], _CACHE["mtime"] = json.loads(ARQ.read_text(encoding="utf-8")), m
    return _CACHE["dados"]


def info() -> dict:
    t = carregar()
    if not t:
        return {"carregada": False}
    return {"carregada": True, "versao": t["versao"], "data_base": t["data_base"], "descricao": t["descricao"],
            **{f"qtd_{k}": len(t[k]) for k in ("cst", "cclasstrib", "nbs", "ncm")}}


def _vale(reg, data) -> bool:
    d = data.isoformat()
    return (reg.get("ini") or "0000") <= d and (not reg.get("fim") or reg["fim"] >= d)


def checar_campo(campo, codigo) -> None:
    """Cadastro de produto/regra: CST e cClassTrib só se existirem na tabela oficial (ValueError com a explicação)."""
    t = carregar()
    if not t or not codigo:
        return
    v = f"tabela oficial {t['versao']} de {t['data_base']}"
    if campo == "ibs_cst" and codigo not in t["cst"]:
        raise ValueError(f"CST do IBS/CBS {codigo} não existe na {v}. Ex.: 000 integral, 200 alíquota reduzida, 410 imunidade/não incidência.")
    if campo == "cclasstrib" and codigo not in t["cclasstrib"]:
        raise ValueError(f"cClassTrib {codigo} não existe na {v} (IT 2025.002). Se for código novo, atualize as tabelas da Receita.")


def problemas(cst, cclass, data=None, ncm=None, nbs=None, documento="NF-e") -> list[str]:
    """Conferência dos códigos de um item contra a tabela oficial (vira aviso na conferência da nota)."""
    t = carregar()
    if not t:
        return []
    data = data or dt.date.today()
    cst, cclass, ncm, nbs = _dig(cst) or "000", _dig(cclass) or "000001", _dig(ncm), _dig(nbs)
    out = []
    if cst not in t["cst"]:
        out.append(f"CST do IBS/CBS {cst} não existe na tabela oficial.")
    regs = t["cclasstrib"].get(cclass) or []
    if not regs:
        out.append(f"cClassTrib {cclass} não existe na tabela oficial ({t['versao']}).")
    else:
        r = next((x for x in regs if _vale(x, data)), None)
        if not r:
            out.append(f"cClassTrib {cclass} não está vigente em {data:%d/%m/%Y}.")
        else:
            if r["cst"] != cst:
                out.append(f"cClassTrib {cclass} é do CST {r['cst']} ({t['cst'].get(r['cst'], {}).get('desc', '')}), não do CST {cst}.")
            if r["dfe"] and documento not in r["dfe"]:
                out.append(f"cClassTrib {cclass} não é aceito em {documento} (só em {', '.join(r['dfe'])}).")
            if ncm and r["ncm"] and not any(ncm.startswith(p) for p in r["ncm"]):
                out.append(f"cClassTrib {cclass} ({r['desc'][:60]}) só vale para NCMs da lista da lei; o NCM {ncm} não está nela.")
            if nbs and r["nbs"] and not any(nbs.startswith(p) for p in r["nbs"]):
                out.append(f"cClassTrib {cclass} só vale para NBS da lista da lei; a NBS {nbs} não está nela.")
    if ncm and len(ncm) == 8 and ncm not in t["ncm"]:
        out.append(f"NCM {ncm} não consta na tabela NCM vigente da Receita — a SEFAZ rejeita NCM inexistente (778).")
    if nbs and nbs not in t["nbs"]:
        out.append(f"NBS {nbs} não consta na tabela NBS vigente (MDIC).")
    return out


def buscar(tipo, q="", limite=40) -> list[dict]:
    """Lista para a tela (cClassTrib, CST, NBS ou NCM) filtrada por código ou descrição."""
    t = carregar()
    if not t or tipo not in ("cclasstrib", "cst", "nbs", "ncm"):
        return []
    q = (q or "").strip().lower()
    qd = _dig(q)
    out = []
    for cod, v in t[tipo].items():
        desc = v[0]["desc"] if tipo == "cclasstrib" else v["desc"] if tipo == "cst" else v
        if not q or (qd and cod.startswith(qd)) or q in (desc or "").lower():
            item = {"codigo": cod, "descricao": desc}
            if tipo == "cclasstrib":
                item.update(cst=v[0]["cst"], tipo_aliq=v[0]["tipo_aliq"], reducao=v[0]["reducao"])
            out.append(item)
            if len(out) >= limite:
                break
    return out


# ------------------------------------------------------------------ calculadora oficial (conferente)
def _cfg_calc() -> dict:
    c = config.settings().get("calculadora_rtc") or {}
    return c if isinstance(c, dict) else {}


def ativa() -> bool:
    """Testes e cópias isoladas (LUMERIS_DB) não conferem, salvo LUMERIS_CALCULADORA=1."""
    if os.environ.get("LUMERIS_CALCULADORA") == "1":
        return True
    if os.environ.get("LUMERIS_CALCULADORA") == "0" or os.environ.get("LUMERIS_DB"):
        return False
    return bool(_cfg_calc())


def url() -> str:
    return (os.environ.get("LUMERIS_CALCULADORA_URL") or _cfg_calc().get("url") or URL_PADRAO).rstrip("/")


def _post(caminho, corpo, timeout=4.0):
    dados = json.dumps(corpo, ensure_ascii=False).encode("utf-8")
    chave = hashlib.sha256(caminho.encode() + dados).hexdigest()
    with _LOCK:
        if chave in _RESP:
            return _RESP[chave]
    req = urllib.request.Request(url() + caminho, data=dados, method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:          # noqa: S310 — só localhost (configuracao.json)
        resp = json.loads(r.read().decode("utf-8"))
    with _LOCK:
        if len(_RESP) > 300:
            _RESP.clear()
        _RESP[chave] = resp
    return resp


def no_ar(timeout=1.5) -> bool:
    try:
        with urllib.request.urlopen(url() + "/dados-abertos/situacoes-tributarias/cbs-ibs", timeout=timeout):  # noqa: S310
            return True
    except urllib.error.HTTPError as e:       # respondeu (mesmo com 4xx): está no ar
        e.close()
        return True
    except Exception:
        return False


def iniciar() -> str:
    """Sobe a calculadora junto com o sistema, se configurada (configuracao.json "calculadora_rtc": {"pasta", "java"}).
    Fica só em 127.0.0.1 (ninguém da rede acessa). Se já estiver no ar, não faz nada."""
    c = _cfg_calc()
    if not c or os.environ.get("LUMERIS_DB") or no_ar():
        return "ja_no_ar" if c and no_ar() else "desligada"
    pasta, java = Path(c.get("pasta") or ""), Path(c.get("java") or "")
    jar = pasta / "target" / "api-regime-geral.jar"
    if not (jar.exists() and java.exists() and (pasta / "calculadora" / "db" / "calculadora-pro.db").exists()):
        return "nao_instalada"
    log = open(pasta.parent.parent / "calculadora.log", "ab")           # noqa: SIM115 — fica aberto com o processo
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
    subprocess.Popen([str(java), "-Dspring.profiles.active=offline", "-Dserver.address=127.0.0.1",
                      "-Dmanagement.server.address=127.0.0.1", "-jar", str(jar)],         # métricas (9101) também só local
                     cwd=str(pasta), stdout=log, stderr=log, creationflags=flags)
    return "iniciada"


def _fmt(v) -> str:
    return f"R$ {num(v):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _comparar(nome_item, calc_obj, esperado, avisos):
    """calc_obj = objeto da calculadora; esperado = {"vBC", "vCBS", "vIBSUF", "vIBSMun"} do sistema."""
    if calc_obj.get("estadoItem") not in ("CALCULADO", "CALCULO_SIMULADO"):
        for e in calc_obj.get("erros") or []:
            avisos.append(f"{PREFIXO} — {nome_item}: {e.get('title')}: {e.get('detail')} ({e.get('code')}).")
        if not calc_obj.get("erros"):
            avisos.append(f"{PREFIXO} — {nome_item}: não calculou ({calc_obj.get('estadoItem')}).")
        return
    g = ((calc_obj.get("tribCalc") or {}).get("IBSCBS") or {}).get("gIBSCBS") or {}
    oficial = {"vBC": g.get("vBC"), "vCBS": (g.get("gCBS") or {}).get("vCBS"),
               "vIBSUF": (g.get("gIBSUF") or {}).get("vIBSUF"), "vIBSMun": (g.get("gIBSMun") or {}).get("vIBSMun")}
    dif = [f"{k} sistema {_fmt(esperado[k])} × oficial {_fmt(oficial[k])}" for k in esperado
           if oficial.get(k) is not None and abs(num(esperado[k]) - num(oficial[k])) > 0.009]
    if dif:
        avisos.append(f"{PREFIXO} — {nome_item}: valores diferentes ({'; '.join(dif)}). Confira antes de emitir.")


def conferir(nota, cfg, v, data=None) -> list[str]:
    """Recalcula o IBS/CBS da nota na calculadora oficial e devolve avisos (vazio = bateu ou não se aplica)."""
    if not ativa():
        return []
    from .fiscal_regras import aliquotas_ibs_cbs, destino_nfe, itens_nfe
    data = data or dt.date.today()
    a = aliquotas_ibs_cbs(cfg, data)
    if a["simples_das"] or str(cfg.get("crt") or "") == "1" and a["teste"]:
        return []                     # Simples no DAS: a calculadora do regime regular não se aplica
    t = nota.get("tomador") or {}
    s = nota.get("servico") or {}
    fz = s.get("fiscal") or {}
    mun = _dig(t.get("cod_municipio")) or _dig(cfg.get("cod_municipio")) or "3552205"
    uf = (t.get("uf") or cfg.get("uf") or "SP").upper()
    aliq = None if a["teste"] else {"cbs": a["cbs"], "ibsEstadual": a["ibs_uf"], "ibsMunicipal": a["ibs_mun"]}
    itens, esperados, nomes = [], [], []
    if nota.get("tipo") == "NFE":
        from .fiscal_produtos import padrao_pis_cofins
        lista = nota.get("itens") or []
        if not lista:
            return []
        _, xs = itens_nfe(lista, num(s.get("frete") or nota.get("frete")), num(s.get("desconto_nfe") or nota.get("desconto")),
                          cfg, data, padrao_pis_cofins(cfg), destino_nfe(nota, cfg))
        for k, (i, x) in enumerate(zip(lista, xs), 1):
            it = {"numero": k, "ncm": _dig(i.get("ncm")), "cst": _dig(i.get("ibs_cst") or fz.get("ibs_cst")) or "000",
                  "cClassTrib": _dig(i.get("cclasstrib") or fz.get("cclasstrib")) or "000001", "baseCalculo": x["base_ibs_cbs"],
                  "quantidade": num(i.get("qtd")) or 1, "unidade": (i.get("un") or "UN")[:6]}
            itens.append({**it, **({"aliquotasNominais": aliq} if aliq else {})})
            esperados.append({"vBC": x["base_ibs_cbs"], "vCBS": x["cbs"], "vIBSUF": x["ibs_uf"], "vIBSMun": x["ibs_mun"]})
            nomes.append(f"produto {k}")
    else:
        if num(v.get("base_ibs_cbs")) <= 0:
            return []
        it = {"numero": 1, "nbs": _dig(fz.get("nbs")), "cst": _dig(fz.get("ibs_cst")) or "000",
              "cClassTrib": _dig(fz.get("cclasstrib")) or "000001", "baseCalculo": round(num(v.get("base_ibs_cbs")), 2)}
        itens.append({**it, **({"aliquotasNominais": aliq} if aliq else {})})
        ibs_uf = round(num(v["base_ibs_cbs"]) * (num(v.get("ibs_pct")) if a["teste"] else a["ibs_uf"]) / 100, 2)
        esperados.append({"vBC": v["base_ibs_cbs"], "vCBS": v.get("cbs"), "vIBSUF": ibs_uf,
                          "vIBSMun": round(num(v.get("ibs")) - ibs_uf, 2)})
        nomes.append("serviço")
    corpo = {"id": f"lumeris-{nota.get('id') or 'nova'}", "versao": "1.0.0",
             "dhFatoGerador": dt.datetime.combine(data, dt.time(12)).astimezone().isoformat(timespec="seconds"),
             "municipio": int(mun), "uf": uf, "itens": itens}
    try:
        resp = _post("/observabilidade/regime-geral", corpo)
    except (urllib.error.URLError, TimeoutError, OSError):
        return [f"{PREFIXO} desligada neste computador: o IBS/CBS desta nota não foi conferido (a emissão segue normal)."]
    except Exception as e:                    # resposta inesperada: não atrapalha a emissão
        return [f"{PREFIXO}: não consegui conferir ({str(e)[:120]})."]
    avisos = []
    por_n = {o.get("nObj"): o for o in resp.get("objetos") or []}
    for k, (esp, nome) in enumerate(zip(esperados, nomes), 1):
        _comparar(nome, por_n.get(k) or {}, esp, avisos)
    return avisos
