"""Ligação com o app de campo da entrega técnica (2/12/2026). O app roda neste computador (publicado para os celulares
pelo Tailscale Funnel) ou num servidor; o ERP continua sem nada aberto para fora: é ele que CHAMA o app, com a chave
secreta. "Endereço do app" = onde o ERP chama (http://127.0.0.1:8790 quando é o mesmo computador); "link da equipe" =
o https que os celulares abrem, só para mostrar e copiar.

A cada 5 minutos (e no botão "Buscar agora"):
1. manda ao app as pessoas de campo (funcionário do RH ou terceirizado), os projetos abertos para entrega e quem vê qual.
   Vai só código, cliente, cidade e endereço — nenhum valor. Senha nova vai só como hash; a pessoa troca no 1º acesso.
2. baixa as fotos e os vídeos novos e confere o SHA-256 de cada um;
   foto → entra na seção da entrega técnica do projeto (dados/entregas/<tab>_<id>, nome gerado aqui);
   vídeo → pasta do projeto no Drive ("Vídeos da entrega técnica"), ou dados/entregas/<tab>_<id>/videos sem pasta escolhida.
3. recebe o aviso de "Concluir" (só aviso: a conclusão do projeto e o mês da DRE continuam com o financeiro);
4. confirma o recebimento; o app apaga a cópia dele 7 dias depois.

Projeto aberto = alguém de campo liberado nele e entrega técnica ainda não gerada. Gerou o PDF: o projeto sai do app.
Só o administrador e o master mexem aqui (o operacional não chega a estas rotas: acesso_usuarios)."""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import secrets
import ssl
import threading
import traceback
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from urllib.parse import urlparse

from . import db, trilha

INTERVALO = 300
MAX_VIDEO = 310 * 1024 * 1024
MAX_FOTO = 16 * 1024 * 1024
TABS = ("instalacao", "manutencao")
LOGIN_RE = re.compile(r"[a-z0-9._-]{3,40}")
_SYNC = threading.Lock()
_ACORDAR = threading.Event()          # pessoa, senha ou projetos mudaram: a tarefa automática manda ao app na hora


# ------------------------------------------------------------------ senha (mesmo formato do app: scrypt$sal$hash)
def hash_senha(senha: str) -> str:
    sal = secrets.token_bytes(16)
    h = hashlib.scrypt(senha.encode("utf-8"), salt=sal, n=2 ** 14, r=8, p=1, dklen=32)
    return f"scrypt${sal.hex()}${h.hex()}"


# ------------------------------------------------------------------ configuração da ligação
def _cfg(con) -> dict:
    r = con.execute("SELECT * FROM campo_config WHERE id=1").fetchone()
    return dict(r) if r else {"id": 1, "url": "", "chave": None, "ativo": 0, "ultimo_sync": None, "ultimo_erro": None, "resumo": None,
                              "link_equipe": None, "progresso": None}


def config_tela(con) -> dict:
    c = _cfg(con)
    return {"url": c.get("url") or "", "link_equipe": c.get("link_equipe") or "", "tem_chave": bool(c.get("chave")), "ativo": bool(c.get("ativo")),
            "ultimo_sync": c.get("ultimo_sync"), "ultimo_erro": c.get("ultimo_erro"),
            "resumo": json.loads(c["resumo"]) if c.get("resumo") else None}


def _url_ok(url: str) -> str:
    url = (url or "").strip().rstrip("/")
    u = urlparse(url)
    local = u.hostname in ("127.0.0.1", "localhost")
    if not u.hostname or u.scheme not in ("https", "http") or (u.scheme == "http" and not local) or u.path not in ("", "/") \
            or u.query or u.username:
        raise ValueError("Endereço do app: http://127.0.0.1:8790 se o app roda neste computador, ou https://… se está num servidor.")
    return url


def _link_ok(link: str):
    """Link da equipe: só https, sem caminho; vazio = não informado."""
    link = (link or "").strip().rstrip("/")
    if not link:
        return None
    u = urlparse(link)
    if u.scheme != "https" or not u.hostname or u.path not in ("", "/") or u.query or u.username or len(link) > 200:
        raise ValueError("Link da equipe: o endereço https que abre no celular (o que aparece na janela do app e no arquivo LINK DO APP.txt).")
    return link


