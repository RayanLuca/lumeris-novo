"""Extrato e saldo diário direto da API do banco (18/11/2026) — começa pelo Banco Inter (API Banking v2).

Inter (developers.inter.co): integração criada no Internet Banking PJ (Integrações > Nova integração, só "extrato e
saldo") -> Client ID, Client Secret e certificado .crt/.key. OAuth2 client_credentials com mTLS em /oauth/v2/token
(token vale 60 min; 5 pedidos/min), escopo extrato.read (só leitura: o sistema não paga nem transfere nada).
GET /banking/v2/extrato?dataInicio&dataFim (até 90 dias; 10/min) e GET /banking/v2/saldo[?dataSaldo].
As linhas entram na conciliação pela mesma regra do arquivo (banco_importacao.gravar_linhas): o que já veio por arquivo
não entra de novo. A descrição segue o padrão do CSV do Inter — Título: "descrição" — para as regras continuarem valendo.
O saldo do banco é gravado por dia (banco_saldo) junto com cada busca do extrato.
Credenciais: só neste computador (acesso.py), segredo e senha do certificado cifrados com o DPAPI do Windows."""
from __future__ import annotations

import datetime as dt
import json
import secrets
import threading
import time
import urllib.parse
from pathlib import Path

from . import config, db, segredo, sefaz
from .util import num

INTER = {"producao": "https://cdpj.partners.bancointer.com.br", "homologacao": "https://cdpj-sandbox.partners.uatinter.co"}
BANCOS = {"inter": "Banco Inter"}
DIAS_BUSCA = 7                     # cada busca relê os últimos 7 dias (o que já existe não entra de novo)
_TOKENS: dict = {}                 # conta_id -> (token, expira_em)
_TRAVA = threading.Lock()


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _dir() -> Path:
    p = config.db_path().parent / "bancos"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _banco_da_conta(con, conta_id) -> str:
    r = con.execute("SELECT banco FROM contas_fin WHERE id=?", (int(conta_id),)).fetchone()
    if not r:
        raise ValueError("Conta não encontrada.")
    from .banco_itau import eh_itau
    if eh_itau(r["banco"]):
        return "itau"
    return "inter" if "inter" in (r["banco"] or "").lower() else (r["banco"] or "").lower()


def integracao(con, conta_id) -> dict:
    """Situação da API da conta, sem nenhum segredo."""
    r = con.execute("SELECT * FROM banco_api WHERE conta_id=?", (int(conta_id),)).fetchone()
    d = dict(r) if r else {"conta_id": int(conta_id), "ativo": 0}
    s = con.execute("SELECT data, saldo, bloqueado, limite, consultado_em FROM banco_saldo WHERE conta_id=? ORDER BY data DESC LIMIT 1",
                    (int(conta_id),)).fetchone()
    return {"conta_id": d["conta_id"], "banco": d.get("banco") or _banco_da_conta(con, conta_id), "ambiente": d.get("ambiente") or "producao",
            "client_id": d.get("client_id") or "", "tem_segredo": bool(d.get("segredo_cifrado")), "tem_certificado": bool(d.get("pfx_path")),
            "titular": d.get("titular"), "valido_ate": d.get("valido_ate"), "conta_corrente": d.get("conta_corrente") or "",
            "ativo": bool(d.get("ativo")), "ultimo_sync": d.get("ultimo_sync"), "ultimo_erro": d.get("ultimo_erro"),
            "saldo_banco": dict(s) if s else None, **_itau_info(con, conta_id)}


def _itau_info(con, conta_id) -> dict:
    if _banco_da_conta(con, conta_id) != "itau":
        return {}
    from . import banco_itau
    return {"credenciais": banco_itau.credenciais(con, conta_id), "cobranca": banco_itau.cobranca(con, conta_id),
            "servicos": banco_itau.SERVICOS}


