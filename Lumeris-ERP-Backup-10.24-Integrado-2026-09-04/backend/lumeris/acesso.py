"""Acesso pela rede (Wi-Fi) com senha simples e permissão restrita.

- Desde 27/11/2026 TODOS entram com usuário e senha (acesso_usuarios.py), inclusive neste computador: o administrador
  tem senha de 12+ e código do app do celular. As senhas gerais abaixo (operador / master) não entram mais (server._login).
- (histórico) Neste computador (127.0.0.1): acesso completo, sem senha (papel "admin").
- Outro aparelho na rede: precisa de senha.
  * senha do operador: só usa Estoque e Controle de presença;
  * senha master: vê e edita tudo, menos a configuração do próprio acesso pela rede (só neste computador).
  A restrição é feita no servidor (rotas permitidas), não só na tela.
Configuração: "acesso_rede" (true/false) em configuracao.json; as senhas (só o hash) em dados/acesso_senhas.json, fora da
pasta do programa (que é copiada e compactada nas atualizações).
Ligar/desligar exige reiniciar o sistema.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import secrets
import socket
import threading
import time

from . import config, db

COOKIE = "lumeris_sessao"
DIAS_SESSAO = 30             # validade máxima da sessão (e do cookie)
HORAS_INATIVA = 12           # sessão parada por mais que isso expira (aparelho esquecido logado)
MIN_ATUALIZAR = 5            # grava o "último uso" no máximo a cada 5 minutos
LOCAIS = ("127.0.0.1", "::1", "::ffff:127.0.0.1")
SENHA_MIN = 8
# bloqueio de tentativas (proteção contra adivinhar a senha): por aparelho e geral
ERROS_POR_IP, JANELA_IP, BLOQUEIO_IP = 5, 15 * 60, 15 * 60
ERROS_GERAL, JANELA_GERAL, BLOQUEIO_GERAL = 30, 10 * 60, 10 * 60


CHAVES_SENHA = ("senha_rede", "senha_rede_hash", "senha_rede_fraca", "senha_master_hash", "senha_master_fraca")
_MIG_LOCK = threading.RLock()


def arquivo_senhas():
    return config.db_path().parent / "acesso_senhas.json"


def _json(p):
    try:
        return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}
    except (ValueError, OSError):
        return {}


def _grava_json(p, d):
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(p)


def _migrar():
    """Versões anteriores guardavam as senhas no configuracao.json: passa para a pasta dados e apaga de lá."""
    with _MIG_LOCK:
        cf = _json(config.CONFIG_FILE)
        mov = {k: cf.pop(k) for k in CHAVES_SENHA if k in cf}
        if mov:
            _grava_json(arquivo_senhas(), mov)        # o que estava no configuracao.json é o estado mais recente
            _grava_json(config.CONFIG_FILE, cf)


def _cfg():
    _migrar()
    return {**config.settings(), **_json(arquivo_senhas())}


def rede_ativa() -> bool:
    return bool(_cfg().get("acesso_rede"))


def _hash_antigo(senha: str) -> str:
    """Formato antigo (SHA-256 com sal fixo): só para conferir senhas gravadas antes; ao entrar, vira scrypt."""
    return hashlib.sha256(("lumeris:" + (senha or "")).encode("utf-8")).hexdigest()


def _hash(senha: str) -> str:
    """scrypt com sal aleatório: lento de propósito, para não dar para testar senhas em massa a partir do arquivo."""
    sal = secrets.token_bytes(16)
    h = hashlib.scrypt((senha or "").encode("utf-8"), salt=sal, n=2 ** 14, r=8, p=1, dklen=32)
    return f"scrypt$16384$8$1${sal.hex()}${h.hex()}"


def _confere(senha: str, guardado) -> bool:
    if not guardado:
        return False
    if guardado.startswith("scrypt$"):
        try:
            _, n, r, p, sal, h = guardado.split("$")
            calc = hashlib.scrypt((senha or "").encode("utf-8"), salt=bytes.fromhex(sal), n=int(n), r=int(r), p=int(p), dklen=len(h) // 2)
        except (ValueError, TypeError):
            return False
        return hmac.compare_digest(calc.hex(), h)
    return hmac.compare_digest(_hash_antigo(senha), guardado)


def _ler_arquivo():
    _migrar()
    return {**_json(config.CONFIG_FILE), **_json(arquivo_senhas())}


def _gravar_arquivo(d):
    """Senhas vão para dados/acesso_senhas.json; o resto (acesso_rede, porta…) fica no configuracao.json."""
    _grava_json(arquivo_senhas(), {k: v for k, v in d.items() if k in CHAVES_SENHA})
    _grava_json(config.CONFIG_FILE, {k: v for k, v in d.items() if k not in CHAVES_SENHA})


_ARQ_LOCK = threading.Lock()


def _atualizar_senha_guardada(chave, senha):
    """Depois de um login certo com hash antigo (ou senha em texto): grava em scrypt e marca se a senha é curta."""
    with _ARQ_LOCK:
        d = _ler_arquivo()
        if chave == "senha_rede_hash":
            d.pop("senha_rede", None)
        d[chave] = _hash(senha)
        d[chave.replace("_hash", "_fraca")] = len(senha) < SENHA_MIN
        _gravar_arquivo(d)


# ------------------------------------------------------------------ bloqueio de tentativas
_TENT_LOCK = threading.Lock()
_ERROS_IP: dict = {}           # ip -> [instantes dos erros]
_BLOQ_IP: dict = {}            # ip -> instante em que libera
_ERROS_GERAL: list = []
_BLOQ_GERAL = [0.0]


def bloqueio(ip) -> int:
    """Segundos que faltam para este aparelho (ou todos, se o bloqueio geral estiver ativo) tentar de novo; 0 = livre."""
    agora = time.monotonic()
    with _TENT_LOCK:
        resta = max(_BLOQ_IP.get(ip, 0.0), _BLOQ_GERAL[0]) - agora
    return int(resta) + 1 if resta > 0 else 0


def registrar_erro(ip):
    agora = time.monotonic()
    with _TENT_LOCK:
        lst = [t for t in _ERROS_IP.get(ip, []) if agora - t < JANELA_IP] + [agora]
        _ERROS_IP[ip] = lst
        if len(lst) >= ERROS_POR_IP:
            _BLOQ_IP[ip] = agora + BLOQUEIO_IP
            _ERROS_IP[ip] = []
        _ERROS_GERAL[:] = [t for t in _ERROS_GERAL if agora - t < JANELA_GERAL] + [agora]
        if len(_ERROS_GERAL) >= ERROS_GERAL:
            _BLOQ_GERAL[0] = agora + BLOQUEIO_GERAL
            _ERROS_GERAL.clear()


def registrar_acerto(ip):
    with _TENT_LOCK:
        _ERROS_IP.pop(ip, None)
        _BLOQ_IP.pop(ip, None)


def zerar_tentativas():
    with _TENT_LOCK:
        _ERROS_IP.clear(); _BLOQ_IP.clear(); _ERROS_GERAL.clear(); _BLOQ_GERAL[0] = 0.0


def ips_locais():
    ips = set()
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    try:                                         # IP da interface usada para sair (pega o Wi-Fi)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return sorted(i for i in ips if not i.startswith("127."))


def salvar_config(ativo, senha=None, senha_master=None, remover_master=False):
    """Grava em configuracao.json. As senhas ficam guardadas só como hash."""
    senha = (senha or "").strip() or None
    senha_master = (senha_master or "").strip() or None
    for s in (senha, senha_master):
        if s is not None and len(s) < SENHA_MIN:
            raise ValueError(f"Use senhas com pelo menos {SENHA_MIN} caracteres.")
    with _ARQ_LOCK:
        atual = _ler_arquivo()
        op_antes = atual.get("senha_rede_hash") or (_hash_antigo(atual["senha_rede"]) if atual.get("senha_rede") else None)
        # senhas iguais: compara pelo texto digitado (o hash novo tem sal aleatório)
        if senha and senha_master and senha == senha_master:
            raise ValueError("A senha master precisa ser diferente da senha do operador.")
        if senha and not senha_master and not remover_master and _confere(senha, atual.get("senha_master_hash")):
            raise ValueError("A senha master precisa ser diferente da senha do operador.")
        if senha_master and not senha and _confere(senha_master, op_antes):
            raise ValueError("A senha master precisa ser diferente da senha do operador.")
        atual["acesso_rede"] = bool(ativo)
        if senha:
            atual["senha_rede_hash"] = _hash(senha)
            atual["senha_rede_fraca"] = False
            atual.pop("senha_rede", None)
        if remover_master:
            atual.pop("senha_master_hash", None)
            atual.pop("senha_master_fraca", None)
        elif senha_master:
            atual["senha_master_hash"] = _hash(senha_master)
            atual["senha_master_fraca"] = False
        # desde 27/11/2026 cada pessoa entra com o próprio usuário: ligar a rede não depende mais das senhas gerais
        _gravar_arquivo(atual)


def info(porta, ligado_agora, digital=None):
    """porta = porta do HTTPS da rede; digital = SHA-256 do certificado (a pessoa confere no aviso do navegador)."""
    c = _cfg()
    return {"ativo": bool(c.get("acesso_rede")), "tem_senha": bool(c.get("senha_rede_hash") or c.get("senha_rede")),
            "tem_senha_master": bool(c.get("senha_master_hash")), "senha_min": SENHA_MIN,
            # senha antiga: hash fraco ainda não convertido (ninguém entrou com ela desde a atualização) ou curta demais
            "operador_trocar": bool(c.get("senha_rede") or c.get("senha_rede_fraca")
                                   or (c.get("senha_rede_hash") and not str(c["senha_rede_hash"]).startswith("scrypt$"))),
            "master_trocar": bool(c.get("senha_master_fraca") or (c.get("senha_master_hash") and not str(c["senha_master_hash"]).startswith("scrypt$"))),
            "rodando_em_rede": ligado_agora, "enderecos": [f"https://{ip}:{porta}" for ip in ips_locais()], "digital": digital}


# ------------------------------------------------------------------ sessões
def _tabela(con):
    con.execute("CREATE TABLE IF NOT EXISTS sessoes (token_hash TEXT PRIMARY KEY, papel TEXT, criado TEXT, ip TEXT, ultimo TEXT)")
    cols = {r[1] for r in con.execute("PRAGMA table_info(sessoes)")}
    if "ultimo" not in cols:
        con.execute("ALTER TABLE sessoes ADD COLUMN ultimo TEXT")      # sessões antigas: contam a partir de quando foram criadas
    if "usuario_id" not in cols:                 # login de cada funcionário (acesso_usuarios.py, 27/11/2026)
        con.execute("ALTER TABLE sessoes ADD COLUMN usuario_id INTEGER")


def _agora_iso():
    return dt.datetime.now().isoformat(timespec="seconds")


def limpar_sessoes(con, agora=None):
    """Apaga as sessões vencidas (passaram de 30 dias ou ficaram paradas mais de 12 horas)."""
    agora = agora or dt.datetime.now()
    with db.WRITE_LOCK:
        _tabela(con)
        n = con.execute("DELETE FROM sessoes WHERE criado < ? OR COALESCE(ultimo, criado) < ?",
                        ((agora - dt.timedelta(days=DIAS_SESSAO)).isoformat(timespec="seconds"),
                         (agora - dt.timedelta(hours=HORAS_INATIVA)).isoformat(timespec="seconds"))).rowcount
        con.commit()
    return n


def login(con, senha, ip):
    """Devolve (token, papel) ou None. A senha master entra como "master"; a do operador, como "operador"."""
    c = _cfg()
    if not rede_ativa():
        return None
    senha = (senha or "").strip()
    op = c.get("senha_rede_hash") or (_hash_antigo(c["senha_rede"]) if c.get("senha_rede") else None)
    master = c.get("senha_master_hash")
    if _confere(senha, master):
        papel, chave, guardado = "master", "senha_master_hash", master
    elif _confere(senha, op):
        papel, chave, guardado = "operador", "senha_rede_hash", c.get("senha_rede_hash")
    else:
        return None
    if not str(guardado or "").startswith("scrypt$"):
        _atualizar_senha_guardada(chave, senha)      # converte o hash antigo na primeira entrada certa
    elif bool(c.get(chave.replace("_hash", "_fraca"))) != (len(senha) < SENHA_MIN):
        with _ARQ_LOCK:
            d = _ler_arquivo()
            d[chave.replace("_hash", "_fraca")] = len(senha) < SENHA_MIN
            _gravar_arquivo(d)
    limpar_sessoes(con)
    token = secrets.token_urlsafe(32)
    with db.WRITE_LOCK:
        _tabela(con)
        agora = _agora_iso()
        con.execute("INSERT INTO sessoes (token_hash, papel, criado, ip, ultimo) VALUES (?,?,?,?,?)",
                    (hashlib.sha256(token.encode()).hexdigest(), papel, agora, ip, agora))
        con.commit()
    return token, papel


def papel_da_sessao(con, cookie_header):
    s = sessao(con, cookie_header)
    return s["papel"] if s else None


def sessao(con, cookie_header):
    """{papel, usuario_id, token_hash} da sessão do cookie, ou None (sem cookie, vencida ou encerrada)."""
    token = None
    for parte in (cookie_header or "").split(";"):
        k, _, v = parte.strip().partition("=")
        if k == COOKIE:
            token = v
    if not token:
        return None
    th = hashlib.sha256(token.encode()).hexdigest()
    with db.WRITE_LOCK:
        _tabela(con)
        r = con.execute("SELECT papel, criado, ultimo, usuario_id FROM sessoes WHERE token_hash=?", (th,)).fetchone()
        if not r:
            return None
        agora = dt.datetime.now()
        ultimo = dt.datetime.fromisoformat(r["ultimo"] or r["criado"])
        if dt.datetime.fromisoformat(r["criado"]) < agora - dt.timedelta(days=DIAS_SESSAO) or ultimo < agora - dt.timedelta(hours=HORAS_INATIVA):
            con.execute("DELETE FROM sessoes WHERE token_hash=?", (th,))       # vencida: sai e precisa entrar de novo
            con.commit()
            return None
        if agora - ultimo > dt.timedelta(minutes=MIN_ATUALIZAR):
            con.execute("UPDATE sessoes SET ultimo=? WHERE token_hash=?", (agora.isoformat(timespec="seconds"), th))
            con.commit()
    return {"papel": r["papel"], "usuario_id": r["usuario_id"], "token_hash": th}


def logout(con, cookie_header):
    for parte in (cookie_header or "").split(";"):
        k, _, v = parte.strip().partition("=")
        if k == COOKIE and v:
            with db.WRITE_LOCK:
                _tabela(con)
                con.execute("DELETE FROM sessoes WHERE token_hash=?", (hashlib.sha256(v.encode()).hexdigest(),))
                con.commit()


def encerrar_todas(con):
    with db.WRITE_LOCK:
        _tabela(con)
        con.execute("DELETE FROM sessoes")
        con.commit()


# ------------------------------------------------------------------ permissões
def master_pode(method, path):
    """Master: tudo, menos a configuração do acesso pela rede (senhas e liga/desliga), que fica só neste computador."""
    p = path.strip("/")
    if method != "GET" and p.startswith("fiscal/config"):     # certificado A1 e chaves de API: só neste computador
        return False
    if method == "PUT" and p.startswith("banco/contas/") and p.endswith("/api"):   # credenciais do banco: só neste computador
        return False
    return not (p == "acesso" or p.startswith("acesso/"))


def pode(papel, method, path):
    if papel == "master":
        return master_pode(method, path)
    if papel == "operador":
        return operador_pode(method, path)
    return False


# ------------------------------------------------------------------ permissões do operador
def operador_pode(method, path):
    """path sem o prefixo /api/. Operador: Estoque (tudo), Controle de presença (ver e marcar)."""
    p = path.strip("/")
    if p in ("ping", "sessao", "logout", "meta"):
        return True
    if p == "estoque" or p.startswith("estoque/"):
        # controle financeiro do estoque (indicadores, pendências com contas a pagar, decisão de liberação) é do financeiro
        if p.startswith(("estoque/controle", "estoque/pendencias")) or (p.startswith("estoque/liberacoes/") and method == "PUT"):
            return False
        return True
    if p == "pessoas/presenca" and method in ("GET", "PUT"):
        return True
    if p.startswith("entrega/") and not (p.startswith("entrega/contato/") and method != "GET"):
        # entrega técnica (bloco Estoque, 19/11/2026): o responsável preenche e gera; as rotas não devolvem valor, custo
        # nem caminho; da pasta do projeto o operador vê só fotos e a planilha de solicitação (entrega_tecnica._permitido)
        return True
    if p == "pessoas/alocar" and method == "POST":
        return True
    if p == "pessoas/escala" or p.startswith("pessoas/escala/") or (p == "pessoas/confirmar" and method == "POST"):
        return True          # escala e confirmação da presença prevista fazem parte do Controle de presença
    return False


CAMPOS_RH = ("salario", "diaria_obra", "vt_dia", "flash_valor", "flash_base", "adiantamento_pct", "taxa_coop_pct", "outros_beneficios",
             "remuneracao_base", "obs", "cpf", "nascimento", "telefone", "contato_emergencia",
             "rg", "endereco", "cep", "pis", "banco_pix", "escolaridade", "dependentes")