def salvar_config(con, d: dict):
    from . import segredo
    c = _cfg(con)
    url = _url_ok(d.get("url")) if d.get("url") is not None else c.get("url")
    link = _link_ok(d.get("link_equipe")) if d.get("link_equipe") is not None else c.get("link_equipe")
    chave = c.get("chave")
    if d.get("chave"):
        k = str(d["chave"]).strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{30,100}", k):
            raise ValueError("Chave inválida: cole a chave que o app mostrou (python campo.py nova-chave).")
        chave = segredo.proteger(k)
    ativo = 1 if d.get("ativo", c.get("ativo")) else 0
    if ativo and (not url or not chave):
        raise ValueError("Para ligar, informe o endereço e a chave do app.")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO campo_config (id, url, chave, ativo, link_equipe) VALUES (1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                    "url=excluded.url, chave=excluded.chave, ativo=excluded.ativo, link_equipe=excluded.link_equipe",
                    (url, chave, ativo, link))
        trilha.registrar(con, "configurar app de campo", "campo_config", "1",
                         {"url": c.get("url"), "ativo": c.get("ativo"), "link_equipe": c.get("link_equipe")},
                         {"url": url, "ativo": ativo, "link_equipe": link, "chave_trocada": bool(d.get("chave"))})
        con.commit()
    return config_tela(con)


# ------------------------------------------------------------------ pessoas de campo
def pessoas(con) -> list:
    acessos = {}
    for r in con.execute("SELECT pessoa_id, tab, ref FROM campo_acessos"):
        acessos.setdefault(r["pessoa_id"], []).append(f'{r["tab"]}:{r["ref"]}')
    out = []
    for r in con.execute("SELECT p.*, f.nome AS nome_rh, f.ativo AS ativo_rh, t.ativo AS ativo_terc FROM campo_pessoas p "
                         "LEFT JOIN funcionarios f ON f.id=p.func_id LEFT JOIN terceiros t ON t.id=p.terc_id "
                         "ORDER BY p.nome COLLATE NOCASE"):
        x = dict(r)
        x.pop("senha_hash_pendente", None)
        x["senha_pendente"] = bool(r["senha_hash_pendente"])
        x["projetos"] = acessos.get(r["id"], [])
        x["vale"] = bool(r["ativo"]) and (r["func_id"] is None or bool(r["ativo_rh"])) and (r["terc_id"] is None or bool(r["ativo_terc"]))
        out.append(x)
    return out


def _login_de(nome: str) -> str:
    import unicodedata
    s = unicodedata.normalize("NFKD", nome or "").encode("ascii", "ignore").decode().lower()
    partes = re.findall(r"[a-z0-9]+", s)
    return ".".join(partes[:1] + partes[-1:] if len(partes) > 1 else partes)[:40]