def _salvar_itau(con, conta_id, d: dict) -> dict:
    """Itaú: dados da conta (agência, conta, carteira, Pix, multa/juros), ativação de uma credencial (credencial + token
    do e-mail) e liga/desliga a busca automática do extrato. Tudo num botão só na tela."""
    from . import banco_itau
    if d.get("cobranca"):
        banco_itau.salvar_cobranca(con, conta_id, d["cobranca"])
    if (d.get("token_temporario") or "").strip():
        banco_itau.ativar(con, conta_id, d.get("servico"), d.get("client_id"), d.get("token_temporario"))
    ligar = 1 if d.get("ativo") else 0
    if ligar and not con.execute("SELECT 1 FROM banco_cred WHERE conta_id=? AND servico='extrato'", (int(conta_id),)).fetchone():
        ligar = 0                                     # sem a credencial do extrato, a busca automática fica desligada
    with db.WRITE_LOCK:
        con.execute("INSERT INTO banco_api (conta_id, banco, ambiente, ativo, atualizado_em) VALUES (?,?,?,?,?) ON CONFLICT(conta_id) "
                    "DO UPDATE SET banco=excluded.banco, ativo=excluded.ativo, atualizado_em=excluded.atualizado_em",
                    (int(conta_id), "itau", "producao", ligar, _agora()))
        con.commit()
    return integracao(con, conta_id)


def salvar(con, conta_id, d: dict) -> dict:
    """Grava o que veio da tela: client_id, client_secret (só se trocar), certificado .crt + .key (só se trocar, em base64),
    conta corrente (x-conta-corrente, só se a integração tiver mais de uma conta), ambiente e ligado/desligado."""
    banco = _banco_da_conta(con, conta_id)
    if banco == "itau":
        return _salvar_itau(con, conta_id, d)
    if banco not in BANCOS:
        raise ValueError("Por enquanto só o Inter e o Itaú têm busca automática pela API.")
    atual = con.execute("SELECT * FROM banco_api WHERE conta_id=?", (int(conta_id),)).fetchone()
    atual = dict(atual) if atual else {}
    campos = {"banco": banco, "ambiente": d.get("ambiente") if d.get("ambiente") in INTER else (atual.get("ambiente") or "producao"),
              "client_id": (d.get("client_id") if d.get("client_id") is not None else atual.get("client_id") or "").strip(),
              "segredo_cifrado": atual.get("segredo_cifrado"), "pfx_path": atual.get("pfx_path"),
              "pfx_senha_cifrada": atual.get("pfx_senha_cifrada"), "titular": atual.get("titular"), "valido_ate": atual.get("valido_ate"),
              "conta_corrente": "".join(ch for ch in str(d.get("conta_corrente") if d.get("conta_corrente") is not None
                                                         else atual.get("conta_corrente") or "") if ch.isdigit()).lstrip("0"),
              "ativo": 1 if d.get("ativo", atual.get("ativo")) else 0}
    if (d.get("client_secret") or "").strip():
        campos["segredo_cifrado"] = segredo.proteger(d["client_secret"].strip())
    if d.get("crt_base64") and d.get("key_base64"):
        import base64
        senha = secrets.token_urlsafe(18)
        destino = _dir() / f"conta_{int(conta_id)}.pfx"
        info = sefaz.pem_para_pfx(base64.b64decode(d["crt_base64"]), base64.b64decode(d["key_base64"]), destino, senha)
        campos.update(pfx_path=str(destino), pfx_senha_cifrada=segredo.proteger(senha), titular=info.get("titular"),
                      valido_ate=info.get("valido_ate"))
    if campos["ativo"] and not (campos["client_id"] and campos["segredo_cifrado"] and campos["pfx_path"]):
        raise ValueError("Para ligar, preencha Client ID, Client Secret e envie o certificado (.crt e .key) do Inter.")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO banco_api (conta_id, banco, ambiente, client_id, segredo_cifrado, pfx_path, pfx_senha_cifrada, conta_corrente, "
                    "titular, valido_ate, ativo, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(conta_id) DO UPDATE SET "
                    "banco=excluded.banco, ambiente=excluded.ambiente, client_id=excluded.client_id, segredo_cifrado=excluded.segredo_cifrado, "
                    "pfx_path=excluded.pfx_path, pfx_senha_cifrada=excluded.pfx_senha_cifrada, conta_corrente=excluded.conta_corrente, "
                    "titular=excluded.titular, valido_ate=excluded.valido_ate, ativo=excluded.ativo, atualizado_em=excluded.atualizado_em",
                    (int(conta_id), campos["banco"], campos["ambiente"], campos["client_id"], campos["segredo_cifrado"], campos["pfx_path"],
                     campos["pfx_senha_cifrada"], campos["conta_corrente"], campos["titular"], campos["valido_ate"], campos["ativo"], _agora()))
        con.commit()
    _TOKENS.pop(int(conta_id), None)
    return integracao(con, conta_id)


