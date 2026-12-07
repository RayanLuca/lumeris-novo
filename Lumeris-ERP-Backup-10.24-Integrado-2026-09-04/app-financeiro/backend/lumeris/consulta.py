"""Consulta de CEP e CNPJ (26/11/2026) para preencher os cadastros sozinhos.

CEP:  BrasilAPI (cep/v2) e, se falhar, ViaCEP. O código IBGE do município vem do ViaCEP ou da lista de municípios da
      BrasilAPI (a cep/v2 não traz o código).
CNPJ: BrasilAPI (cnpj/v1) e, se falhar, ReceitaWS (gratuita, poucas consultas por minuto).

Só o número consultado sai do computador (nada de nome, e-mail ou dado do usuário). As respostas ficam guardadas na
memória enquanto o servidor está aberto, para não repetir a consulta.
"""
from __future__ import annotations

import json
import re
import ssl
import threading
import unicodedata
import urllib.error
import urllib.request

TIMEOUT = 8
_cache: dict[str, dict] = {}
_trava = threading.Lock()
_ctx = ssl.create_default_context()


class ConsultaErro(ValueError):
    pass


def _get(url: str) -> dict:
    """GET que devolve o JSON. Qualquer falha (rede, 404, JSON ruim) vira ConsultaErro."""
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "lumeris-erp/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT, context=_ctx) as r:  # noqa: S310 — só os endereços fixos abaixo
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise ConsultaErro(f"HTTP {e.code}") from None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise ConsultaErro(str(e) or e.__class__.__name__) from None


def _dig(v) -> str:
    return re.sub(r"\D", "", str(v or ""))