def salvar_pessoa(con, d: dict, pid=None):
    """Funcionário do RH (func_id) ou pessoa do cadastro de terceiros (terc_id: nome e empresa vêm de lá); os criados
    antes do cadastro, com nome livre, continuam valendo. Login: minúsculas, sem espaço."""
    func_id = int(d["func_id"]) if d.get("func_id") not in (None, "") else None
    terc_id = int(d["terc_id"]) if d.get("terc_id") not in (None, "") and not func_id else None
    nome = " ".join(str(d.get("nome") or "").split())
    emp = " ".join(str(d.get("empresa") or "").split())[:120] or None
    if func_id:
        f = con.execute("SELECT nome FROM funcionarios WHERE id=?", (func_id,)).fetchone()
        if not f:
            raise ValueError("Funcionário não encontrado no RH.")
        nome = f["nome"]
    elif terc_id:
        t = con.execute("SELECT t.nome, e.razao FROM terceiros t LEFT JOIN terc_empresas e ON e.id=t.empresa_id WHERE t.id=?",
                        (terc_id,)).fetchone()
        if not t:
            raise ValueError("Terceiro não encontrado no cadastro.")
        nome, emp = t["nome"], t["razao"]
    elif not pid:
        raise ValueError("Escolha um funcionário do RH ou um terceiro do cadastro (RH e Pessoas › Terceiros).")
    if not nome:
        raise ValueError("Informe o nome.")
    login = str(d.get("login") or _login_de(nome)).strip().lower()
    if not LOGIN_RE.fullmatch(login):
        raise ValueError("Login: de 3 a 40 letras minúsculas, números, ponto, hífen ou sublinhado.")
    ativo = 1 if d.get("ativo", True) else 0
    with db.WRITE_LOCK:
        if con.execute("SELECT 1 FROM campo_pessoas WHERE login=? AND id<>?", (login, pid or 0)).fetchone():
            raise ValueError(f"O login “{login}” já é de outra pessoa.")
        if pid:
            antes = con.execute("SELECT * FROM campo_pessoas WHERE id=?", (int(pid),)).fetchone()
            if not antes:
                raise ValueError("Pessoa não encontrada.")
            if not func_id and not terc_id:          # edição de quem não veio de cadastro: mantém o vínculo gravado
                func_id, terc_id = antes["func_id"], antes["terc_id"]
            con.execute("UPDATE campo_pessoas SET nome=?, login=?, func_id=?, terc_id=?, empresa=?, ativo=? WHERE id=?",
                        (nome, login, func_id, terc_id, emp, ativo, int(pid)))
            trilha.registrar(con, "editar pessoa de campo", "campo_pessoas", str(pid),
                             {k: antes[k] for k in ("nome", "login", "empresa", "ativo")}, {"nome": nome, "login": login, "empresa": emp, "ativo": ativo})
        else:
            if terc_id and con.execute("SELECT 1 FROM campo_pessoas WHERE terc_id=?", (terc_id,)).fetchone():
                raise ValueError(f"{nome} já tem login no app.")
            if func_id and con.execute("SELECT 1 FROM campo_pessoas WHERE func_id=?", (func_id,)).fetchone():
                raise ValueError(f"{nome} já tem login no app.")
            pid = con.execute("INSERT INTO campo_pessoas (nome, login, func_id, terc_id, empresa, ativo, criado_em) VALUES (?,?,?,?,?,?,?)",
                              (nome, login, func_id, terc_id, emp, ativo, db.agora_txt())).lastrowid
            trilha.registrar(con, "criar pessoa de campo", "campo_pessoas", str(pid), None, {"nome": nome, "login": login, "empresa": emp})
        con.commit()
    return pid


def nova_senha(con, pid) -> str:
    """Senha provisória de 8 números, mostrada UMA vez. Vai ao app como hash na próxima busca."""
    senha = "".join(secrets.choice("0123456789") for _ in range(8))
    with db.WRITE_LOCK:
        if not con.execute("SELECT 1 FROM campo_pessoas WHERE id=?", (int(pid),)).fetchone():
            raise ValueError("Pessoa não encontrada.")
        con.execute("UPDATE campo_pessoas SET senha_hash_pendente=? WHERE id=?", (hash_senha(senha), int(pid)))
        trilha.registrar(con, "senha provisória app de campo", "campo_pessoas", str(pid), None, {"gerada": True})
        con.commit()
    return senha


def salvar_acessos(con, pid, projetos: list):
    """Projetos que a pessoa vê no app: lista de 'instalacao:12', 'manutencao:5'."""
    lista = set()
    for x in projetos or []:
        tab, _, ref = str(x).partition(":")
        if tab not in TABS or not ref.isdigit() or not con.execute(f"SELECT 1 FROM {tab} WHERE id=?", (int(ref),)).fetchone():
            raise ValueError("Projeto inválido.")
        lista.add((tab, int(ref)))
    with db.WRITE_LOCK:
        if not con.execute("SELECT 1 FROM campo_pessoas WHERE id=?", (int(pid),)).fetchone():
            raise ValueError("Pessoa não encontrada.")
        antes = sorted(f'{r["tab"]}:{r["ref"]}' for r in con.execute("SELECT tab, ref FROM campo_acessos WHERE pessoa_id=?", (int(pid),)))
        con.execute("DELETE FROM campo_acessos WHERE pessoa_id=?", (int(pid),))
        for tab, ref in lista:
            con.execute("INSERT INTO campo_acessos (pessoa_id, tab, ref) VALUES (?,?,?)", (int(pid), tab, ref))
        trilha.registrar(con, "liberar projetos no app de campo", "campo_pessoas", str(pid), {"projetos": antes},
                         {"projetos": sorted(f"{t}:{r}" for t, r in lista)})
        con.commit()


# ------------------------------------------------------------------ o que vai ao app
def _gerados(con):
    return {(r["vinc_tab"], r["vinc_ref"]) for r in con.execute("SELECT vinc_tab, vinc_ref FROM entregas_tecnicas WHERE gerado_em IS NOT NULL")}