# ------------------------------------------------------------------ chamadas ao Inter
def _cred(con, conta_id) -> dict:
    r = con.execute("SELECT * FROM banco_api WHERE conta_id=?", (int(conta_id),)).fetchone()
    if not r or not r["pfx_path"] or not r["segredo_cifrado"]:
        raise ValueError("Esta conta ainda não tem as credenciais da API do banco.")
    return {**dict(r), "segredo": segredo.abrir(r["segredo_cifrado"]), "pfx_senha": segredo.abrir(r["pfx_senha_cifrada"])}


def _chamar(c, metodo, caminho, corpo=None, cabecalhos=None, form=False, executar=None):
    url = INTER[c.get("ambiente") or "producao"] + caminho
    if executar:                                   # testes: simula o banco
        return executar(metodo, url, corpo, cabecalhos or {})
    return sefaz.chamar_rest(c["pfx_path"], c["pfx_senha"], metodo, url, corpo, cabecalhos=cabecalhos, form=form, tls_sistema=True)


def _token(c, executar=None) -> str:
    t = _TOKENS.get(c["conta_id"])
    if t and t[1] > time.time() + 60:
        return t[0]
    corpo = urllib.parse.urlencode({"client_id": c["client_id"], "client_secret": c["segredo"], "grant_type": "client_credentials",
                                    "scope": "extrato.read"})
    codigo, resp = _chamar(c, "POST", "/oauth/v2/token", corpo, form=True, executar=executar)
    if codigo != 200:
        raise ValueError(f"O Inter recusou o acesso (HTTP {codigo}): {_msg(resp)} — confira Client ID, Client Secret, o certificado "
                         "e se a integração tem a permissão de extrato.")
    d = json.loads(resp)
    _TOKENS[c["conta_id"]] = (d["access_token"], time.time() + int(d.get("expires_in") or 3600))
    return d["access_token"]


def _msg(resp):
    try:
        d = json.loads(resp)
        return d.get("detail") or d.get("title") or d.get("message") or str(d)[:200]
    except ValueError:
        return (resp or "")[:200]


def _get(c, caminho, executar=None):
    cab = {"Authorization": "Bearer " + _token(c, executar)}
    if c.get("conta_corrente"):
        cab["x-conta-corrente"] = c["conta_corrente"]
    codigo, resp = _chamar(c, "GET", caminho, cabecalhos=cab, executar=executar)
    if codigo == 401:                               # token vencido antes da hora: pega outro e tenta uma vez
        _TOKENS.pop(c["conta_id"], None)
        cab["Authorization"] = "Bearer " + _token(c, executar)
        codigo, resp = _chamar(c, "GET", caminho, cabecalhos=cab, executar=executar)
    if codigo != 200:
        raise ValueError(f"O Inter não devolveu os dados (HTTP {codigo}): {_msg(resp)}")
    return json.loads(resp)


def linhas_inter(transacoes) -> list:
    """Transações da API -> linhas do extrato no padrão do CSV do Inter (Título: "descrição")."""
    out = []
    for t in transacoes or []:
        v = num(str(t.get("valor") or "0").replace(",", "."))
        if (t.get("tipoOperacao") or "").upper() == "D":
            v = -abs(v)
        else:
            v = abs(v)
        data = (t.get("dataEntrada") or t.get("dataTransacao") or t.get("dataInclusao") or "")[:10]
        if not data or abs(v) < 0.005:
            continue
        tit, desc = (t.get("titulo") or "").strip(), (t.get("descricao") or "").strip()
        out.append({"data": data, "descricao": f'{tit}: "{desc}"' if tit and desc else (tit or desc), "valor": round(v, 2)})
    return out


