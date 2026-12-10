"""Servidor local (somente neste computador): API JSON + arquivos do painel web.

Organização (desde 16/11/2026):
  server.py (este)   configurações, recepção HTTP (Handler: acesso, login, webhook, trava de envio repetido, máscara de
                     segredos), route() — que escolhe o assunto pelo endereço —, servidores e rotinas automáticas
  server_rotas.py    o que cada endereço faz (_rota_config, _rota_contas, _rota_banco, _rota_fiscal, _rota_estoque…),
                     continua disponível como server._rota_*"""
from __future__ import annotations

import hashlib
import json
import mimetypes
import re
import ssl
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlparse

from . import fiscal, acesso, acesso_sso, acesso_usuarios, config, db, modelo_mes, tables, trilha

VERSION = "4.0.0"    # manter igual a VERSAO_TELA em frontend/src/App.jsx
MAX_BODY = 80 * 1024 * 1024           # só para as rotas que recebem arquivo (ROTAS_ARQUIVO)
MAX_BODY_JSON = 25 * 1024 * 1024      # demais rotas: formulários e listas (auditoria 18/11/2026, B3)
MAX_BODY_WEBHOOK = 2 * 1024 * 1024
ROTAS_ARQUIVO = ("/api/importar/", "/api/banco/contas/", "/api/fiscal/recebidas/importar", "/api/fiscal/notas/importar", "/api/fiscal/config", "/api/estoque/nf/",
                 "/api/rh/documentos")
# cabeçalhos em toda resposta: o painel não pode ser aberto dentro de outro site (clique enganado em Emitir/Cancelar) e o
# navegador não "adivinha" tipo de arquivo (auditoria 18/11/2026, M1)
# 02/12/2026 (auditoria B5): CSP completa — script só do próprio sistema (sem script embutido nem de outro site; o OCR e o
# leitor de PDF usam WebAssembly e workers locais), nada carregado de fora, formulários e <base> só para o próprio endereço.
# style 'unsafe-inline': os gráficos do painel e as janelas de impressão montam estilo no próprio HTML.
# PORTAL UNIFICADO (8/12/2026): o portal (porta 8080) abre este sistema dentro de um quadro. Origens liberadas para isso:
# variavel de ambiente LUMERIS_PORTAL_ORIGINS (separadas por espaco). Sem ela: portal em localhost/127.0.0.1 porta 8080.
# Nenhum outro site consegue abrir o painel dentro de outro (a protecao contra clique enganado continua valendo).
import os as _os
PORTAL_FRAME = "'self' " + _os.environ.get("LUMERIS_PORTAL_ORIGINS", "http://localhost:8080 http://127.0.0.1:8080")
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' blob: data:; media-src 'self' blob:; "
       "object-src 'none'; base-uri 'self'; form-action 'self'; "
       "frame-ancestors " + PORTAL_FRAME)
CABECALHOS_SEGURANCA = {"Content-Security-Policy": CSP,
                        "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"}
# cabeçalhos que túneis e proxies (ngrok, cloudflared, nginx…) acrescentam: uma conexão "deste computador" com um deles
# veio, na verdade, de fora; não pode ganhar o acesso completo sem senha
PROXY_HEADERS = ("X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "Forwarded", "X-Real-IP", "CF-Connecting-IP",
                 "True-Client-IP", "X-Original-Forwarded-For", "Via")
WEBHOOK_RE = re.compile(r"^/api/fiscal/webhook/(nfse|nfe|recebimento)/?$")
# Envio repetido (clique duplo, reenvio do navegador): o mesmo POST (mesmo aparelho, papel, rota e dados) em menos de
# ENVIO_JANELA segundos é ignorado. Ficam de fora as rotas que só consultam ou que já tratam a repetição sozinhas.
ENVIO_JANELA = 10
ENVIO_ISENTOS = ("login", "logout", "fiscal/validar", "estoque/nf/ler", "backup", "importar", "contas/baixar", "contas/baixar-lote",
                 "fiscal/recebidas/distribuir", "fiscal/config/testar", "estoque/nf/fila")
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _registrar_erro(e, detalhe=True):
    """Mostra o erro na janela preta com um código curto, que é o que vai para a tela."""
    import secrets
    cod = secrets.token_hex(3).upper()
    print(f"[erro {cod}] {type(e).__name__}: {e}", flush=True)
    if detalhe:
        traceback.print_exc()
    return cod


class ApiError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


def _id_da_rota(parte, msg="Rota não encontrada."):
    """Número (id ou código) que vem no endereço. Texto no lugar do número é endereço inexistente (404), não erro interno."""
    try:
        return int(parte)
    except (TypeError, ValueError):
        raise ApiError(msg, 404)


def _sem_infinito(nome):
    """JSON com Infinity/NaN (fora do padrão, mas o Python aceita): recusado (auditoria 19/11/2026, M1)."""
    raise json.JSONDecodeError(f"valor {nome} não é número", nome, 0)