def _endereco(con, tab, r) -> tuple[str, str]:
    cid = r["cliente_id"] if "cliente_id" in r.keys() else None
    if not cid:
        return "", ""
    t = con.execute("SELECT dados FROM fiscal_tomadores WHERE id=?", (cid,)).fetchone()
    try:
        d = json.loads(t["dados"]) if t and t["dados"] else {}
    except ValueError:
        d = {}
    rua = ", ".join(x for x in (d.get("logradouro"), d.get("numero")) if x)
    end = " – ".join(x for x in (rua, d.get("bairro")) if x)
    cidade = "/".join(x for x in (d.get("municipio"), d.get("uf")) if x)
    return end, cidade


def pacote(con) -> dict:
    gerados = _gerados(con)
    ps = [p for p in pessoas(con) if p["vale"]]
    abertos = {}
    acessos = []
    for p in ps:
        for x in p["projetos"]:
            tab, _, ref = x.partition(":")
            if (tab, int(ref)) in gerados:
                continue
            if x not in abertos:
                r = con.execute(f"SELECT * FROM {tab} WHERE id=?", (int(ref),)).fetchone()
                if not r:
                    continue
                end, cidade = _endereco(con, tab, r)
                abertos[x] = {"ref": x, "codigo": str(r["id_projeto"] or "").strip(), "cliente": (r["cliente"] or "").strip(),
                              "cidade": cidade, "endereco": end}
            acessos.append({"login": p["login"], "projeto": x})
    usuarios = []
    for p in ps:
        u = {"login": p["login"], "nome": p["nome"], "ativo": True}
        h = con.execute("SELECT senha_hash_pendente FROM campo_pessoas WHERE id=?", (p["id"],)).fetchone()[0]
        if h:
            u["senha_hash"] = h
        usuarios.append(u)
    return {"usuarios": usuarios, "projetos": list(abertos.values()), "acessos": acessos}


# ------------------------------------------------------------------ chamadas ao app
def _abrir(url, chave, metodo="GET", corpo=None, timeout=60):
    req = urllib.request.Request(url, method=metodo, data=corpo, headers={
        "Authorization": f"Bearer {chave}", "User-Agent": "lumeris-erp", **({"Content-Type": "application/json"} if corpo is not None else {})})
    try:
        return urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context())
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read().decode("utf-8")).get("erro")
        except Exception:
            msg = None
        raise ValueError(f"App de campo respondeu {e.code}: {msg or e.reason}")
    except (urllib.error.URLError, OSError) as e:
        raise ValueError(f"Não consegui falar com o app de campo ({getattr(e, 'reason', e)}).")


def _json(url, chave, metodo="GET", d=None):
    with _abrir(url, chave, metodo, json.dumps(d).encode("utf-8") if d is not None else None) as r:
        return json.loads(r.read(4 * 1024 * 1024).decode("utf-8"))


def _baixar(url, chave, destino: Path, limite: int, sha: str):
    h = hashlib.sha256()
    tmp = destino.with_suffix(destino.suffix + ".parte")
    lidos = 0
    try:
        with _abrir(url, chave, timeout=300) as r, open(tmp, "wb") as f:
            while True:
                b = r.read(1024 * 1024)
                if not b:
                    break
                lidos += len(b)
                if lidos > limite:
                    raise ValueError("Arquivo do app maior que o limite.")
                h.update(b)
                f.write(b)
        if h.hexdigest() != sha:
            raise ValueError("Arquivo chegou diferente do enviado (SHA-256 não confere).")
        tmp.replace(destino)
    finally:
        if tmp.exists():
            tmp.unlink()


def _credenciais(con):
    from . import segredo
    c = _cfg(con)
    if not c.get("url") or not c.get("chave"):
        raise ValueError("Configure o endereço e a chave do app de campo.")
    return c["url"], segredo.abrir(c["chave"])


def testar(con, url=None, chave=None) -> dict:
    if url or chave:                       # testar antes de salvar: o que está na tela, completando com o já salvo
        u = _url_ok(url) if url else _credenciais(con)[0]
        k = (chave or "").strip() or _credenciais(con)[1]
    else:
        u, k = _credenciais(con)
    r = _json(u + "/api/erp/ping", k)
    return {"ok": True, "versao": r.get("versao"), "ultimo_sync": r.get("ultimo_sync")}


