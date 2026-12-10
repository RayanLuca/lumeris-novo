"""Login único da Aplicação 3 (9/12/2026).

A pessoa entra uma vez, no portal, com o usuário e a senha do ERP oficial. O ERP oficial entrega um cookie
(`lumeris_session`, um JWT HS256 assinado com a AUTH_SECRET). Este módulo confere esse mesmo cookie aqui, com a mesma
chave, e monta o usuário daqui a partir dele: quem é administrador lá vira acesso total (master) aqui; os demais
recebem só as abas ligadas aos setores deles.

Só funciona se existir AUTH_SECRET (variável de ambiente ou o arquivo `.env` na pasta raiz da Aplicação 3). Sem ela
este módulo não faz nada e o login próprio deste sistema continua como sempre foi.
Limite conhecido: este lado não consulta o banco do ERP oficial; se alguém for desativado lá, o acesso aqui acaba quando
o cookie vence (8 horas, ou ao sair pelo portal).
"""
import base64
import hashlib
import hmac
import json
import os
import time
from pathlib import Path
from urllib.parse import unquote

COOKIE = "lumeris_session"
ISSUER, AUDIENCE = "lumeris-erp", "lumeris-web"
_ENV = Path(__file__).resolve().parents[3] / ".env"          # <raiz da Aplicação 3>/.env

# setor do ERP oficial -> abas deste sistema (só as telas que o portal oferece: financeiro, bancos, fiscal, entrega técnica)
# RH, Folha, Parâmetros, Dados e backup e Configuração fiscal ficam só para o administrador.
SETOR_ABAS = {
    "financeiro": ["comercial", "financeiro", "pagar", "receber", "conciliacao", "extrato", "custos", "fluxo", "instalacao",
                   "manutencao", "continua", "seguro", "monitoramento", "fiscal", "fiscal_emitidas", "fiscal_recebidas"],
    "diretoria": ["comercial", "financeiro", "dre_contabil", "planejamento", "pagar", "receber", "conciliacao", "extrato",
                  "custos", "fluxo", "instalacao", "manutencao", "continua", "seguro", "monitoramento", "fiscal",
                  "fiscal_emitidas", "fiscal_recebidas", "entregas"],
    "projetos": ["entregas", "campo"],
    "engenharia": ["entregas", "campo"],
    "instaladores": ["entregas", "campo"],
    "estoque": ["entregas"],
}


def _b64(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _segredo() -> str:
    s = os.environ.get("AUTH_SECRET", "").strip()
    if s:
        return s
    try:
        for linha in _ENV.read_text(encoding="utf-8").splitlines():
            k, _, v = linha.partition("=")
            if k.strip() == "AUTH_SECRET":
                return v.strip().strip('"').strip("'")
    except OSError:
        pass
    return ""


def ativo() -> bool:
    """Login único ligado (existe AUTH_SECRET). Ligado, o login próprio e a criação do administrador daqui ficam desligados."""
    return bool(_segredo())


def _cookie(cabecalho):
    for parte in (cabecalho or "").split(";"):
        k, _, v = parte.strip().partition("=")
        if k == COOKIE and v:
            return unquote(v)
    return ""


def _payload(token: str):
    segredo = _segredo()
    partes = token.split(".")
    if not segredo or len(partes) != 3:
        return None
    esperado = _b64(hmac.new(segredo.encode(), f"{partes[0]}.{partes[1]}".encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(esperado, partes[2]):
        return None
    try:
        dados = partes[1] + "=" * (-len(partes[1]) % 4)
        p = json.loads(base64.urlsafe_b64decode(dados))
    except (ValueError, TypeError):
        return None
    if p.get("iss") != ISSUER or p.get("aud") != AUDIENCE or int(p.get("exp") or 0) <= time.time():
        return None
    return p


def usuario_do_cookie(cabecalho):
    """Usuário (mesmo formato de acesso_usuarios.obter) para o cookie do ERP oficial, ou None."""
    token = _cookie(cabecalho)
    p = _payload(token) if token else None
    if not p:
        return None
    nome_usuario = str(p.get("username") or p.get("sub") or "usuario")
    total = p.get("role") == "administrador"
    abas = []
    if not total:
        for setor in p.get("sectors") or []:
            for a in SETOR_ABAS.get(str(setor), []):
                if a not in abas:
                    abas.append(a)
    uid = -(int(hashlib.sha1(str(p.get("sub") or nome_usuario).encode()).hexdigest()[:6], 16) + 1)
    return {"id": uid, "usuario": nome_usuario, "nome": str(p.get("name") or nome_usuario),
            "tipo": "master" if total else "operacional", "abas": abas, "abas_ver": [], "funcoes": [], "areas": [],
            "equipe_mais": [], "equipe_menos": [], "gestor": False, "trocar_senha": False, "bloqueado": False,
            "func_id": None, "senha_hash": None, "sso": True}
