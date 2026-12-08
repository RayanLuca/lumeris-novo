"""App de campo da entrega técnica (2/12/2026).

Quem está na obra (funcionário ou terceirizado) entra com o próprio login, vê SÓ os projetos liberados para ele e envia
as fotos (por seção da entrega técnica) e os vídeos. O ERP financeiro, que fica na rede interna e não recebe nada de
fora, é quem BUSCA tudo aqui de tempos em tempos, com uma chave secreta.

Só biblioteca padrão do Python (3.8+). Roda como aplicação WSGI (cPanel/CyberPanel "Python App", Passenger, gunicorn)
ou, para teste, com `python rodar_local.py`.

Segurança
- Senha: scrypt com sal. O ERP manda só o hash (nunca a senha); no 1º acesso a pessoa troca pela dela.
- Sessão: cookie aleatório (guardado só o hash), HttpOnly, SameSite=Strict, Secure no HTTPS; 12 h.
- 5 senhas erradas: o login espera 15 minutos. Gravação só com o cabeçalho X-Campo (outro site não consegue mandar).
- ERP: Authorization: Bearer <chave>; aqui fica só o hash da chave. Comparação em tempo constante.
- Arquivo: confere o começo do arquivo (JPEG / MP4 / MOV / WEBM), tamanho máximo, nome gerado aqui (nunca o do celular).
- A pessoa só vê e manda arquivos dos projetos liberados para ela; projeto que saiu da lista some na hora.
- Depois que o ERP confirma o recebimento, o arquivo é apagado daqui em 7 dias.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import parse_qs

VERSAO = "1.3.1"
AQUI = Path(__file__).resolve().parent
ESTATICO = AQUI / "estatico"
DADOS = Path(os.environ.get("CAMPO_DADOS") or (AQUI / "dados"))
SESSAO_HORAS = 12
ERROS_BLOQUEIO, ESPERA_MIN = 5, 15
MAX_FOTO = 15 * 1024 * 1024
MAX_VIDEO = 300 * 1024 * 1024
MAX_JSON = 2 * 1024 * 1024
MAX_ARQ_PROJETO = 800
APAGAR_DIAS = 7
LOCK = threading.RLock()

# seções da entrega técnica que levam foto (as mesmas chaves do ERP, entrega_tecnica.SECOES_PADRAO). Os itens são
# lembretes do que fotografar (viram a legenda no PDF): nenhum é obrigatório e cada um aceita quantas fotos quiser
# (decisão de 2/12/2026). Para concluir basta uma foto no projeto, mais o aceite.
SECOES = [
    {"chave": "padrao", "titulo": "Padrão de entrada", "dica": "Mais fotos de outros ângulos são bem-vindas.", "obrigatoria": True,
     "itens": [{"chave": "geral", "titulo": "Padrão inteiro, de frente"}, {"chave": "medidor", "titulo": "Medidor"},
               {"chave": "disjuntor", "titulo": "Disjuntor geral"}]},
    {"chave": "quadro", "titulo": "Quadro elétrico e proteções", "dica": "Mostre as proteções de perto, com a identificação legível.", "obrigatoria": True,
     "itens": [{"chave": "fechado", "titulo": "Quadro fechado"}, {"chave": "aberto", "titulo": "Quadro aberto, proteções à mostra"}]},
    {"chave": "inversor", "titulo": "Inversor", "dica": "Inclua os cabos chegando ao inversor, se der.", "obrigatoria": True,
     "itens": [{"chave": "instalado", "titulo": "Inversor instalado"}, {"chave": "etiqueta", "titulo": "Etiqueta com o número de série"},
               {"chave": "tela", "titulo": "Tela ou luzes ligadas"}]},
    {"chave": "paineis", "titulo": "Painéis fotovoltaicos", "dica": "Use o celular na horizontal para a vista geral.", "obrigatoria": True,
     "itens": [{"chave": "geral", "titulo": "Vista geral do telhado"}, {"chave": "fileiras", "titulo": "Fileiras de módulos"},
               {"chave": "estrutura", "titulo": "Estrutura de fixação"}]},
    {"chave": "monitoramento", "titulo": "Aplicativo de monitoramento", "dica": "Com o sistema já gerando.", "obrigatoria": True,
     "itens": [{"chave": "app", "titulo": "Tela do aplicativo com a geração"}]},
    {"chave": "identificacao", "titulo": "Identificação da geração", "dica": "A placa precisa estar legível na foto.", "obrigatoria": True,
     "itens": [{"chave": "placa", "titulo": "Placa de advertência no padrão"}]},
    {"chave": "videos", "titulo": "Vídeos", "dica": "Até 2 minutos cada: sistema funcionando, explicação ao cliente.", "obrigatoria": False,
     "itens": []},
]
CHAVES_SECAO = {s["chave"] for s in SECOES}
ITENS = {(s["chave"], i["chave"]): i["titulo"] for s in SECOES for i in s["itens"]}
TOTAL_ITENS = len(ITENS)
DECLARACAO = ("Declaro que recebi o sistema fotovoltaico instalado e em funcionamento, e que me foram apresentados o "
              "funcionamento do sistema e o aplicativo de monitoramento.")
MAX_ASSINATURA = 600 * 1024

ESQUEMA = """
CREATE TABLE IF NOT EXISTS config (chave TEXT PRIMARY KEY, valor TEXT);
CREATE TABLE IF NOT EXISTS usuarios (id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nome TEXT, senha_hash TEXT,
    trocar_senha INTEGER DEFAULT 1, ativo INTEGER DEFAULT 1, erros INTEGER DEFAULT 0, bloqueado_ate TEXT);