# ------------------------------------------------------------------ busca
def _receber_foto(con, a, url, chave):
    from . import entrega_tecnica as et
    tab, _, ref = a["projeto_ref"].partition(":")
    nome = f"{uuid.uuid4().hex[:12]}.jpg"
    destino = et._dir(tab, int(ref)) / nome
    _baixar(f"{url}/api/erp/arquivo/{a['id']}", chave, destino, MAX_FOTO, a["sha256"])
    if destino.read_bytes()[:3] != b"\xff\xd8\xff":
        destino.unlink()
        raise ValueError("Foto do app não é JPEG.")
    dados = et._dados(con, tab, int(ref))
    secoes = dados.get("secoes") or []
    s = next((x for x in secoes if x.get("chave") == a["secao"]), None)
    if s is None:
        s = {"chave": a["secao"], "titulo": a["secao"], "texto": "", "fotos": [], "extra": {}}
        secoes.append(s)
    s.setdefault("fotos", []).append({"arquivo": nome, "legenda": str(a.get("item_titulo") or "")[:160]})
    et._gravar_campo(con, tab, int(ref), "secoes", secoes)
    return tab, int(ref), nome, "entrega"


def _gravar_aceite(con, tab, ref, c):
    """Aceite feito no app (2/12/2026): assinaturas viram JPEG na pasta da entrega e o resumo vai em dados['aceite'],
    que o PDF usa na página "Aceite do cliente". O aceite mais novo substitui o anterior."""
    from . import entrega_tecnica as et
    ausente = bool(c.get("ausente"))
    if con.execute("SELECT 1 FROM campo_avisos WHERE app_id=?", (c["id"],)).fetchone():
        return                                        # já gravado numa busca que caiu antes de confirmar
    if not c.get("assin_tecnico") and not c.get("assin_cliente") and not ausente:
        return                                        # aviso do app antigo (1.0), sem aceite
    if not c.get("assin_tecnico") or (not ausente and not c.get("assin_cliente")):
        raise ValueError("assinatura faltando.")
    assin_cli = None if ausente else et.guardar_foto(con, tab, ref, c["assin_cliente"])
    assin_tec = et.guardar_foto(con, tab, ref, c["assin_tecnico"])
    et._gravar_campo(con, tab, ref, "aceite", {
        "em": str(c.get("em") or "")[:19], "ausente": ausente,
        "cliente_nome": None if ausente else str(c.get("cliente_nome") or "")[:120],
        "motivo": str(c.get("motivo") or "")[:500] if ausente else None,
        "declaracao": str(c.get("declaracao") or "")[:600],
        "assinatura_cliente": assin_cli, "tecnico_nome": str(c.get("tecnico_nome") or c.get("nome") or "")[:120],
        "assinatura_tecnico": assin_tec})


def _hora_local(txt) -> str:
    """'2026-12-02 12h31' na hora deste computador. O celular manda em UTC (…Z); sem fuso, já é a hora local."""
    s = str(txt or "").strip()
    if not s:
        return ""
    try:
        d = dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
        if d.tzinfo:
            d = d.astimezone()
        return d.strftime("%Y-%m-%d %Hh%M")
    except ValueError:
        return s[:16].replace(":", "h").replace("T", " ")


def mover_videos(con, tab, ref) -> int:
    """Vídeos que chegaram antes de o projeto ter pasta no Drive ficam no sistema; quando a pasta é escolhida, vão para lá."""
    import shutil
    from . import entrega_tecnica as et
    pasta = et.pasta_projeto(et._dados(con, tab, int(ref)).get("pasta"))
    if not pasta:
        return 0
    n = 0
    for r in con.execute("SELECT app_id, arquivo FROM campo_recebidos WHERE tab=? AND ref=? AND tipo='video' AND destino='local'",
                         (tab, int(ref))).fetchall():
        org = et._dir(tab, int(ref)) / "videos" / r["arquivo"]
        if not org.is_file():
            continue
        dest_dir = pasta / "Vídeos da entrega técnica"
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / r["arquivo"]
        if dest.exists():
            dest = dest_dir / f"{org.stem} {uuid.uuid4().hex[:4]}{org.suffix}"
        shutil.move(str(org), str(dest))
        with db.WRITE_LOCK:
            con.execute("UPDATE campo_recebidos SET destino='drive', arquivo=? WHERE app_id=?", (dest.name, r["app_id"]))
            con.commit()
        n += 1
    return n