def _json_default(o):
    return str(o)


class Handler(BaseHTTPRequestHandler):
    server_version = "LumerisFinanceiro"         # sem versão do sistema nem do Python no cabeçalho (auditoria 02/12/2026, R3)
    sys_version = ""
    protocol_version = "HTTP/1.1"

    # ---- util
    def log_message(self, fmt, *args):  # silencioso
        pass

    def setup(self):
        if isinstance(self.request, ssl.SSLSocket):      # HTTPS da rede: o aperto de mão TLS acontece aqui, na thread da conexão
            self.request.settimeout(20)
            self.request.do_handshake()
        super().setup()

    def _cookie(self, valor, idade):
        seguro = "; Secure" if getattr(self.server, "https", False) else ""
        return f"{acesso.COOKIE}={valor}; HttpOnly; SameSite=Strict; Path=/; Max-Age={idade}{seguro}"

    def _send(self, status, body: bytes, ctype="application/json; charset=utf-8", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in CABECALHOS_SEGURANCA.items():
            self.send_header(k, v)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, status=200):
        self._send(status, json.dumps(obj, ensure_ascii=False, default=_json_default).encode("utf-8"))

    def _bruto(self, limite=MAX_BODY):
        n = int(self.headers.get("Content-Length") or 0)
        if n > limite:
            self.close_connection = True         # o resto do corpo não é lido: fecha a conexão
            raise ApiError("Arquivo grande demais.", 413)
        return self.rfile.read(n) if n else b""

    def _body(self, limite=MAX_BODY):
        raw = self._bruto(limite)
        return json.loads(raw.decode("utf-8"), parse_constant=_sem_infinito) if raw else {}

    def _por_proxy(self):
        return any(self.headers.get(h) for h in PROXY_HEADERS)

    def _local(self):
        """Este computador de verdade: endereço local E sem marca de túnel/proxy."""
        return self.client_address[0] in acesso.LOCAIS and not self._por_proxy()

    def _host_ok(self):
        """Só aceita o endereço deste computador (evita sites de fora chamando a API) e Origin igual ao Host."""
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]").lower()
        nomes = {"localhost", "127.0.0.1", "::1"}
        if acesso.rede_ativa():
            nomes |= set(acesso.ips_locais())
        if host not in nomes:
            return False
        if not self._local() and not acesso.rede_ativa():
            return False
        origin = self.headers.get("Origin")
        if origin:
            o = (urlparse(origin).hostname or "").lower()
            if o != host and not (self._local() and o in ("localhost", "127.0.0.1", "::1")):
                return False
        return True

    # ---- despacho
    def _dispatch(self, method):
        try:
            caminho = unquote(urlparse(self.path).path)
            webhook = method == "POST" and WEBHOOK_RE.match(caminho)
            # lê o corpo sempre (mesmo em erro), senão o resto da requisição contamina a próxima na mesma conexão
            if webhook:                              # aviso do provedor fiscal: só vale com o segredo da integração
                # corpo bruto, sem interpretar: é conferido antes e é a base da chave contra aviso repetido
                return self._webhook(webhook.group(1), self._bruto(MAX_BODY_WEBHOOK))
            limite = MAX_BODY if caminho.startswith(ROTAS_ARQUIVO) else MAX_BODY_JSON
            body = self._body(limite) if method in ("POST", "PUT") else {}
            if self.client_address[0] in acesso.LOCAIS and self._por_proxy():
                # veio de fora por um túnel/proxy apontado para esta porta: só o webhook passa (acima); o resto, nada
                return self._json({"erro": "Acesso pela internet bloqueado: só o aviso (webhook) dos provedores fiscais é aceito."}, 403)
            if not self._host_ok():
                return self._send(403, b"Acesso negado")
            u = urlparse(self.path)
            path, q = unquote(u.path), {k: v[-1] for k, v in parse_qs(u.query).items()}
            if path.startswith("/api/"):
                # chamada disparada por outro site (ex.: <img src=".../api/..."> numa página aberta no navegador): o navegador
                # marca Sec-Fetch-Site; só vale a própria tela ("same-origin") ou o endereço digitado ("none") (auditoria M3)
                if (self.headers.get("Sec-Fetch-Site") or "same-origin") not in ("same-origin", "none"):
                    raise ApiError("Requisição não autorizada.", 403)
                if method != "GET" and self.headers.get("X-Lumeris") != "1":
                    raise ApiError("Requisição não autorizada.", 403)
                con = db.connect()
                try:
                    sub = path[5:].strip("/")
                    usuario = None                           # login de cada pessoa (acesso_usuarios.py)
                    local = self._local()
                    # 27/11/2026: login para todos, também no computador principal (o administrador tem usuário, senha e
                    # código do celular). As senhas gerais de operador e master foram desligadas.
                    if sub == "login" and method == "POST":
                        if acesso_sso.ativo():
                            raise ApiError("Entre pelo portal do Lumeris ERP (login único).", 403)
                        return self._login(con, body, local)
                    if sub.startswith("acesso/admin/") and method == "POST":
                        # primeira configuração do administrador: só na tela do próprio computador e só se ainda não existe
                        if not local or acesso_sso.ativo() or acesso_usuarios.admin_configurado(con):
                            raise ApiError("O administrador só é configurado na tela do próprio servidor, quando ainda não existe.", 403)
                        return self._configurar_admin(con, sub, body)
                    s = acesso.sessao(con, self.headers.get("Cookie"))
                    papel = s["papel"] if s else None
                    if papel != "usuario":                   # sessão antiga de senha geral (operador/master): não vale mais
                        papel = None
                    else:                                    # desligado, bloqueado ou removido: a sessão não vale mais
                        usuario = acesso_usuarios.usuario_valido(con, s["usuario_id"])
                        if not usuario:
                            papel = None
                        elif usuario["tipo"] == "admin":
                            papel = "admin"
                    sso = False
                    if not papel:                            # login único (Aplicação 3): cookie do ERP oficial, mesma chave (acesso_sso.py)
                        usuario = acesso_sso.usuario_do_cookie(self.headers.get("Cookie"))
                        if usuario:
                            papel, sso = "usuario", True
                    if sub == "sessao":
                        return self._json(_sessao_tela(papel, usuario, local,
                                                       local and not papel and not acesso_sso.ativo() and not acesso_usuarios.admin_configurado(con)))
                    if sub == "logout":
                        acesso.logout(con, self.headers.get("Cookie"))
                        return self._send(200, b'{"ok": true}', extra={"Set-Cookie": self._cookie("", 0)})
                    if not papel:
                        if sub == "ping" and method == "GET":    # "o sistema está no ar?" (INICIAR.bat): só nome e versão
                            # pela rede, sem login, não diz a versão (auditoria 02/12/2026, 2ª rodada, R3)
                            return self._json({"ok": True, "app": "lumeris-financeiro", **({"versao": VERSION} if local else {})})
                        raise ApiError("Entre com o seu usuário e senha para continuar.", 401)
                    if sso and sub == "acesso/minha-senha":
                        raise ApiError("Neste modo a senha é trocada no ERP oficial (portal).", 403)
                    if sub == "acesso/minha-senha" and method == "POST":
                        return self._minha_senha(con, usuario, body, s["token_hash"])
                    if usuario["trocar_senha"] and sub not in ("ping", "meta"):
                        raise ApiError("Troque a senha provisória antes de continuar.", 403)
                    if papel != "admin" and not _usuario_pode(usuario, method, sub, body, con):
                        if usuario["tipo"] == "operacional" and usuario.get("abas_ver") \
                                and acesso_usuarios.pode_operacional(usuario["abas"], method, sub, body, con):
                            raise ApiError("O seu acesso a esta tela é só para ver: peça a quem libera os acessos para mudar.", 403)
                        raise ApiError("Acesso restrito: esta tela não foi liberada para o seu usuário.", 403)
                    if usuario["tipo"] == "operacional" and not acesso_usuarios.projeto_dre_ok(usuario["abas"], sub, q):
                        raise ApiError("Acesso restrito: esta tela não foi liberada para o seu usuário.", 403)
                    quem_rotulo = acesso_usuarios.rotulo(usuario)
                    papel_rota = acesso_usuarios.papel_rotas(usuario)
                    chave_envio = None
                    if method == "POST" and not _envio_isento(sub):
                        chave_envio = hashlib.sha256(f"{self.client_address[0]}|{quem_rotulo}|{sub}|"
                                                     f"{json.dumps(body, sort_keys=True, ensure_ascii=False, default=str)}".encode("utf-8")).hexdigest()
                        if not _registrar_envio(con, chave_envio, sub):
                            raise ApiError("Este envio é igual a outro feito há poucos segundos e foi ignorado para não gravar em dobro. "
                                           "Se foi de propósito, aguarde alguns segundos e envie de novo.", 409)
                    quem = trilha.QUEM.set((quem_rotulo, self.client_address[0]))     # para a trilha de alterações (A1)
                    autor = trilha.AUTOR.set(usuario["nome"] if usuario else None)    # "quem fez" sem digitar (L2)
                    # 8/12/2026: com nível, equipe do gestor de área e funções especiais (quadro de acessos)
                    login = trilha.USUARIO.set(acesso_usuarios.contexto(con, usuario) if usuario else None)
                    try:
                        res = route(method, path[5:], q, body, con, papel_rota)
                    except Exception:
                        if chave_envio:                  # não gravou: a pessoa pode corrigir e mandar de novo na hora
                            _esquecer_envio(con, chave_envio)
                        raise
                    finally:
                        trilha.USUARIO.reset(login)
                        trilha.AUTOR.reset(autor)
                        trilha.QUEM.reset(quem)
                    if papel != "admin":                 # segredos (webhook) só aparecem inteiros no computador principal
                        res = _mascarar_segredos(res)
                    if not isinstance(res, tuple):       # arquivos baixados (bytes) passam direto
                        res = _sem_caminhos(res)
                    if usuario:
                        res = acesso_usuarios.filtrar_resposta(usuario, sub, res)
                    elif papel == "operador":
                        res = _filtrar_operador(sub, res)
                    elif papel == "master" and sub == "meta" and isinstance(res, dict):
                        res = {**res, "papel": "master"}
                finally:
                    con.close()
                if isinstance(res, tuple):          # (bytes, content-type, filename)
                    data, ctype, fname = res
                    return self._send(200, data, ctype, {
                        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(fname)}"})     # espaço/acento codificados
                return self._json(res)
            return self._static(path)
        except ApiError as e:
            self._json({"erro": str(e)}, e.status)
        except db.IntegrityError as e:
            cod = _registrar_erro(e, detalhe=False)
            self._json({"erro": f"Registro duplicado ou inválido: já existe um igual ou falta um campo obrigatório (código {cod})."}, 409)
        except json.JSONDecodeError:
            self._json({"erro": "Dados inválidos."}, 400)
        except Exception as e:  # noqa
            # o detalhe técnico (caminhos, nomes de tabela, trecho do código) fica só na janela preta, com o mesmo código
            cod = _registrar_erro(e)
            self._json({"erro": f"Erro interno (código {cod}). Os detalhes ficaram na janela preta do sistema."}, 500)

    def _login(self, con, body, local=False):
        """Entrada com usuário e senha (todos, inclusive no computador principal). Administrador: também o código do app
        do celular (a 1ª resposta pede o código; nada é gravado até ele chegar)."""
        ip = self.client_address[0]
        espera = acesso.bloqueio(ip)
        if espera:                                   # muitas senhas erradas neste aparelho: nem confere a senha
            raise ApiError(f"Muitas tentativas erradas. Tente de novo em {max((espera + 59) // 60, 1)} minuto(s).", 429)
        if not str(body.get("usuario") or "").strip():
            raise ApiError("Informe o seu usuário. A senha geral foi desligada: peça o seu login ao administrador ou ao master.", 401)
        try:
            ok = acesso_usuarios.login(con, body.get("usuario"), body.get("senha"), ip, body.get("codigo"), local,
                                       sem_codigo=_modo_dev(local))
        except acesso_usuarios.Bloqueado as e:
            acesso.registrar_erro(ip)
            raise ApiError(str(e), 403)
        if ok == acesso_usuarios.PRECISA_CODIGO:
            return self._json({"precisa_codigo": True})
        if not ok:
            acesso.registrar_erro(ip)
            time.sleep(1.0)                          # freia tentativas de adivinhar a senha
            raise ApiError("Usuário, senha ou código incorretos." if body.get("codigo") else "Usuário ou senha incorretos.", 401)
        acesso.registrar_acerto(ip)
        token, _u = ok
        return self._send(200, json.dumps({"ok": True, "papel": "usuario"}).encode("utf-8"), extra={
            "Set-Cookie": self._cookie(token, acesso.DIAS_SESSAO * 86400)})

    def _configurar_admin(self, con, sub, body):
        """Primeira configuração do administrador (tela do próprio computador): iniciar (senha) e confirmar (código)."""
        try:
            if sub == "acesso/admin/iniciar" and _modo_dev(True):
                token, _u = acesso_usuarios.configurar_admin_sem_celular(con, body, self.client_address[0])
                return self._send(200, b'{"ok": true, "pronto": true}', extra={"Set-Cookie": self._cookie(token, acesso.DIAS_SESSAO * 86400)})
            if sub == "acesso/admin/iniciar":
                return self._json(acesso_usuarios.iniciar_admin(con, body))
            if sub == "acesso/admin/confirmar":
                token, _u = acesso_usuarios.confirmar_admin(con, body, self.client_address[0])
                return self._send(200, b'{"ok": true}', extra={"Set-Cookie": self._cookie(token, acesso.DIAS_SESSAO * 86400)})
        except PermissionError as e:
            raise ApiError(str(e), 403)
        except ValueError as e:
            time.sleep(0.5)
            raise ApiError(str(e))
        raise ApiError("Rota não encontrada.", 404)

    def _minha_senha(self, con, usuario, body, token_hash):
        quem = trilha.QUEM.set((acesso_usuarios.rotulo(usuario), self.client_address[0]))
        try:
            return self._json(acesso_usuarios.trocar_senha(con, usuario["id"], body.get("atual"), body.get("nova"), token_hash))
        except ValueError as e:
            time.sleep(1.0)                          # freia quem tenta adivinhar a senha atual numa sessão esquecida aberta
            raise ApiError(str(e))
        finally:
            trilha.QUEM.reset(quem)

    def _webhook(self, servico, bruto):
        q = {k: v[-1] for k, v in parse_qs(urlparse(self.path).query).items()}
        con = db.connect()
        try:
            # segredo de preferência no cabeçalho (não fica nos registros de túnel/proxy); ?s= continua para provedores que
            # só aceitam configurar o endereço (auditoria 19/11/2026, B1)
            seg = self.headers.get("X-Lumeris-Segredo") or q.get("s")
            r = fiscal.registrar_webhook(con, servico, seg, bruto, dict(self.headers.items()))
        except (json.JSONDecodeError, UnicodeDecodeError):
            return self._json({"erro": "Dados inválidos."}, 400)
        except ValueError as e:
            return self._json({"erro": str(e)}, 403)
        finally:
            con.close()
        return self._json(r)

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def _static(self, path):
        root = config.WEB_DIR.resolve()
        rel = path.lstrip("/") or "index.html"
        f = (root / rel).resolve()
        if root not in f.parents and f != root or not f.is_file():
            f = root / "index.html"        # rotas do painel (SPA)
        if not f.is_file():
            return self._send(404, "Painel web não encontrado (pasta 'web').".encode("utf-8"), "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(str(f))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        self._send(200, f.read_bytes(), ctype)


# ====================================================================== rotas
def _envio_isento(sub):
    return (any(sub == p or sub.startswith(p + "/") for p in ENVIO_ISENTOS)
            or (sub.startswith("banco/contas/") and sub.endswith("/importar")))


def _registrar_envio(con, chave, rota):
    """Grava o envio. Se o mesmo chegou há menos de ENVIO_JANELA segundos, não afeta linha (upsert com WHERE): repetido."""
    import datetime as _dt
    agora = _dt.datetime.now()
    with db.WRITE_LOCK:
        if con.in_transaction:
            con.commit()
        n = con.execute("INSERT INTO envios (chave, rota, criado) VALUES (?,?,?) ON CONFLICT(chave) DO UPDATE SET criado=excluded.criado "
                        "WHERE envios.criado < ?", (chave, rota, agora.isoformat(timespec="milliseconds"),
                                                     (agora - _dt.timedelta(seconds=ENVIO_JANELA)).isoformat(timespec="milliseconds"))).rowcount
        con.execute("DELETE FROM envios WHERE criado < ?", ((agora - _dt.timedelta(days=1)).isoformat(timespec="milliseconds"),))
        con.commit()
    return n == 1


def _esquecer_envio(con, chave):
    try:
        with db.WRITE_LOCK:
            con.rollback()
            con.execute("DELETE FROM envios WHERE chave=?", (chave,))
            con.commit()
    except db.Error:
        pass


SEGREDOS = ("webhook_segredo",)


def _mascarar_segredos(res):
    """Troca o valor dos segredos por •••• + os 4 últimos caracteres, em qualquer ponto da resposta."""
    if isinstance(res, dict):
        return {k: (("••••" + str(v)[-4:]) if (k in SEGREDOS and v) else _mascarar_segredos(v)) for k, v in res.items()}
    if isinstance(res, list):
        return [_mascarar_segredos(x) for x in res]
    return res


CAMPOS_CAMINHO = ("xml_path", "pdf_path", "pfx_path")
_CAMINHO_DISCO = re.compile(r"^([A-Za-z]:[\\/]|\\\\|/(Users|home|mnt|var|srv|opt)/)")


def _sem_caminhos(res):
    """Auditoria 02/12/2026 (B1): caminho do computador (usuário do Windows, pastas do Drive) não sai para a tela.
    xml_path/pdf_path/pfx_path viram só "tem / não tem" (a tela só usa isso); "arquivo" com caminho vira o nome."""
    if isinstance(res, dict):
        out = {}
        for k, v in res.items():
            if k in CAMPOS_CAMINHO:
                out[k] = bool(v)
            elif k == "arquivo" and isinstance(v, str) and _CAMINHO_DISCO.match(v):
                out[k] = re.split(r"[\\/]", v)[-1]
            else:
                out[k] = _sem_caminhos(v)
        return out
    if isinstance(res, list):
        return [_sem_caminhos(x) for x in res]
    return res


def _filtrar_operador(sub, res):
    """O operador (acesso pela rede) não vê dados financeiros nem de RH, mesmo nas rotas que pode usar."""
    if sub == "meta" and isinstance(res, dict):
        p = res.get("params") or {}
        return {"plano": [], "empresas": [], "categorias": [], "subcategorias": [], "categoria_codigo": {}, "versao": res.get("versao"),
                "params": {"ano": p.get("ano"), "mes_fechamento": p.get("mes_fechamento")}, "banco": "", "pasta_backup": "",
                "papel": "operador"}
    if (sub == "estoque/nf/ler" or sub.startswith("estoque/nf/fila/")) and isinstance(res, dict):
        res["contas"] = []                       # contas a pagar são do financeiro
        if isinstance(res.get("conta_auto"), dict):          # o operador só vê o que vai acontecer, sem valores
            res["conta_auto"] = {"modo": res["conta_auto"].get("modo"), "texto": res["conta_auto"].get("texto")}
    if sub == "pessoas/presenca" and isinstance(res, dict):
        res["funcionarios"] = [{k: v for k, v in f.items() if k not in acesso.CAMPOS_RH} for f in res.get("funcionarios", [])]
    return res


def _modo_dev(local) -> bool:
    """Modo desenvolvimento (7/12/2026): administrador sem o código do celular. Só vale neste computador, com o acesso pela
    rede desligado e sem PostgreSQL (config.modo_desenvolvimento). A senha continua obrigatória."""
    return bool(local) and config.modo_desenvolvimento() and not acesso.rede_ativa()


def _sessao_tela(papel, usuario, local=False, criar_admin=False):
    r = {"papel": papel, "local": bool(local), "criar_admin": bool(criar_admin)}
    if usuario:
        r["usuario"] = {"nome": usuario["nome"], "usuario": usuario["usuario"], "tipo": usuario["tipo"], "abas": usuario["abas"],
                        "abas_ver": usuario.get("abas_ver") or [], "funcoes": usuario.get("funcoes") or [],
                        "nivel": acesso_usuarios.nivel(usuario), "trocar_senha": bool(usuario["trocar_senha"])}
    return r


def _usuario_pode(usuario, method, sub, body, con):
    """Login de funcionário: o master usa tudo que a senha master usa, mais a liberação dos operacionais; o operacional
    só as rotas das abas liberadas (acesso_usuarios.pode_operacional)."""
    if usuario["tipo"] == "master":
        return acesso.master_pode(method, sub) or sub in ("acesso/usuarios", "acesso/perfis") \
            or sub.startswith("acesso/usuarios/") or sub.startswith("acesso/perfis/")
    return acesso_usuarios.pode_operacional(usuario["abas"], method, sub, body, con, usuario.get("abas_ver"))


def _rota_acesso_usuarios(method, parts, body, con, papel):
    """/api/acesso/usuarios: liberação de abas por funcionário. Chega aqui o computador principal e o usuário master
    (que não cria nem altera outro master)."""
    admin = papel == "admin"
    try:
        if len(parts) == 2:
            if method == "GET":
                return acesso_usuarios.listar(con)
            if method == "POST":
                return acesso_usuarios.criar(con, body, admin)
        elif len(parts) in (3, 4):
            uid = _id_da_rota(parts[2], "Usuário não encontrado.")
            if len(parts) == 4 and parts[3] == "senha" and method == "POST":
                return acesso_usuarios.nova_senha(con, uid, admin)
            if len(parts) == 3 and method == "PUT":
                return acesso_usuarios.alterar(con, uid, body, admin)
            if len(parts) == 3 and method == "DELETE":
                return acesso_usuarios.remover(con, uid, admin)
    except PermissionError as e:
        raise ApiError(str(e), 403)
    except LookupError as e:
        raise ApiError(str(e), 404)
    except ValueError as e:
        raise ApiError(str(e))
    raise ApiError("Rota não encontrada.", 404)


def route(method, path, q, body, con, papel="admin"):
    parts = [x for x in path.split("/") if x]
    if not parts:
        raise ApiError("Rota inválida.", 404)
    head = parts[0]
    if head != "ping" and method != "GET":
        # virada do mês: abre Custos fixos / variáveis com o modelo (1x por mês). Só em gravação (que exige o cabeçalho do
        # sistema): leitura nunca grava, nem quando um site de fora aciona um endereço daqui. Também roda ao iniciar e a
        # cada 10 minutos (start_mes_thread).
        modelo_mes.garantir_mes_atual(con)

    if head in ("ping", "params", "dados-mensais", "meta"):
        return _rota_config(method, head, q, body, con)

    if head == "relatorio":
        return _rota_relatorio(method, q, body, con)

    if head == "trilha":                         # trilha de alterações (auditoria 19/11/2026, A1)
        return _rota_trilha(method, q, con)

    if head == "contas":
        return _rota_contas(method, head, parts, body, con)

    if head == "acesso":
        if len(parts) > 1 and parts[1] == "usuarios":     # computador principal e usuário master (liberação por funcionário)
            if papel not in ("admin", "master"):
                raise ApiError("Acesso restrito.", 403)
            return _rota_acesso_usuarios(method, parts, body, con, papel)
        if len(parts) > 1 and parts[1] == "perfis":       # modelos prontos do quadro de acessos (8/12/2026)
            if papel not in ("admin", "master"):
                raise ApiError("Acesso restrito.", 403)
            try:
                if len(parts) == 2 and method == "GET":
                    return {"perfis": acesso_usuarios.perfis(con)}
                if len(parts) == 2 and method == "POST":
                    return acesso_usuarios.salvar_perfil(con, body or {})
                if len(parts) == 3:
                    pid = _id_da_rota(parts[2], "Modelo não encontrado.")
                    if method == "PUT":
                        return acesso_usuarios.salvar_perfil(con, body or {}, pid)
                    if method == "DELETE":
                        return acesso_usuarios.excluir_perfil(con, pid)
            except LookupError as e:
                raise ApiError(str(e), 404)
            except ValueError as e:
                raise ApiError(str(e))
            raise ApiError("Rota não encontrada.", 404)
        if papel != "admin":                     # senhas gerais e liga/desliga: só neste computador
            raise ApiError("A configuração do acesso pela rede só pode ser alterada no computador principal.", 403)
        return _rota_acesso(method, body, con)

    if head == "fiscal":
        if len(parts) > 1 and parts[1] == "conferir-claude" and papel != "admin":
            raise ApiError("A conferência com o Claude só funciona no computador principal do sistema.", 403)
        try:
            return _rota_fiscal(method, parts, q, body, con, papel)
        except fiscal.NaoEncontrado as e:
            raise ApiError(str(e), 404)
        except ValueError as e:
            raise ApiError(str(e))


    if head == "pessoas":
        try:
            return _rota_pessoas(method, parts, q, body, con)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "entrega":                        # entrega técnica do projeto (bloco Estoque, 19/11/2026)
        try:
            return _rota_entrega(method, parts, q, body, con, papel)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "rh":                             # gestão de pessoas: documentos, férias, EPI, indicadores… (18/11/2026)
        try:
            return _rota_rh(method, parts, q, body, con)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "estoque":
        try:
            return _rota_estoque(method, parts, q, body, con, papel)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "agenda":
        try:
            return _rota_agenda(method, parts, q, body, con)
        except PermissionError as e:
            raise ApiError(str(e), 403)
        except ValueError as e:
            raise ApiError(str(e))

    if head in ("crm", "obras", "avisos"):       # ERP único (7/12/2026): CRM, venda -> Financeiro, obras, protocolos, avisos
        from . import vendas_crm
        try:
            return vendas_crm.rota(method, parts, q, body, con, papel)
        except PermissionError as e:
            raise ApiError(str(e), 403)
        except LookupError as e:
            raise ApiError(str(e), 404)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "precificacao":                   # orçamentos de instalação (24/11/2026); operador não chega aqui
        try:
            return _rota_precificacao(method, parts, q, body, con)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "consulta" and len(parts) == 3 and parts[1] in ("cep", "cnpj"):   # CEP/CNPJ para preencher cadastros (26/11/2026)
        from . import consulta
        try:
            return (consulta.cep if parts[1] == "cep" else consulta.cnpj)(parts[2])
        except consulta.ConsultaErro as e:
            raise ApiError(str(e), 404)

    if head == "controller":                     # Relatórios › Análise Controller (30/11/2026): só o administrador
        if papel != "admin":
            raise ApiError("A Análise Controller só pode ser usada pelo administrador.", 403)
        from . import controller_claude
        try:
            return controller_claude.rota(method, parts, q, body, con)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "campo":                          # app de campo da entrega técnica (2/12/2026): só admin e master
        from . import campo_app
        try:
            return campo_app.rota(method, parts, q, body, con, papel)
        except PermissionError as e:
            raise ApiError(str(e), 403)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "comercial" and ((len(parts) == 2 and parts[1] in ("orcado", "metas")) or (2 <= len(parts) <= 4 and parts[1] == "regras")):
        # Orçado × Realizado (1º/12/2026) e Configurações com as regras com vigência (2/12/2026)
        from . import comercial_metas
        try:
            return comercial_metas.rota(method, parts, q, body, con, papel)
        except PermissionError as e:
            raise ApiError(str(e), 403)
        except ValueError as e:
            raise ApiError(str(e))

    if head in ("planejamento", "comercial", "dre-contabil") and method == "GET":   # relatórios de entrega mensal (26/11/2026)
        from . import relatorios_mensais
        try:
            return relatorios_mensais.rota(head, q, con)
        except ValueError as e:
            raise ApiError(str(e))

    if head == "forma-pagamento" and len(parts) == 3:
        return _rota_contas(method, head, parts, body, con)

    if head in ("resumo", "dre", "kpis", "projeto-dre", "fluxo") or (head == "painel" and parts[1:] == ["composicao"]):
        return _rota_indicadores(method, head, parts, q, body, con)

    if (head == "plano" and method == "PUT" and len(parts) == 2) or (head == "empresas" and method == "PUT") \
            or head in ("categorias", "depara"):
        return _rota_cadastros(method, head, parts, body, con)

    if head == "conciliacao":
        return _rota_conciliacao(method, parts, con)

    # ---------------- bloco Banco (contas financeiras, extrato permanente, conciliação, extrato, fluxo)
    if head == "banco":
        sub = parts[1] if len(parts) > 1 else ""
        try:
            return _rota_banco(method, parts, sub, q, body, con)
        except ValueError as e:
            raise ApiError(str(e))

    # precisa vir ANTES das tabelas editáveis: "custos" também é uma tabela
    if head == "custos" and len(parts) == 2 and parts[1] == "preparar-mes" and method in ("GET", "POST"):
        return _rota_preparar_mes(method, q, body, con)

    if head in ("export", "backup") or (head == "importar" and method == "POST"):
        return _rota_arquivos(method, head, parts, q, body, con)

    if head in tables.TABLES:                    # tabelas editáveis: sempre por último
        return _rota_tabelas(method, head, parts, body, con)

    raise ApiError("Rota não encontrada.", 404)


# ====================================================================== execução
class QuietServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    https = False


class HttpsServer(QuietServer):
    """Acesso pela rede: só HTTPS (tudo cifrado no Wi-Fi)."""
    https = True

    def __init__(self, addr, handler, ctx):
        super().__init__(addr, handler)
        self.socket = ctx.wrap_socket(self.socket, server_side=True, do_handshake_on_connect=False)

    def handle_error(self, request, client_address):      # aparelho que recusou o certificado, conexão caída…
        pass


EM_REDE = {"ativo": False}


def porta_rede():
    c = config.settings()
    return int(c.get("porta_rede") or int(c["porta"]) + 1)


def make_server(port):
    """Este computador: HTTP só em 127.0.0.1 (nunca exposto no Wi-Fi)."""
    EM_REDE["ativo"] = False
    return QuietServer(("127.0.0.1", port), Handler)


def make_server_rede():
    """Acesso pela rede ligado: HTTPS em todas as interfaces, numa porta própria, com o certificado deste computador.
    Se o HTTPS não subir, a rede fica desligada (nunca volta para HTTP aberto)."""
    if not acesso.rede_ativa():
        return None, None
    from . import tls
    meta = tls.garantir(["127.0.0.1", *acesso.ips_locais()])
    srv = HttpsServer(("0.0.0.0", porta_rede()), Handler, tls.contexto())
    EM_REDE["ativo"] = True
    return srv, meta


def start_fiscal_thread(stop: threading.Event, intervalo=600):
    """Recebimento automático: a cada 10 min verifica as empresas com a integração de recebimento "SEFAZ" ativa e consulta
    as que já podem (a própria distribuição respeita a espera de 1 hora exigida pela SEFAZ)."""
    def loop():
        # 1ª busca 1 minuto depois de abrir (antes: só depois de 10 min); a regra de 1 hora da SEFAZ é respeitada lá dentro
        espera = min(60, intervalo)
        while not stop.wait(espera):
            espera = intervalo
            try:
                con = db.connect()
                try:
                    for i in fiscal.integracoes(con):
                        if i["servico"] == "recebimento" and i["provedor"] == "sefaz" and i["ativo"]:
                            try:
                                fiscal.distribuir(con, i["empresa"])
                            except ValueError as e:
                                fiscal.evento(con, None, None, "erro", f'{i["empresa"]}: recebimento automático: {e}')
                finally:
                    con.close()
            except Exception:
                traceback.print_exc()

    t = threading.Thread(target=loop, daemon=True)
    t.start()
    return t


def start_mes_thread(stop: threading.Event, intervalo=600):
    """Virada do mês sem depender de alguém abrir uma tela: roda já e depois a cada 10 minutos (barato: 1x por mês grava)."""
    def loop():
        while True:
            try:
                con = db.connect()
                try:
                    modelo_mes.garantir_mes_atual(con)
                finally:
                    con.close()
            except Exception:
                traceback.print_exc()
            if stop.wait(intervalo):
                return

    t = threading.Thread(target=loop, daemon=True)
    t.start()
    return t


def start_backup_thread(stop: threading.Event):
    """Cópia de segurança automática: a cada 15 min, se o banco mudou."""
    last = {"m": None}

    def loop():
        while not stop.wait(900):
            try:
                p = config.db_path()
                m = p.stat().st_mtime if p.exists() else None
                if m and m != last["m"]:
                    con = db.connect()
                    try:
                        db.make_backup(con, "auto")
                    finally:
                        con.close()
                    last["m"] = m
            except Exception:
                traceback.print_exc()

    t = threading.Thread(target=loop, daemon=True)
    t.start()
    return t


# o que cada endereço faz: fica em server_rotas.py (continua disponível como server._rota_*). Importado no FIM de
# propósito: as rotas usam ApiError, VERSION etc. definidos acima.
from .server_rotas import (  # noqa: E402,F401
    _ano_visao, _rota_acesso, _rota_agenda, _rota_arquivos, _rota_banco, _rota_cadastros, _rota_conciliacao, _rota_config,
    _rota_contas, _rota_entrega, _rota_estoque, _rota_fiscal, _rota_indicadores, _rota_pessoas, _rota_precificacao, _rota_preparar_mes, _rota_relatorio, _rota_rh,
    _rota_tabelas, _rota_trilha, _trava_operador_estoque)