CREATE TABLE IF NOT EXISTS projetos (ref TEXT PRIMARY KEY, codigo TEXT, cliente TEXT, cidade TEXT, endereco TEXT, ativo INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS acessos (usuario_id INTEGER, projeto_ref TEXT, PRIMARY KEY (usuario_id, projeto_ref));
CREATE TABLE IF NOT EXISTS sessoes (token_hash TEXT PRIMARY KEY, usuario_id INTEGER, expira TEXT);
CREATE TABLE IF NOT EXISTS arquivos (id TEXT PRIMARY KEY, cid TEXT, projeto_ref TEXT, secao TEXT, tipo TEXT, ext TEXT,
    tamanho INTEGER, sha256 TEXT, lat REAL, lon REAL, tirado_em TEXT, usuario_id INTEGER, enviado_em TEXT, baixado_em TEXT,
    UNIQUE (projeto_ref, cid));
CREATE TABLE IF NOT EXISTS conclusoes (id TEXT PRIMARY KEY, projeto_ref TEXT, usuario_id INTEGER, obs TEXT, em TEXT, baixado_em TEXT);
"""


# ------------------------------------------------------------------ banco
def conectar():
    DADOS.mkdir(parents=True, exist_ok=True)
    (DADOS / "arquivos").mkdir(exist_ok=True)
    con = sqlite3.connect(DADOS / "campo.db", timeout=30, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(ESQUEMA)
    _migrar(con)
    return con


def _migrar(con):
    """Colunas que chegaram depois da 1.0 (itens de foto e aceite com assinatura)."""
    novas = {"arquivos": [("item", "TEXT")],
             "conclusoes": [("cliente_nome", "TEXT"), ("ausente", "INTEGER DEFAULT 0"), ("motivo", "TEXT"), ("declaracao", "TEXT"),
                            ("assin_cliente", "TEXT"), ("tecnico_nome", "TEXT"), ("assin_tecnico", "TEXT")]}
    for tab, cols in novas.items():
        tem = {r[1] for r in con.execute(f"PRAGMA table_info({tab})")}
        for nome, tipo in cols:
            if nome not in tem:
                with LOCK:
                    try:
                        con.execute(f"ALTER TABLE {tab} ADD COLUMN {nome} {tipo}")
                        con.commit()
                    except sqlite3.OperationalError:     # outra requisição acabou de criar
                        pass


def contagem(con, ref) -> dict:
    """Fotos e vídeos já enviados do projeto e o último envio."""
    q = {r["tipo"]: r for r in con.execute("SELECT tipo, COUNT(*) n, MAX(enviado_em) ult FROM arquivos WHERE projeto_ref=? "
                                           "GROUP BY tipo", (ref,))}
    return {"fotos": q["foto"]["n"] if "foto" in q else 0, "videos": q["video"]["n"] if "video" in q else 0,
            "ultimo_envio": max((r["ult"] for r in q.values() if r["ult"]), default=None)}


def agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def cfg(con, chave, padrao=None):
    r = con.execute("SELECT valor FROM config WHERE chave=?", (chave,)).fetchone()
    return r["valor"] if r else padrao


def set_cfg(con, chave, valor):
    con.execute("INSERT INTO config (chave, valor) VALUES (?,?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor", (chave, valor))


# ------------------------------------------------------------------ senha e chave
def hash_senha(senha: str, sal: bytes | None = None) -> str:
    sal = sal or secrets.token_bytes(16)
    h = hashlib.scrypt(senha.encode("utf-8"), salt=sal, n=2 ** 14, r=8, p=1, dklen=32)
    return f"scrypt${sal.hex()}${h.hex()}"


def confere_senha(senha: str, guardado: str | None) -> bool:
    try:
        tipo, sal, h = (guardado or "").split("$")
        if tipo != "scrypt":
            return False
        return hmac.compare_digest(hash_senha(senha, bytes.fromhex(sal)).split("$")[2], h)
    except (ValueError, TypeError):
        return False


def nova_chave_erp(con) -> str:
    """Gera a chave que o ERP usa (mostrada uma vez); aqui fica só o hash. A anterior deixa de valer."""
    chave = secrets.token_urlsafe(32)
    with LOCK:
        set_cfg(con, "erp_chave_hash", hashlib.sha256(chave.encode()).hexdigest())
        con.commit()
    return chave


def erp_ok(con, environ) -> bool:
    auth = environ.get("HTTP_AUTHORIZATION") or ""
    guardado = cfg(con, "erp_chave_hash")
    if not guardado or not auth.startswith("Bearer "):
        return False
    return hmac.compare_digest(hashlib.sha256(auth[7:].strip().encode()).hexdigest(), guardado)


# ------------------------------------------------------------------ sessão
def _cookie(environ, nome):
    for parte in (environ.get("HTTP_COOKIE") or "").split(";"):
        k, _, v = parte.strip().partition("=")
        if k == nome:
            return v
    return None


def usuario_da_sessao(con, environ):
    tok = _cookie(environ, "campo_sessao")
    if not tok:
        return None
    r = con.execute("SELECT u.* FROM sessoes s JOIN usuarios u ON u.id=s.usuario_id WHERE s.token_hash=? AND s.expira>? AND u.ativo=1",
                    (hashlib.sha256(tok.encode()).hexdigest(), agora())).fetchone()
    return dict(r) if r else None


def https(environ):
    return environ.get("wsgi.url_scheme") == "https" or environ.get("HTTP_X_FORWARDED_PROTO") == "https" \
        or os.environ.get("CAMPO_HTTPS") == "1"


# auditoria 02/12/2026 (B3): a resposta e o tempo são os mesmos para login que existe e que não existe (não dá para
# descobrir quem tem acesso), e cada aparelho tem um limite próprio de erros, além do limite de cada login
MSG_LOGIN = f"Login ou senha incorretos. Depois de {ERROS_BLOQUEIO} erros o acesso fica pausado por {ESPERA_MIN} minutos."
_HASH_FALSO = "scrypt$" + "00" * 16 + "$" + "00" * 32
ERROS_APARELHO, _ERROS_IP = 20, {}


def ip_cliente(environ) -> str:
    """O Funnel/proxy deste computador conecta de 127.0.0.1 e diz o endereço real em X-Forwarded-For; de fora, vale o
    endereço da conexão (cabeçalho que vem da internet não é confiável)."""
    ip = environ.get("REMOTE_ADDR") or ""
    if ip in ("127.0.0.1", "::1"):
        ip = (environ.get("HTTP_X_FORWARDED_FOR") or "").split(",")[0].strip() or ip
    return ip[:64]


def _aparelho_bloqueado(ip) -> bool:
    agora_s = time.time()
    lista = [t for t in _ERROS_IP.get(ip, []) if agora_s - t < ESPERA_MIN * 60]
    _ERROS_IP[ip] = lista
    if len(_ERROS_IP) > 5000:                          # não cresce sem limite
        for k in [k for k, v in _ERROS_IP.items() if not v][:4000]:
            _ERROS_IP.pop(k, None)
    return len(lista) >= ERROS_APARELHO


def login(con, environ, d):
    log = str(d.get("login") or "").strip().lower()
    senha = str(d.get("senha") or "")
    ip = ip_cliente(environ)
    if _aparelho_bloqueado(ip):
        time.sleep(0.4)
        raise Erro(f"Muitas tentativas erradas deste aparelho. Tente de novo em {ESPERA_MIN} minutos.", 429)
    with LOCK:
        u = con.execute("SELECT * FROM usuarios WHERE login=?", (log,)).fetchone()
        bloqueado = bool(u and u["bloqueado_ate"] and u["bloqueado_ate"] > agora())
        certo = confere_senha(senha, u["senha_hash"] if u and u["senha_hash"] else _HASH_FALSO)   # mesmo custo sempre
        if not u or not u["ativo"] or bloqueado or not certo:
            if u and not bloqueado:
                erros = (u["erros"] or 0) + 1
                ate = (dt.datetime.now() + dt.timedelta(minutes=ESPERA_MIN)).isoformat(timespec="seconds") if erros >= ERROS_BLOQUEIO else None
                con.execute("UPDATE usuarios SET erros=?, bloqueado_ate=? WHERE id=?", (0 if ate else erros, ate, u["id"]))
                con.commit()
            _ERROS_IP.setdefault(ip, []).append(time.time())
            time.sleep(0.4)
            raise Erro(MSG_LOGIN, 401)
        tok = secrets.token_urlsafe(32)
        expira = (dt.datetime.now() + dt.timedelta(hours=SESSAO_HORAS)).isoformat(timespec="seconds")
        con.execute("UPDATE usuarios SET erros=0, bloqueado_ate=NULL WHERE id=?", (u["id"],))
        con.execute("DELETE FROM sessoes WHERE expira<?", (agora(),))
        con.execute("INSERT INTO sessoes (token_hash, usuario_id, expira) VALUES (?,?,?)", (hashlib.sha256(tok.encode()).hexdigest(), u["id"], expira))
        con.commit()
    seg = "; Secure" if https(environ) else ""
    return {"ok": True, "trocar_senha": bool(u["trocar_senha"]), "nome": u["nome"]}, \
        [("Set-Cookie", f"campo_sessao={tok}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSAO_HORAS * 3600}{seg}")]


COMUNS = {"12345678", "123456789", "1234567890", "87654321", "senha123", "senha1234", "password", "lumeris1", "lumeris123",
          "qwerty123", "abcd1234", "abc12345", "mudar123", "11223344", "12341234"}


def senha_fraca(nova: str, login: str = "") -> str | None:
    """Regra mínima (auditoria 02/12/2026, B3): 8+ caracteres, sem sequência, sem o mesmo caractere repetido, sem as
    senhas mais usadas e diferente do login."""
    s = nova.lower()
    if len(nova) < 8:
        return "A senha nova precisa de pelo menos 8 caracteres."
    seq = "0123456789abcdefghijklmnopqrstuvwxyz"
    if len(set(s)) <= 2 or s in seq or s in seq[::-1] or s in COMUNS or (login and login.lower() in s):
        return "Senha fácil de adivinhar: evite sequências (12345678), repetições, o seu login e senhas comuns."
    return None


def trocar_senha(con, u, d):
    atual, nova = str(d.get("atual") or ""), str(d.get("nova") or "")
    if not confere_senha(atual, u["senha_hash"]):
        raise Erro("Senha atual incorreta.")
    fraca = senha_fraca(nova, u["login"])
    if fraca:
        raise Erro(fraca)
    if nova == atual:
        raise Erro("A senha nova precisa ser diferente da atual.")
    with LOCK:
        con.execute("UPDATE usuarios SET senha_hash=?, trocar_senha=0 WHERE id=?", (hash_senha(nova), u["id"]))
        con.commit()
    return {"ok": True}


def sair(con, environ):
    tok = _cookie(environ, "campo_sessao")
    if tok:
        with LOCK:
            con.execute("DELETE FROM sessoes WHERE token_hash=?", (hashlib.sha256(tok.encode()).hexdigest(),))
            con.commit()
    return {"ok": True}, [("Set-Cookie", "campo_sessao=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0")]


# ------------------------------------------------------------------ campo (quem está na obra)
def _pode(con, u, ref) -> bool:
    return bool(con.execute("SELECT 1 FROM acessos a JOIN projetos p ON p.ref=a.projeto_ref WHERE a.usuario_id=? AND a.projeto_ref=? "
                            "AND p.ativo=1", (u["id"], ref)).fetchone())


def meus_projetos(con, u):
    out = []
    for p in con.execute("SELECT p.* FROM projetos p JOIN acessos a ON a.projeto_ref=p.ref WHERE a.usuario_id=? AND p.ativo=1 "
                         "ORDER BY p.codigo", (u["id"],)):
        n = con.execute("SELECT COUNT(*) FROM arquivos WHERE projeto_ref=?", (p["ref"],)).fetchone()[0]
        cont = contagem(con, p["ref"])
        c = con.execute("SELECT em FROM conclusoes WHERE projeto_ref=? ORDER BY em DESC LIMIT 1", (p["ref"],)).fetchone()
        out.append({"ref": p["ref"], "codigo": p["codigo"], "cliente": p["cliente"], "cidade": p["cidade"], "endereco": p["endereco"],
                    "arquivos": n, "fotos": cont["fotos"], "videos": cont["videos"],
                    "concluido_em": c["em"] if c else None})
    return out


def projeto_detalhe(con, u, ref):
    if not _pode(con, u, ref):
        raise Erro("Projeto não liberado para você.", 403)
    p = dict(con.execute("SELECT ref, codigo, cliente, cidade, endereco FROM projetos WHERE ref=?", (ref,)).fetchone())
    arqs = [dict(r) for r in con.execute(
        "SELECT a.id, a.secao, a.item, a.tipo, a.tirado_em, a.enviado_em, a.baixado_em, a.usuario_id, u.nome FROM arquivos a "
        "LEFT JOIN usuarios u ON u.id=a.usuario_id WHERE a.projeto_ref=? ORDER BY a.enviado_em", (ref,))]
    for a in arqs:
        a["meu"] = a.pop("usuario_id") == u["id"]
    c = con.execute("SELECT em, obs, cliente_nome, ausente FROM conclusoes WHERE projeto_ref=? ORDER BY em DESC LIMIT 1", (ref,)).fetchone()
    return {"projeto": p, "secoes": SECOES, "arquivos": arqs, "conclusao": dict(c) if c else None, "declaracao": DECLARACAO}


def _tipo_ok(tipo, inicio: bytes):
    if tipo == "foto":
        return ".jpg" if inicio[:3] == b"\xff\xd8\xff" else None
    if tipo == "video":
        if inicio[4:8] == b"ftyp":
            return ".mov" if inicio[8:10] == b"qt" else ".mp4"
        if inicio[:4] == b"\x1a\x45\xdf\xa3":
            return ".webm"
    return None


def _num(v):
    try:
        x = float(v)
        return x if x == x and abs(x) < 1e7 else None
    except (TypeError, ValueError):
        return None


def enviar(con, u, environ, q):
    """Corpo = o arquivo (foto já em JPEG, reduzida no celular; vídeo como veio). Parâmetros na URL. Reenvio do mesmo
    `cid` (fila do celular sem sinal) devolve o que já foi gravado, sem duplicar."""
    ref, secao, tipo, cid = q.get("projeto", ""), q.get("secao", ""), q.get("tipo", ""), q.get("cid", "")
    if not _pode(con, u, ref):
        raise Erro("Projeto não liberado para você.", 403)
    if secao not in CHAVES_SECAO or tipo not in ("foto", "video") or not re.fullmatch(r"[A-Za-z0-9-]{8,64}", cid):
        raise Erro("Envio inválido.")
    if (secao == "videos") != (tipo == "video"):
        raise Erro("Vídeo vai na seção Vídeos; as outras seções recebem fotos.")
    item = q.get("item", "") or None                   # vazio = foto a mais da etapa
    if item is not None and (secao, item) not in ITENS:
        raise Erro("Envio inválido.")
    ja = con.execute("SELECT id FROM arquivos WHERE projeto_ref=? AND cid=?", (ref, cid)).fetchone()
    try:
        tam = int(environ.get("CONTENT_LENGTH") or 0)
    except ValueError:
        tam = 0
    limite = MAX_FOTO if tipo == "foto" else MAX_VIDEO
    if ja:
        _drenar(environ, tam, limite)
        return {"ok": True, "id": ja["id"], "repetido": True}
    if tam <= 0 or tam > limite:
        raise Erro(f"Arquivo vazio ou grande demais (máximo {limite // (1024 * 1024)} MB).", 413)
    if con.execute("SELECT COUNT(*) FROM arquivos WHERE projeto_ref=?", (ref,)).fetchone()[0] >= MAX_ARQ_PROJETO:
        raise Erro("Este projeto já tem arquivos demais. Fale com o escritório.")
    aid = uuid.uuid4().hex
    tmp = DADOS / "arquivos" / f"{aid}.parte"
    h = hashlib.sha256()
    lidos, inicio = 0, b""
    entrada = environ["wsgi.input"]
    try:
        with open(tmp, "wb") as f:
            while lidos < tam:
                bloco = entrada.read(min(1024 * 1024, tam - lidos))
                if not bloco:
                    break
                if len(inicio) < 16:
                    inicio += bloco[:16 - len(inicio)]
                h.update(bloco)
                f.write(bloco)
                lidos += len(bloco)
        if lidos != tam:
            raise Erro("O envio foi interrompido. O celular tenta de novo sozinho.")
        ext = _tipo_ok(tipo, inicio)
        if not ext:
            raise Erro("Formato não aceito: foto em JPEG; vídeo em MP4, MOV ou WEBM.")
        final = DADOS / "arquivos" / f"{aid}{ext}"
        os.replace(tmp, final)
    finally:
        if tmp.exists():
            tmp.unlink()
    quando = q.get("quando", "")[:25] if re.fullmatch(r"[0-9T:\-.+Z ]{10,25}", q.get("quando", "")) else None
    with LOCK:
        try:
            con.execute("INSERT INTO arquivos (id, cid, projeto_ref, secao, item, tipo, ext, tamanho, sha256, lat, lon, tirado_em, usuario_id, enviado_em) "
                        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (aid, cid, ref, secao, item, tipo, ext, tam, h.hexdigest(), _num(q.get("lat")), _num(q.get("lon")), quando, u["id"], agora()))
            con.commit()
        except sqlite3.IntegrityError:            # o mesmo envio chegou duas vezes ao mesmo tempo
            final.unlink(missing_ok=True)
            r = con.execute("SELECT id FROM arquivos WHERE projeto_ref=? AND cid=?", (ref, cid)).fetchone()
            return {"ok": True, "id": r["id"], "repetido": True}
    return {"ok": True, "id": aid}


def _drenar(environ, tam, limite):
    """Lê e descarta o corpo (reenvio repetido), para a conexão não ficar suja."""
    if 0 < tam <= limite:
        entrada, lidos = environ["wsgi.input"], 0
        while lidos < tam:
            b = entrada.read(min(1024 * 1024, tam - lidos))
            if not b:
                break
            lidos += len(b)


def apagar_meu(con, u, aid):
    r = con.execute("SELECT * FROM arquivos WHERE id=?", (aid,)).fetchone()
    if not r or r["usuario_id"] != u["id"] or not _pode(con, u, r["projeto_ref"]):
        raise Erro("Arquivo não encontrado.", 404)
    if r["baixado_em"]:
        raise Erro("O escritório já recebeu este arquivo; peça para tirar por lá.")
    with LOCK:
        con.execute("DELETE FROM arquivos WHERE id=?", (aid,))
        con.commit()
    (DADOS / "arquivos" / f"{aid}{r['ext']}").unlink(missing_ok=True)
    return {"ok": True}


def concluir(con, u, d):
    ref = str(d.get("projeto") or "")
    if not _pode(con, u, ref):
        raise Erro("Projeto não liberado para você.", 403)
    if not contagem(con, ref)["fotos"]:
        raise Erro("Envie pelo menos uma foto antes de concluir.")
    ausente = bool(d.get("ausente"))
    cliente = str(d.get("cliente_nome") or "").strip()[:120]
    motivo = str(d.get("motivo") or "").strip()[:500]
    tecnico = str(d.get("tecnico_nome") or "").strip()[:120] or u["nome"]
    assin_t = _assinatura(d.get("assin_tecnico"), "do responsável pela entrega")
    if ausente:
        if len(motivo) < 5:
            raise Erro("Escreva o motivo de a cliente não estar presente.")
        assin_c = None
    else:
        if len(cliente) < 3:
            raise Erro("Escreva o nome de quem está recebendo.")
        assin_c = _assinatura(d.get("assin_cliente"), "da cliente")
    with LOCK:
        con.execute("INSERT INTO conclusoes (id, projeto_ref, usuario_id, obs, em, cliente_nome, ausente, motivo, declaracao, "
                    "assin_cliente, tecnico_nome, assin_tecnico) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (uuid.uuid4().hex, ref, u["id"], str(d.get("obs") or "")[:1000] or None, agora(),
                     None if ausente else cliente, 1 if ausente else 0, motivo if ausente else None, DECLARACAO,
                     assin_c, tecnico, assin_t))
        con.commit()
    return {"ok": True}


def _assinatura(v, de_quem) -> str:
    """Assinatura feita com o dedo: chega como JPEG em base64 (data URL). Guardada como veio, depois de conferida."""
    import base64
    import binascii
    s = str(v or "")
    if not s.startswith("data:image/jpeg;base64,"):
        raise Erro(f"Falta a assinatura {de_quem}.")
    try:
        raw = base64.b64decode(s.split(",", 1)[1], validate=True)
    except (binascii.Error, ValueError):
        raise Erro(f"Assinatura {de_quem} inválida.")
    if raw[:3] != b"\xff\xd8\xff" or len(raw) > MAX_ASSINATURA or len(raw) < 500:
        raise Erro(f"Assinatura {de_quem} inválida.")
    return s


def arquivo_campo(con, u, aid):
    """Miniatura para quem está na obra conferir o que mandou: só foto, só de projeto liberado para a pessoa."""
    r = con.execute("SELECT * FROM arquivos WHERE id=?", (aid,)).fetchone()
    if not r or r["tipo"] != "foto" or not _pode(con, u, r["projeto_ref"]):
        raise Erro("Arquivo não encontrado.", 404)
    return DADOS / "arquivos" / f"{aid}{r['ext']}", "image/jpeg"


# ------------------------------------------------------------------ ERP (busca com a chave)
def erp_sincronizar(con, d):
    """O ERP manda a lista completa: pessoas, projetos abertos e quem vê o quê. O que não vier deixa de valer
    (pessoa inativa, projeto fechado, acesso retirado)."""
    usuarios = d.get("usuarios") or []
    projetos = d.get("projetos") or []
    acessos = d.get("acessos") or []
    if not all(isinstance(x, list) for x in (usuarios, projetos, acessos)):
        raise Erro("Formato inválido.")
    with LOCK:
        logins = set()
        for x in usuarios:
            log = str(x.get("login") or "").strip().lower()
            if not re.fullmatch(r"[a-z0-9._-]{3,40}", log):
                raise Erro(f"Login inválido: {log!r}.")
            logins.add(log)
            r = con.execute("SELECT id FROM usuarios WHERE login=?", (log,)).fetchone()
            if r:
                con.execute("UPDATE usuarios SET nome=?, ativo=? WHERE id=?", (str(x.get("nome") or "")[:120], 1 if x.get("ativo", True) else 0, r["id"]))
            else:
                con.execute("INSERT INTO usuarios (login, nome, ativo) VALUES (?,?,?)", (log, str(x.get("nome") or "")[:120], 1 if x.get("ativo", True) else 0))
            if x.get("senha_hash"):                    # senha nova gerada no ERP: vale como provisória (troca no 1º acesso)
                if not str(x["senha_hash"]).startswith("scrypt$"):
                    raise Erro("Senha em formato inválido.")
                con.execute("UPDATE usuarios SET senha_hash=?, trocar_senha=1, erros=0, bloqueado_ate=NULL WHERE login=?", (x["senha_hash"], log))
                con.execute("DELETE FROM sessoes WHERE usuario_id=(SELECT id FROM usuarios WHERE login=?)", (log,))
        for (uid, log) in [(r["id"], r["login"]) for r in con.execute("SELECT id, login FROM usuarios")]:
            if log not in logins:
                con.execute("UPDATE usuarios SET ativo=0 WHERE id=?", (uid,))
                con.execute("DELETE FROM sessoes WHERE usuario_id=?", (uid,))
        refs = set()
        for p in projetos:
            ref = str(p.get("ref") or "")
            if not re.fullmatch(r"[a-z]+:\d+", ref):
                raise Erro(f"Projeto inválido: {ref!r}.")
            refs.add(ref)
            vals = tuple(str(p.get(k) or "")[:200] for k in ("codigo", "cliente", "cidade", "endereco"))
            con.execute("INSERT INTO projetos (ref, codigo, cliente, cidade, endereco, ativo) VALUES (?,?,?,?,?,1) "
                        "ON CONFLICT(ref) DO UPDATE SET codigo=excluded.codigo, cliente=excluded.cliente, cidade=excluded.cidade, "
                        "endereco=excluded.endereco, ativo=1", (ref, *vals))
        con.execute(f"UPDATE projetos SET ativo=0 WHERE ref NOT IN ({','.join('?' * len(refs)) or 'NULL'})", tuple(refs))
        con.execute("DELETE FROM acessos")
        ids = {r["login"]: r["id"] for r in con.execute("SELECT id, login FROM usuarios")}
        for a in acessos:
            log, ref = str(a.get("login") or "").lower(), str(a.get("projeto") or "")
            if log in ids and ref in refs:
                con.execute("INSERT OR IGNORE INTO acessos (usuario_id, projeto_ref) VALUES (?,?)", (ids[log], ref))
        set_cfg(con, "ultimo_sync", agora())
        con.commit()
    return {"ok": True, "usuarios": len(logins), "projetos": len(refs), "progresso": progresso(con, refs)}


def progresso(con, refs) -> dict:
    """Andamento de cada projeto aberto, para a tela do ERP: fotos e vídeos enviados e último envio."""
    return {ref: contagem(con, ref) for ref in sorted(refs)}


def erp_novidades(con):
    arqs = [dict(r) for r in con.execute(
        "SELECT a.id, a.projeto_ref, a.secao, a.item, a.tipo, a.ext, a.tamanho, a.sha256, a.lat, a.lon, a.tirado_em, a.enviado_em, "
        "u.login, u.nome FROM arquivos a LEFT JOIN usuarios u ON u.id=a.usuario_id WHERE a.baixado_em IS NULL ORDER BY a.enviado_em LIMIT 200")]
    for a in arqs:
        a["item_titulo"] = ITENS.get((a["secao"], a["item"]), "")     # vira a legenda da foto no PDF
    conc = [dict(r) for r in con.execute(
        "SELECT c.id, c.projeto_ref, c.obs, c.em, c.cliente_nome, c.ausente, c.motivo, c.declaracao, c.assin_cliente, "
        "c.tecnico_nome, c.assin_tecnico, u.login, u.nome FROM conclusoes c LEFT JOIN usuarios u ON u.id=c.usuario_id "
        "WHERE c.baixado_em IS NULL ORDER BY c.em LIMIT 20")]
    return {"arquivos": arqs, "conclusoes": conc, "versao": VERSAO}


def erp_arquivo(con, aid):
    r = con.execute("SELECT * FROM arquivos WHERE id=?", (aid,)).fetchone()
    if not r:
        raise Erro("Arquivo não encontrado.", 404)
    tipo = "image/jpeg" if r["tipo"] == "foto" else (mimetypes.guess_type("x" + r["ext"])[0] or "application/octet-stream")
    return DADOS / "arquivos" / f"{aid}{r['ext']}", tipo


def erp_confirmar(con, d):
    with LOCK:
        for aid in (d.get("arquivos") or [])[:1000]:
            con.execute("UPDATE arquivos SET baixado_em=? WHERE id=? AND baixado_em IS NULL", (agora(), str(aid)))
        for cid in (d.get("conclusoes") or [])[:1000]:
            con.execute("UPDATE conclusoes SET baixado_em=? WHERE id=? AND baixado_em IS NULL", (agora(), str(cid)))
        con.commit()
    limpar(con)
    return {"ok": True}


def limpar(con, hoje=None):
    """Apaga daqui o que o ERP já recebeu há mais de 7 dias (o registro fica, o arquivo sai)."""
    corte = ((hoje or dt.datetime.now()) - dt.timedelta(days=APAGAR_DIAS)).isoformat(timespec="seconds")
    apagados = 0
    for r in con.execute("SELECT id, ext FROM arquivos WHERE baixado_em IS NOT NULL AND baixado_em<?", (corte,)).fetchall():
        f = DADOS / "arquivos" / f"{r['id']}{r['ext']}"
        if f.exists():
            f.unlink()
            apagados += 1
    with LOCK:                                         # assinaturas também saem daqui depois que o ERP guardou
        con.execute("UPDATE conclusoes SET assin_cliente=NULL, assin_tecnico=NULL WHERE baixado_em IS NOT NULL AND baixado_em<? "
                    "AND (assin_cliente IS NOT NULL OR assin_tecnico IS NOT NULL)", (corte,))
        con.commit()
    return apagados


# ------------------------------------------------------------------ WSGI
class Erro(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


STATUS = {200: "200 OK", 400: "400 Bad Request", 401: "401 Unauthorized", 403: "403 Forbidden", 404: "404 Not Found",
          405: "405 Method Not Allowed", 413: "413 Payload Too Large", 429: "429 Too Many Requests", 500: "500 Internal Server Error"}
SEGURANCA = [("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer"), ("X-Frame-Options", "DENY"),
             ("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; "
                                         "connect-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'"),
             ("Permissions-Policy", "camera=(self), geolocation=(self), microphone=(self)")]


def _json_corpo(environ):
    try:
        tam = int(environ.get("CONTENT_LENGTH") or 0)
    except ValueError:
        tam = 0
    if tam > MAX_JSON:
        raise Erro("Pedido grande demais.", 413)
    raw = environ["wsgi.input"].read(tam) if tam > 0 else b""
    try:
        d = json.loads(raw.decode("utf-8")) if raw else {}
    except (ValueError, UnicodeDecodeError):
        raise Erro("Pedido inválido.")
    if not isinstance(d, dict):
        raise Erro("Pedido inválido.")
    return d


def _resp(start, status, corpo: bytes, tipo, extra=()):
    hs = [("Content-Type", tipo), ("Content-Length", str(len(corpo))), ("Cache-Control", "no-store"), *SEGURANCA, *extra]
    start(STATUS.get(status, f"{status} Erro"), hs)
    return [corpo]


def _json(start, obj, status=200, extra=()):
    return _resp(start, status, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", extra)


def _arquivo(start, caminho: Path, tipo, baixar=False):
    if not caminho.is_file():
        raise Erro("Arquivo não encontrado.", 404)
    tam = caminho.stat().st_size
    hs = [("Content-Type", tipo), ("Content-Length", str(tam)), ("Cache-Control", "private, max-age=3600"), *SEGURANCA]
    if baixar:
        hs.append(("Content-Disposition", "attachment"))
    start("200 OK", hs)

    def partes():
        with open(caminho, "rb") as f:
            while True:
                b = f.read(1024 * 1024)
                if not b:
                    return
                yield b
    return partes()


ESTATICOS = {"/": ("index.html", "text/html; charset=utf-8"), "/index.html": ("index.html", "text/html; charset=utf-8"),
             "/app.js": ("app.js", "application/javascript; charset=utf-8"), "/app.css": ("app.css", "text/css; charset=utf-8"),
             "/sw.js": ("sw.js", "application/javascript; charset=utf-8"),
             "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json"), "/icone.png": ("icone.png", "image/png"),
             "/logo-lateral.png": ("logo-lateral.png", "image/png"),
             **{f"/montserrat-{p}.woff2": (f"montserrat-{p}.woff2", "font/woff2") for p in (400, 600, 700, 800)}}


def application(environ, start_response):
    metodo = environ.get("REQUEST_METHOD", "GET")
    caminho = environ.get("PATH_INFO") or "/"
    q = {k: v[-1] for k, v in parse_qs(environ.get("QUERY_STRING") or "").items()}
    con = conectar()
    try:
        if caminho in ESTATICOS and metodo == "GET":
            nome, tipo = ESTATICOS[caminho]
            corpo = (ESTATICO / nome).read_bytes()
            extra = [("Service-Worker-Allowed", "/")] if nome == "sw.js" else []
            return _resp(start_response, 200, corpo, tipo, extra)
        if not caminho.startswith("/api/"):
            raise Erro("Página não encontrada.", 404)
        sub = caminho[5:].strip("/")
        # ---------------- ERP (chave)
        if sub.startswith("erp/"):
            if not erp_ok(con, environ):
                time.sleep(0.4)
                raise Erro("Chave do ERP inválida.", 401)
            if sub == "erp/ping":
                return _json(start_response, {"ok": True, "versao": VERSAO, "ultimo_sync": cfg(con, "ultimo_sync")})
            if sub == "erp/sincronizar" and metodo == "POST":
                return _json(start_response, erp_sincronizar(con, _json_corpo(environ)))
            if sub == "erp/novidades" and metodo == "GET":
                return _json(start_response, erp_novidades(con))
            if sub.startswith("erp/arquivo/") and metodo == "GET":
                return _arquivo(start_response, *erp_arquivo(con, sub.split("/")[2]), baixar=True)
            if sub == "erp/confirmar" and metodo == "POST":
                return _json(start_response, erp_confirmar(con, _json_corpo(environ)))
            raise Erro("Rota não encontrada.", 404)
        # ---------------- campo (login)
        if metodo != "GET" and environ.get("HTTP_X_CAMPO") != "1":
            raise Erro("Pedido não autorizado.", 403)
        if sub == "login" and metodo == "POST":
            corpo, cookies = login(con, environ, _json_corpo(environ))
            return _json(start_response, corpo, extra=cookies)
        if sub == "sair" and metodo == "POST":
            corpo, cookies = sair(con, environ)
            return _json(start_response, corpo, extra=cookies)
        u = usuario_da_sessao(con, environ)
        if not u:
            raise Erro("Entre de novo.", 401)
        if sub == "eu":
            return _json(start_response, {"nome": u["nome"], "login": u["login"], "trocar_senha": bool(u["trocar_senha"])})
        if sub == "senha" and metodo == "POST":
            return _json(start_response, trocar_senha(con, u, _json_corpo(environ)))
        if u["trocar_senha"]:
            raise Erro("Troque a senha provisória antes de continuar.", 403)
        if sub == "projetos":
            return _json(start_response, meus_projetos(con, u))
        if sub.startswith("projeto/") and metodo == "GET":
            return _json(start_response, projeto_detalhe(con, u, sub[len("projeto/"):]))
        if sub == "enviar" and metodo == "POST":
            return _json(start_response, enviar(con, u, environ, q))
        if sub == "concluir" and metodo == "POST":
            return _json(start_response, concluir(con, u, _json_corpo(environ)))
        if sub.startswith("foto/") and metodo == "GET":
            return _arquivo(start_response, *arquivo_campo(con, u, sub.split("/")[1]))
        if sub.startswith("apagar/") and metodo == "POST":
            return _json(start_response, apagar_meu(con, u, sub.split("/")[1]))
        raise Erro("Rota não encontrada.", 404)
    except Erro as e:
        return _json(start_response, {"erro": str(e)}, e.status)
    except Exception:                                    # erro inesperado: sem detalhe para fora
        import traceback
        traceback.print_exc()
        return _json(start_response, {"erro": "Erro no servidor. Tente de novo."}, 500)
    finally:
        con.close()


# ------------------------------------------------------------------ linha de comando
if __name__ == "__main__":
    import sys
    if len(sys.argv) > 1 and sys.argv[1] == "nova-chave":
        c = conectar()
        print("Chave do ERP (copie agora; ela não aparece de novo):")
        print(nova_chave_erp(c))
        c.close()
    else:
        print("Uso: python campo.py nova-chave   (gera a chave que o ERP usa para buscar as fotos)")