def _receber_video(con, a, url, chave):
    from . import entrega_tecnica as et
    tab, _, ref = a["projeto_ref"].partition(":")
    ext = a["ext"] if a.get("ext") in (".mp4", ".mov", ".webm") else ".mp4"
    nome = f"{_hora_local(a.get('tirado_em') or a.get('enviado_em')) or 'video'} {a.get('login') or ''} {a['id'][:6]}{ext}".strip()
    nome = re.sub(r"[^\w .-]", "_", nome)
    pasta = et.pasta_projeto(et._dados(con, tab, int(ref)).get("pasta"))
    if pasta:
        dest_dir, onde = pasta / "Vídeos da entrega técnica", "drive"
    else:
        dest_dir, onde = et._dir(tab, int(ref)) / "videos", "local"
    dest_dir.mkdir(parents=True, exist_ok=True)
    _baixar(f"{url}/api/erp/arquivo/{a['id']}", chave, dest_dir / nome, MAX_VIDEO, a["sha256"])
    return tab, int(ref), nome, onde


def buscar(con) -> dict:
    """Uma rodada completa. Só uma de cada vez (thread automática e botão)."""
    if not _SYNC.acquire(blocking=False):
        raise ValueError("Já há uma busca em andamento. Aguarde um instante.")
    resumo = {"pessoas": 0, "projetos": 0, "fotos": 0, "videos": 0, "avisos": 0, "erros": []}
    try:
        url, chave = _credenciais(con)
        p = pacote(con)
        r = _json(url + "/api/erp/sincronizar", chave, "POST", p)
        resumo["pessoas"], resumo["projetos"] = r.get("usuarios", 0), r.get("projetos", 0)
        if isinstance(r.get("progresso"), dict):          # app 1.2+: andamento de cada projeto, para "Projetos no app"
            with db.WRITE_LOCK:
                con.execute("UPDATE campo_config SET progresso=? WHERE id=1", (json.dumps(r["progresso"])[:200000],))
                con.commit()
        enviados = [u["login"] for u in p["usuarios"] if u.get("senha_hash")]
        if enviados:
            with db.WRITE_LOCK:
                for log in enviados:
                    con.execute("UPDATE campo_pessoas SET senha_hash_pendente=NULL WHERE login=?", (log,))
                con.commit()
        nov = _json(url + "/api/erp/novidades", chave)
        ok_arq, ok_conc = [], []
        for a in nov.get("arquivos") or []:
            if con.execute("SELECT 1 FROM campo_recebidos WHERE app_id=?", (a["id"],)).fetchone():
                ok_arq.append(a["id"])            # já recebido numa rodada que caiu antes de confirmar
                continue
            tab = a.get("projeto_ref", "").partition(":")[0]
            if tab not in TABS or not str(a.get("sha256") or "").strip():
                resumo["erros"].append(f"Arquivo {a.get('id')}: projeto inválido.")
                continue
            try:
                tab, ref, nome, onde = (_receber_foto if a["tipo"] == "foto" else _receber_video)(con, a, url, chave)
            except (ValueError, OSError) as e:
                resumo["erros"].append(f"Arquivo de {a.get('nome') or a.get('login')}: {e}")
                continue
            with db.WRITE_LOCK:
                con.execute("INSERT INTO campo_recebidos (app_id, tab, ref, secao, tipo, arquivo, destino, pessoa, tirado_em, lat, lon, recebido_em) "
                            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                            (a["id"], tab, ref, a.get("secao"), a["tipo"], nome, onde, a.get("nome") or a.get("login"),
                             a.get("tirado_em"), a.get("lat"), a.get("lon"), db.agora_txt()))
                con.commit()
            resumo["fotos" if a["tipo"] == "foto" else "videos"] += 1
            ok_arq.append(a["id"])
        for c in nov.get("conclusoes") or []:
            tab, _, ref = str(c.get("projeto_ref") or "").partition(":")
            if tab in TABS and ref.isdigit():
                try:
                    _gravar_aceite(con, tab, int(ref), c)
                except (ValueError, OSError) as e:
                    resumo["erros"].append(f"Aceite de {c.get('nome') or c.get('login')}: {e}")
                    continue                          # não confirma: tenta de novo na próxima busca
                with db.WRITE_LOCK:
                    con.execute("INSERT INTO campo_avisos (app_id, tab, ref, pessoa, obs, em, recebido_em) VALUES (?,?,?,?,?,?,?) "
                                "ON CONFLICT DO NOTHING",
                                (c["id"], tab, int(ref), c.get("nome") or c.get("login"), (c.get("obs") or "")[:1000], c.get("em"), db.agora_txt()))
                    con.commit()
                resumo["avisos"] += 1
            ok_conc.append(c["id"])
        if ok_arq or ok_conc:
            _json(url + "/api/erp/confirmar", chave, "POST", {"arquivos": ok_arq, "conclusoes": ok_conc})
        _gravar_status(con, None, resumo)
        return resumo
    except ValueError as e:
        _gravar_status(con, str(e), resumo)
        raise
    finally:
        _SYNC.release()