def sincronizar(con, conta_id, dias=DIAS_BUSCA, hoje=None, executar=None) -> dict:
    """Busca o extrato dos últimos `dias` e o saldo do dia (e o fechamento de ontem); grava só o que é novo."""
    from .banco_importacao import gravar_linhas
    if _banco_da_conta(con, conta_id) == "itau":
        from . import banco_itau
        return banco_itau.sincronizar(con, conta_id, dias=dias, hoje=hoje, executar=executar)
    hoje = hoje or dt.date.today()
    c = _cred(con, conta_id)
    try:
        ini = hoje - dt.timedelta(days=min(int(dias), 89))
        ext = _get(c, f"/banking/v2/extrato?dataInicio={ini.isoformat()}&dataFim={hoje.isoformat()}", executar)
        linhas = linhas_inter(ext.get("transacoes"))
        r = gravar_linhas(con, int(conta_id), f"API Inter {_agora()[:16].replace('T', ' ')}", linhas, registrar_sem_novas=False)
        s = _get(c, "/banking/v2/saldo", executar)                    # sem data: disponível + bloqueios + limite, agora
        bloq = sum(num(s.get(k)) for k in ("bloqueadoCheque", "bloqueadoJudicialmente", "bloqueadoAdministrativo"))
        _gravar_saldo(con, conta_id, hoje, num(s.get("disponivel")), bloq, num(s.get("limite")))
        ontem = hoje - dt.timedelta(days=1)
        if not con.execute("SELECT 1 FROM banco_saldo WHERE conta_id=? AND data=?", (int(conta_id), ontem.isoformat())).fetchone():
            so = _get(c, f"/banking/v2/saldo?dataSaldo={ontem.isoformat()}", executar)       # fechamento de ontem, uma vez
            _gravar_saldo(con, conta_id, ontem, num(so.get("disponivel")), None, None)
        _status(con, conta_id, None)
        return {"conta_id": int(conta_id), "lidas": len(linhas), "novas": r["novas"], "repetidas": r["repetidas"],
                "saldo": num(s.get("disponivel"))}
    except Exception as e:                                             # noqa: BLE001 — registra o motivo e devolve à tela
        _status(con, conta_id, str(e)[:400])
        raise


def _gravar_saldo(con, conta_id, data, saldo, bloq, limite):
    with db.WRITE_LOCK:
        con.execute("INSERT INTO banco_saldo (conta_id, data, saldo, bloqueado, limite, consultado_em) VALUES (?,?,?,?,?,?) "
                    "ON CONFLICT(conta_id, data) DO UPDATE SET saldo=excluded.saldo, bloqueado=COALESCE(excluded.bloqueado, banco_saldo.bloqueado), "
                    "limite=COALESCE(excluded.limite, banco_saldo.limite), consultado_em=excluded.consultado_em",
                    (int(conta_id), data.isoformat(), round(saldo, 2), bloq, limite, _agora()))
        con.commit()


def _status(con, conta_id, erro):
    with db.WRITE_LOCK:
        con.execute("UPDATE banco_api SET ultimo_sync=?, ultimo_erro=? WHERE conta_id=?", (_agora(), erro, int(conta_id)))
        con.commit()


def sincronizar_todas(con, executar=None) -> list:
    out = []
    with _TRAVA:                                                       # uma rodada por vez (rotina e botão juntos não duplicam)
        for r in con.execute("SELECT conta_id FROM banco_api WHERE ativo=1").fetchall():
            try:
                out.append(sincronizar(con, r["conta_id"], executar=executar))
            except Exception as e:                                     # noqa: BLE001 — uma conta com erro não para as outras
                out.append({"conta_id": r["conta_id"], "erro": str(e)})
    if con.execute("SELECT 1 FROM banco_boletos WHERE situacao='emitido' LIMIT 1").fetchone():
        from . import banco_itau                                     # boletos em aberto: pago no banco -> baixa aqui
        try:
            out.append({"boletos": banco_itau.atualizar_boletos(con, executar=executar)})
        except Exception as e:                                         # noqa: BLE001
            out.append({"boletos": {"erro": str(e)}})
    return out


# ------------------------------------------------------------------ rotina: 7h e de hora em hora (8h–18h), dia útil
def horario_de_buscar(agora: dt.datetime) -> str | None:
    """Rótulo do horário de busca em que `agora` cai (ex.: '2026-11-18 09h'), ou None fora da rotina."""
    if agora.weekday() >= 5 or not (7 <= agora.hour <= 18):
        return None
    return f"{agora:%Y-%m-%d} {agora.hour:02d}h"


def iniciar_rotina(stop: threading.Event):
    feito = {"rotulo": None}

    def laco():
        while not stop.wait(60):
            try:
                rot = horario_de_buscar(dt.datetime.now())
                if not rot or rot == feito["rotulo"]:
                    continue
                con = db.connect()
                try:
                    if con.execute("SELECT 1 FROM banco_api WHERE ativo=1 UNION ALL "
                                   "SELECT 1 FROM banco_boletos WHERE situacao='emitido' LIMIT 1").fetchone():
                        sincronizar_todas(con)
                finally:
                    con.close()
                feito["rotulo"] = rot
            except Exception:                                          # noqa: BLE001 — a rotina nunca derruba o servidor
                import traceback
                traceback.print_exc()

    t = threading.Thread(target=laco, daemon=True)
    t.start()
    return t