def _sem_acento(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", str(s or "").upper()) if unicodedata.category(c) != "Mn").strip()


def _guardado(chave, fn):
    with _trava:
        if chave in _cache:
            return dict(_cache[chave])
    res = fn()
    with _trava:
        _cache[chave] = dict(res)
    return res


# ------------------------------------------------------------------ CEP
def _ibge_por_nome(uf: str, cidade: str) -> str:
    """Código IBGE pela lista de municípios da UF (BrasilAPI). Vazio se não achar."""
    try:
        lista = _guardado(f"ibge:{uf}", lambda: {"l": _get(f"https://brasilapi.com.br/api/ibge/municipios/v1/{uf}?providers=dados-abertos-br,gov,wikipedia")})["l"]
    except ConsultaErro:
        return ""
    alvo = _sem_acento(cidade)
    for m in lista or []:
        if _sem_acento(m.get("nome")) == alvo:
            return _dig(m.get("codigo_ibge"))[:7]
    return ""


def _cep_brasilapi(cep):
    d = _get(f"https://brasilapi.com.br/api/cep/v2/{cep}")
    return {"cep": cep, "logradouro": d.get("street") or "", "bairro": d.get("neighborhood") or "",
            "municipio": d.get("city") or "", "uf": (d.get("state") or "").upper(), "cod_municipio": "", "fonte": "BrasilAPI"}


def _cep_viacep(cep):
    d = _get(f"https://viacep.com.br/ws/{cep}/json/")
    if d.get("erro"):
        raise ConsultaErro("CEP não encontrado")
    return {"cep": cep, "logradouro": d.get("logradouro") or "", "bairro": d.get("bairro") or "",
            "municipio": d.get("localidade") or "", "uf": (d.get("uf") or "").upper(),
            "cod_municipio": _dig(d.get("ibge"))[:7], "fonte": "ViaCEP"}


def cep(valor) -> dict:
    """{cep, logradouro, bairro, municipio, uf, cod_municipio, fonte}. ConsultaErro se nenhum provedor achar."""
    c = _dig(valor)
    if len(c) != 8:
        raise ConsultaErro("CEP deve ter 8 dígitos.")

    def buscar():
        erros = []
        for prov in (_cep_brasilapi, _cep_viacep):
            try:
                r = prov(c)
            except ConsultaErro as e:
                erros.append(f"{prov.__name__[5:]}: {e}")
                continue
            if not r["cod_municipio"] and r["uf"] and r["municipio"]:
                try:
                    r["cod_municipio"] = _cep_viacep(c)["cod_municipio"]
                except ConsultaErro:
                    r["cod_municipio"] = _ibge_por_nome(r["uf"], r["municipio"])
            return r
        raise ConsultaErro("CEP não encontrado (" + "; ".join(erros) + ").")
    return _guardado(f"cep:{c}", buscar)


# ------------------------------------------------------------------ CNPJ
def cnpj_valido(c: str) -> bool:
    c = _dig(c)
    if len(c) != 14 or c == c[0] * 14:
        return False
    for n in (12, 13):
        pesos = list(range(n - 7, 1, -1)) + list(range(9, 1, -1))
        dv = sum(int(c[i]) * pesos[i] for i in range(n)) % 11
        if int(c[n]) != (0 if dv < 2 else 11 - dv):
            return False
    return True


def _regime(simples, mei) -> str:
    if mei:
        return "MEI"
    if simples:
        return "Simples Nacional"
    if simples is False:
        return "Fora do Simples (Lucro Presumido ou Real)"
    return ""


def _cnpj_brasilapi(c):
    d = _get(f"https://brasilapi.com.br/api/cnpj/v1/{c}")
    tel = _dig(d.get("ddd_telefone_1"))
    return {"cnpj": c, "razao": d.get("razao_social") or "", "fantasia": d.get("nome_fantasia") or "",
            "cep": _dig(d.get("cep")), "logradouro": " ".join(x for x in (d.get("descricao_tipo_de_logradouro"), d.get("logradouro")) if x),
            "numero": str(d.get("numero") or ""), "complemento": d.get("complemento") or "", "bairro": d.get("bairro") or "",
            "municipio": d.get("municipio") or "", "uf": (d.get("uf") or "").upper(),
            "cod_municipio": _dig(d.get("codigo_municipio_ibge"))[:7],
            "cnae": _dig(d.get("cnae_fiscal")), "cnae_descricao": d.get("cnae_fiscal_descricao") or "",
            "situacao": d.get("descricao_situacao_cadastral") or "", "regime": _regime(d.get("opcao_pelo_simples"), d.get("opcao_pelo_mei")),
            "telefone": tel, "email": (d.get("email") or "").lower(), "fonte": "BrasilAPI"}


def _cnpj_receitaws(c):
    d = _get(f"https://receitaws.com.br/v1/cnpj/{c}")
    if str(d.get("status") or "").upper() == "ERROR":
        raise ConsultaErro(d.get("message") or "CNPJ não encontrado")
    ativ = (d.get("atividade_principal") or [{}])[0]
    simples = (d.get("simples") or {}).get("optante") if isinstance(d.get("simples"), dict) else None
    mei = (d.get("simei") or {}).get("optante") if isinstance(d.get("simei"), dict) else None
    return {"cnpj": c, "razao": d.get("nome") or "", "fantasia": d.get("fantasia") or "", "cep": _dig(d.get("cep")),
            "logradouro": d.get("logradouro") or "", "numero": str(d.get("numero") or ""), "complemento": d.get("complemento") or "",
            "bairro": d.get("bairro") or "", "municipio": d.get("municipio") or "", "uf": (d.get("uf") or "").upper(),
            "cod_municipio": "", "cnae": _dig(ativ.get("code")), "cnae_descricao": ativ.get("text") or "",
            "situacao": d.get("situacao") or "", "regime": _regime(simples, mei),
            "telefone": _dig((d.get("telefone") or "").split("/")[0]), "email": (d.get("email") or "").lower(), "fonte": "ReceitaWS"}


def cnpj(valor) -> dict:
    c = _dig(valor)
    if not cnpj_valido(c):
        raise ConsultaErro("CNPJ inválido (confira os dígitos).")

    def buscar():
        erros = []
        for prov in (_cnpj_brasilapi, _cnpj_receitaws):
            try:
                r = prov(c)
            except ConsultaErro as e:
                erros.append(f"{prov.__name__[6:]}: {e}")
                continue
            if not r["cod_municipio"] and r["cep"]:
                try:
                    r["cod_municipio"] = cep(r["cep"])["cod_municipio"]
                except ConsultaErro:
                    r["cod_municipio"] = _ibge_por_nome(r["uf"], r["municipio"]) if r["uf"] else ""
            return r
        raise ConsultaErro("CNPJ não encontrado (" + "; ".join(erros) + ").")
    return _guardado(f"cnpj:{c}", buscar)