def _gravar_status(con, erro, resumo):
    with db.WRITE_LOCK:
        con.execute("INSERT INTO campo_config (id, ultimo_sync, ultimo_erro, resumo) VALUES (1,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                    "ultimo_sync=excluded.ultimo_sync, ultimo_erro=excluded.ultimo_erro, resumo=excluded.resumo",
                    (db.agora_txt(), erro or ("; ".join(resumo["erros"])[:500] if resumo["erros"] else None), json.dumps(resumo, ensure_ascii=False)))
        con.commit()


# ------------------------------------------------------------------ o que a tela de entregas mostra
def por_projeto(con) -> dict:
    """{'tab:id': {fotos, videos, aviso_em, aviso_pessoa, aviso_obs, pessoas}} para a lista de entregas."""
    out = {}
    for r in con.execute("SELECT tab, ref, tipo, COUNT(*) q FROM campo_recebidos GROUP BY tab, ref, tipo"):
        x = out.setdefault(f'{r["tab"]}:{r["ref"]}', {"fotos": 0, "videos": 0})
        x["fotos" if r["tipo"] == "foto" else "videos"] += r["q"]
    for r in con.execute("SELECT tab, ref, pessoa, obs, em FROM campo_avisos ORDER BY em"):
        x = out.setdefault(f'{r["tab"]}:{r["ref"]}', {"fotos": 0, "videos": 0})
        x.update(aviso_em=r["em"], aviso_pessoa=r["pessoa"], aviso_obs=r["obs"])
    for r in con.execute("SELECT a.tab, a.ref, p.nome FROM campo_acessos a JOIN campo_pessoas p ON p.id=a.pessoa_id WHERE p.ativo=1"):
        out.setdefault(f'{r["tab"]}:{r["ref"]}', {"fotos": 0, "videos": 0}).setdefault("pessoas", []).append(r["nome"])
    return out


def andamento(con) -> list:
    """"Projetos no app": uma linha por projeto aberto liberado a alguém — quem vê, fotos e vídeos enviados ao app,
    o que já chegou ao ERP, aceite e último envio."""
    from . import entrega_tecnica as et
    c = _cfg(con)
    try:
        prog = json.loads(c.get("progresso") or "{}")
    except ValueError:
        prog = {}
    gerados = _gerados(con)
    rec = {}
    for r in con.execute("SELECT tab, ref, tipo, COUNT(*) q, MAX(recebido_em) ult FROM campo_recebidos GROUP BY tab, ref, tipo"):
        x = rec.setdefault(f'{r["tab"]}:{r["ref"]}', {"fotos": 0, "videos": 0, "ult": None})
        x["fotos" if r["tipo"] == "foto" else "videos"] += r["q"]
        x["ult"] = max(filter(None, (x["ult"], r["ult"])), default=None)
    quem = {}
    for r in con.execute("SELECT a.tab, a.ref, p.nome FROM campo_acessos a JOIN campo_pessoas p ON p.id=a.pessoa_id "
                         "LEFT JOIN funcionarios f ON f.id=p.func_id WHERE p.ativo=1 AND (p.func_id IS NULL OR f.ativo=1) "
                         "ORDER BY p.nome COLLATE NOCASE"):
        quem.setdefault((r["tab"], r["ref"]), []).append(r["nome"])
    out = []
    for (tab, ref), nomes in quem.items():
        if (tab, ref) in gerados:
            continue
        p = con.execute(f"SELECT id_projeto, cliente FROM {tab} WHERE id=?", (ref,)).fetchone()
        if not p:
            continue
        k = f"{tab}:{ref}"
        a = (et._dados(con, tab, ref).get("aceite") or {}) if con.execute(
            "SELECT 1 FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", (tab, ref)).fetchone() else {}
        g = prog.get(k) or {}
        r = rec.get(k) or {}
        out.append({"tab": tab, "id": ref, "codigo": str(p["id_projeto"] or "").strip(), "cliente": (p["cliente"] or "").strip(),
                    "pessoas": nomes, "fotos_app": g.get("fotos"), "videos_app": g.get("videos"), "ultimo_envio": g.get("ultimo_envio"),
                    "fotos_erp": r.get("fotos", 0), "videos_erp": r.get("videos", 0), "recebido_em": r.get("ult"),
                    "aceite": ({"ausente": bool(a.get("ausente")), "cliente": a.get("cliente_nome"), "em": a.get("em")}
                               if a.get("assinatura_tecnico") else None)})
    out.sort(key=lambda x: x["codigo"])
    return out


def fotos_novas_desde(con, tab, ref, desde: str) -> list:
    """Fotos do campo que chegaram depois que a tela da entrega foi aberta (para o salvar automático não perdê-las)."""
    return [dict(r) for r in con.execute("SELECT secao, arquivo FROM campo_recebidos WHERE tab=? AND ref=? AND tipo='foto' "
                                         "AND destino='entrega' AND recebido_em>=?", (tab, int(ref), desde or ""))]


# ------------------------------------------------------------------ rotas e tarefa automática
def rota(method, parts, q, body, con, papel):
    sub = parts[1] if len(parts) > 1 else ""
    if papel not in ("admin", "master"):
        # 8/12/2026: a aba "App de campo" (quadro de acessos) cuida da equipe e dos projetos; endereço, chave e teste da
        # ligação continuam só com acesso total
        from . import trilha
        u = trilha.usuario()
        if not (u and "campo" in (u.get("abas") or []) and sub in ("pessoas", "projetos", "buscar", "andamento")):
            raise PermissionError("O app de campo é configurado só por quem tem acesso total.")
    if sub == "config":
        return salvar_config(con, body or {}) if method == "PUT" else config_tela(con)
    if sub == "testar" and method == "POST":
        return testar(con, (body or {}).get("url"), (body or {}).get("chave"))
    if sub == "buscar" and method == "POST":
        return buscar(con)
    if sub == "pessoas":
        if len(parts) == 2:
            if method == "POST":
                pid = salvar_pessoa(con, body or {})
                senha = nova_senha(con, pid)
                _ACORDAR.set()
                return {"id": pid, "senha": senha, "pessoas": pessoas(con)}
            return {"pessoas": pessoas(con), "funcionarios": [dict(r) for r in con.execute(
                "SELECT id, nome, funcao, area FROM funcionarios WHERE ativo=1 ORDER BY nome COLLATE NOCASE")],
                "terceiros": [dict(r) for r in con.execute(
                    "SELECT t.id, t.nome, t.funcao, e.razao AS empresa FROM terceiros t LEFT JOIN terc_empresas e ON e.id=t.empresa_id "
                    "WHERE t.ativo=1 ORDER BY t.nome COLLATE NOCASE")]}
        pid = int(parts[2])
        acao = parts[3] if len(parts) > 3 else ""
        if acao == "senha" and method == "POST":
            senha = nova_senha(con, pid)
            _ACORDAR.set()
            return {"senha": senha}
        if acao == "projetos" and method == "PUT":
            salvar_acessos(con, pid, (body or {}).get("projetos") or [])
            _ACORDAR.set()
            return {"pessoas": pessoas(con)}
        if not acao and method == "PUT":
            salvar_pessoa(con, body or {}, pid)
            _ACORDAR.set()
            return {"pessoas": pessoas(con)}
    if sub == "projetos" and method == "GET":
        return por_projeto(con)
    if sub == "andamento" and method == "GET":
        return {"projetos": andamento(con)}
    raise ValueError("Rota não encontrada.")


def start_thread(stop: threading.Event, intervalo=INTERVALO):
    def loop():
        espera = 90
        while not stop.is_set():
            _ACORDAR.wait(espera)                 # a cada 5 min, ou na hora em que algo muda no ERP
            _ACORDAR.clear()
            if stop.is_set():
                break
            espera = intervalo
            try:
                con = db.connect()
                try:
                    if _cfg(con).get("ativo"):
                        try:
                            buscar(con)
                        except ValueError:
                            pass                      # o erro fica gravado em campo_config e aparece na tela
                finally:
                    con.close()
            except Exception:
                traceback.print_exc()
    t = threading.Thread(target=loop, daemon=True)
    t.start()
    return t
