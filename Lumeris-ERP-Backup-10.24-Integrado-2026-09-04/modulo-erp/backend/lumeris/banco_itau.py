"""Banco Itaú pela API (7/12/2026): extrato e saldo da conta corrente e boleto registrado com Pix (BoleCode).

Como o Itaú libera (o gerente pede; a Implantação Técnica Cash abre um protocolo por API e por CNPJ):
  - cada API (Extrato, Cobrança, Pix) chega com a sua CREDENCIAL (client_id) e um TOKEN provisório que vale 7 dias;
  - com os dois, o sistema gera aqui uma chave nova e pede ao Itaú o "certificado dinâmico" (vale 1 ano) — o Itaú
    devolve o certificado e o client_secret. A chave nunca sai deste computador (fica só dentro do .pfx protegido).
  - depois: OAuth2 client_credentials com o certificado (mTLS) em sts.itau.com.br e as chamadas com Bearer + x-itau-apikey.

ATENÇÃO: o portal do Itaú (devportal.itau.com.br) estava fora do ar quando isto foi escrito. Endereços e nomes de campos
vieram de integrações em uso (bibliotecas e exemplos públicos). Tudo o que pode mudar está em URLS e em _payload_boleto /
_eventos / _saldo_de; confira com a documentação que o Itaú mandar junto com as credenciais.
Na dúvida o sistema não inventa: guarda a última resposta do banco em dados/bancos/itau_<api>_<conta>.json para conferir."""
from __future__ import annotations

import datetime as dt
import json
import re
import secrets
import ssl
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

from . import config, db, segredo, sefaz
from .util import num

URLS = {
    "token": "https://sts.itau.com.br/api/oauth/token",
    "certificado": "https://sts.itau.com.br/seguranca/v1/certificado/solicitacao",
    "extrato": "https://account-statement.api.itau.com/account-statement/v1",
    "boleto_emitir": "https://api.itau.com.br/cash_management/v2/boletos",
    "boleto_consultar": "https://secure.api.cloud.itau.com.br/boletoscash/v2/boletos",
    "boleto_baixar": "https://api.itau.com.br/cash_management/v2/boletos/{id_boleto}/baixa",
}
SERVICOS = {"extrato": "Extrato e saldo", "cobranca": "Cobrança (boleto com Pix)", "pix": "Pix"}
# a credencial de uma API serve de reserva para a outra quando o Itaú liberou tudo numa credencial só
RESERVA = {"pix": "cobranca", "cobranca": "pix", "extrato": None}
CARTEIRA_PADRAO = "109"
ESPECIE_PADRAO = "99"              # 99 = diversos (o Itaú aceita 01 DM, 08 DS…); trocar na tela da cobrança se o banco pedir
DIAS_BUSCA = 7
_TOKENS: dict = {}                 # (conta_id, servico) -> (token, expira_em)
_TRAVA_BOLETOS = threading.Lock()


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _dir() -> Path:
    p = config.db_path().parent / "bancos"
    p.mkdir(parents=True, exist_ok=True)
    return p


def eh_itau(banco: str) -> bool:
    b = (banco or "").lower()
    return "itau" in b or "itaú" in b or b.strip() == "341"


def _conta(con, conta_id) -> dict:
    r = con.execute("SELECT * FROM contas_fin WHERE id=?", (int(conta_id),)).fetchone()
    if not r:
        raise ValueError("Conta não encontrada.")
    if not eh_itau(r["banco"]):
        raise ValueError("Esta conta não é do Itaú.")
    return dict(r)


def _so_dig(s) -> str:
    return "".join(ch for ch in str(s or "") if ch.isdigit())


# ------------------------------------------------------------------ dados da conta (agência, conta, carteira, Pix, multa/juros)
def cobranca(con, conta_id) -> dict:
    r = con.execute("SELECT * FROM banco_cobranca WHERE conta_id=?", (int(conta_id),)).fetchone()
    d = dict(r) if r else {}
    return {"agencia": d.get("agencia") or "", "conta": d.get("conta") or "", "carteira": d.get("carteira") or CARTEIRA_PADRAO,
            "chave_pix": d.get("chave_pix") or "", "multa_pct": d.get("multa_pct"), "juros_mes_pct": d.get("juros_mes_pct"),
            "especie": d.get("especie") or ESPECIE_PADRAO}


def salvar_cobranca(con, conta_id, d: dict) -> dict:
    _conta(con, conta_id)
    ag, cc = _so_dig(d.get("agencia")), _so_dig(d.get("conta"))
    if len(ag) != 4:
        raise ValueError("Agência: 4 números.")
    if not (2 <= len(cc) <= 8):
        raise ValueError("Conta: número com o dígito (ex.: 99421-6).")
    cart = _so_dig(d.get("carteira")) or CARTEIRA_PADRAO
    esp = _so_dig(d.get("especie")) or ESPECIE_PADRAO

    def pct(v, nome, teto):
        if v in (None, ""):
            return None
        x = num(v)
        if x < 0 or x > teto:
            raise ValueError(f"{nome}: entre 0 e {teto}%.")
        return round(x, 4) or None
    multa, juros = pct(d.get("multa_pct"), "Multa", 2), pct(d.get("juros_mes_pct"), "Juros ao mês", 10)
    with db.WRITE_LOCK:
        con.execute("INSERT INTO banco_cobranca (conta_id, agencia, conta, carteira, chave_pix, multa_pct, juros_mes_pct, especie, atualizado_em) "
                    "VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(conta_id) DO UPDATE SET agencia=excluded.agencia, conta=excluded.conta, "
                    "carteira=excluded.carteira, chave_pix=excluded.chave_pix, multa_pct=excluded.multa_pct, "
                    "juros_mes_pct=excluded.juros_mes_pct, especie=excluded.especie, atualizado_em=excluded.atualizado_em",
                    (int(conta_id), ag, f"{cc[:-1]}-{cc[-1]}", cart, (d.get("chave_pix") or "").strip(), multa, juros, esp, _agora()))
        con.commit()
    return cobranca(con, conta_id)


def _ids(cfg) -> tuple[str, str]:
    """(id_beneficiario, statement_id): agência(4) + conta(7, com zeros) + dígito — o formato que o Itaú usa nas duas APIs."""
    ag, cc = _so_dig(cfg.get("agencia")), _so_dig(cfg.get("conta"))
    if len(ag) != 4 or len(cc) < 2:
        raise ValueError("Preencha agência e conta do Itaú (botão API da conta, na Conciliação).")
    corpo = ag + cc[:-1].zfill(7) + cc[-1]
    return corpo, corpo


# ------------------------------------------------------------------ credenciais e certificado dinâmico
def credenciais(con, conta_id) -> dict:
    """Situação de cada API desta conta, sem segredo nenhum."""
    out = {}
    for s in SERVICOS:
        r = con.execute("SELECT client_id, titular, valido_ate, atualizado_em FROM banco_cred WHERE conta_id=? AND servico=?",
                        (int(conta_id), s)).fetchone()
        out[s] = {"nome": SERVICOS[s], "ativa": bool(r), "client_id": (r["client_id"] if r else "") or "",
                  "valido_ate": r["valido_ate"] if r else None, "atualizado_em": r["atualizado_em"] if r else None}
    return out


def _assunto(con, conta) -> str:
    raw = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", (conta["empresa"],)).fetchone()
    try:
        dados = json.loads(raw["dados"]) if raw else {}
    except ValueError:
        dados = {}
    limpo = lambda s: re.sub(r"[^A-Za-z0-9 .-]", "", str(s or ""))[:60].strip()        # noqa: E731 — sem vírgula/acento no assunto
    return limpo(dados.get("razao") or conta["empresa"]), limpo(dados.get("municipio") or "Sorocaba"), limpo(dados.get("uf") or "SP")


def _pedir_certificado(token_temporario: str, csr: str, abrir=None) -> str:
    """POST do CSR ao Itaú (sem certificado de cliente: é com ele que o certificado nasce). Devolve o texto da resposta."""
    req = urllib.request.Request(URLS["certificado"], data=csr.encode("utf-8"), method="POST",
                                 headers={"Content-Type": "text/plain", "Authorization": "Bearer " + token_temporario.strip()})
    abrir = abrir or (lambda r: urllib.request.urlopen(r, timeout=60, context=ssl.create_default_context()))
    try:
        with abrir(req) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        corpo = e.read().decode("utf-8", errors="replace")[:300]
        if e.code in (401, 403):
            raise ValueError("O Itaú recusou o token provisório: ele vale 7 dias e só pode ser usado uma vez. "
                             "Peça um novo à Implantação Técnica do Itaú.") from None
        raise ValueError(f"O Itaú não gerou o certificado (HTTP {e.code}): {corpo}") from None
    except urllib.error.URLError as e:
        raise ValueError(f"Sem acesso ao Itaú: {e.reason}") from None


def _ler_resposta_certificado(texto: str) -> tuple[str, str]:
    """(client_secret, certificado PEM) da resposta do Itaú — texto "Secret: …" + PEM, ou JSON."""
    try:
        d = json.loads(texto)
        sec = d.get("client_secret") or d.get("secret") or d.get("clientSecret")
        crt = d.get("certificate") or d.get("certificado") or ""
        if sec and "BEGIN CERTIFICATE" in crt:
            return sec, crt
    except (ValueError, AttributeError):
        pass
    m = re.search(r"secret\s*[:=]\s*\"?([A-Za-z0-9._~+/=-]+)", texto, re.I)
    c = re.search(r"-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----", texto, re.S)
    if not m or not c:
        raise ValueError("A resposta do Itaú não trouxe o certificado e a senha (client secret). Nada foi gravado.")
    return m.group(1), c.group(0)


def ativar(con, conta_id, servico, client_id, token_temporario, abrir=None, gerar_csr=None, para_pfx=None) -> dict:
    """Um botão: credencial + token provisório do e-mail do Itaú -> chave nova, certificado dinâmico, client_secret
    e .pfx protegido. Os parâmetros finais são para os testes simularem o banco e o Windows."""
    conta = _conta(con, conta_id)
    if servico not in SERVICOS:
        raise ValueError("Escolha qual API do Itaú esta credencial libera.")
    client_id, token_temporario = (client_id or "").strip(), (token_temporario or "").strip()
    if not client_id or not token_temporario:
        raise ValueError("Cole a CREDENCIAL e o TOKEN que vieram no e-mail do Itaú.")
    razao, cidade, uf = _assunto(con, conta)
    with tempfile.TemporaryDirectory() as tmp:
        chave = Path(tmp, "itau.key")
        csr = (gerar_csr or sefaz.gerar_csr)(f"CN={client_id}, OU={razao}, L={cidade}, S={uf}, C=BR", chave)
        sec, crt = _ler_resposta_certificado(_pedir_certificado(token_temporario, csr, abrir))
        senha = secrets.token_urlsafe(18)
        destino = _dir() / f"itau_{int(conta_id)}_{servico}.pfx"
        info = (para_pfx or sefaz.pem_para_pfx)(crt.encode(), chave.read_bytes(), destino, senha)
    with db.WRITE_LOCK:
        con.execute("INSERT INTO banco_cred (conta_id, servico, client_id, segredo_cifrado, pfx_path, pfx_senha_cifrada, titular, valido_ate, "
                    "atualizado_em) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(conta_id, servico) DO UPDATE SET client_id=excluded.client_id, "
                    "segredo_cifrado=excluded.segredo_cifrado, pfx_path=excluded.pfx_path, pfx_senha_cifrada=excluded.pfx_senha_cifrada, "
                    "titular=excluded.titular, valido_ate=excluded.valido_ate, atualizado_em=excluded.atualizado_em",
                    (int(conta_id), servico, client_id, segredo.proteger(sec), str(destino), segredo.proteger(senha),
                     (info or {}).get("titular"), (info or {}).get("valido_ate"), _agora()))
        con.commit()
    _TOKENS.pop((int(conta_id), servico), None)
    return credenciais(con, conta_id)


def _cred(con, conta_id, servico) -> dict:
    for s in (servico, RESERVA.get(servico)):
        if not s:
            continue
        r = con.execute("SELECT * FROM banco_cred WHERE conta_id=? AND servico=?", (int(conta_id), s)).fetchone()
        if r and r["pfx_path"] and r["segredo_cifrado"]:
            return {**dict(r), "segredo": segredo.abrir(r["segredo_cifrado"]), "pfx_senha": segredo.abrir(r["pfx_senha_cifrada"])}
    raise ValueError(f"Esta conta ainda não tem a credencial do Itaú para {SERVICOS[servico]}.")


# ------------------------------------------------------------------ chamadas
def _http(c, metodo, url, corpo=None, cab=None, form=False, executar=None):
    if executar:                                       # testes: simula o banco
        return executar(metodo, url, corpo, cab or {})
    return sefaz.chamar_rest(c["pfx_path"], c["pfx_senha"], metodo, url, corpo, cabecalhos=cab, form=form, tls_sistema=True)


def _msg(resp):
    try:
        d = json.loads(resp)
        if isinstance(d, dict):
            campos = d.get("campos") or d.get("fields") or []
            det = "; ".join(f'{x.get("campo") or x.get("field")}: {x.get("mensagem") or x.get("message")}' for x in campos if isinstance(x, dict))
            return (d.get("mensagem") or d.get("message") or d.get("detail") or d.get("title") or str(d)[:200]) + (f" ({det})" if det else "")
        return str(d)[:200]
    except ValueError:
        return (resp or "")[:200]


def _token(c, executar=None) -> str:
    k = (int(c["conta_id"]), c["servico"])
    t = _TOKENS.get(k)
    if t and t[1] > time.time() + 60:
        return t[0]
    corpo = urllib.parse.urlencode({"grant_type": "client_credentials", "client_id": c["client_id"], "client_secret": c["segredo"]})
    codigo, resp = _http(c, "POST", URLS["token"], corpo, form=True, executar=executar)
    if codigo != 200:
        raise ValueError(f"O Itaú recusou o acesso (HTTP {codigo}): {_msg(resp)} — confira se a credencial está ativa "
                         "(o Itaú leva até 2 dias úteis para liberar depois de gerar o certificado).")
    d = json.loads(resp)
    _TOKENS[k] = (d["access_token"], time.time() + int(d.get("expires_in") or 300))
    return d["access_token"]


def _cab(c, executar=None) -> dict:
    return {"Authorization": "Bearer " + _token(c, executar), "x-itau-apikey": c["client_id"],
            "x-itau-correlationID": str(uuid.uuid4()), "x-itau-flowID": str(uuid.uuid4())}


def _api(c, metodo, url, corpo=None, executar=None, aceitos=(200,)):
    codigo, resp = _http(c, metodo, url, json.dumps(corpo) if corpo is not None else None, _cab(c, executar), executar=executar)
    if codigo == 401:                                  # token vencido antes da hora: pega outro e tenta uma vez
        _TOKENS.pop((int(c["conta_id"]), c["servico"]), None)
        codigo, resp = _http(c, metodo, url, json.dumps(corpo) if corpo is not None else None, _cab(c, executar), executar=executar)
    return codigo, resp


def _guardar(nome, conta_id, resp):
    try:
        (_dir() / f"itau_{nome}_{int(conta_id)}.json").write_text(resp or "", encoding="utf-8")
    except OSError:
        pass


# ------------------------------------------------------------------ extrato e saldo
_K_VALOR = ("amount", "value", "valor", "transaction_amount", "event_amount", "valor_lancamento")
_K_DATA = ("date", "event_date", "transaction_date", "booking_date", "data", "data_lancamento", "accounting_date")
_K_DESC = ("description", "event_description", "descricao", "title", "history", "historico", "complement", "complemento")
_K_TIPO = ("credit_debit_type", "credit_debit_indicator", "indicator", "nature", "type", "tipo", "operation_type")


def _primeiro(d, chaves):
    for k in chaves:
        if k in d and d[k] not in (None, ""):
            v = d[k]
            if isinstance(v, dict):                    # {"amount": {"value": 10.5, "currency": "BRL"}}
                v = v.get("value") if "value" in v else v.get("amount")
            return v
    return None


def _eventos(d) -> list:
    """Todos os lançamentos da resposta do extrato, onde quer que estejam (data -> [ {events: [...]} ] ou parecido)."""
    achados = []

    def andar(x):
        if isinstance(x, dict):
            if _primeiro(x, _K_VALOR) is not None and _primeiro(x, _K_DATA):
                achados.append(x)
                return
            for v in x.values():
                andar(v)
        elif isinstance(x, list):
            for v in x:
                andar(v)
    andar(d)
    return achados


def linhas_itau(resposta) -> list:
    out = []
    for e in _eventos(resposta):
        v = num(str(_primeiro(e, _K_VALOR)).replace(",", ".")) if not isinstance(_primeiro(e, _K_VALOR), (int, float)) else float(_primeiro(e, _K_VALOR))
        tipo = str(_primeiro(e, _K_TIPO) or "").strip().lower()
        if tipo in ("d", "debit", "debito", "débito", "saida", "saída") or tipo.startswith("deb"):
            v = -abs(v)
        elif tipo in ("c", "credit", "credito", "crédito", "entrada") or tipo.startswith("cred"):
            v = abs(v)
        data = str(_primeiro(e, _K_DATA))[:10]
        if not re.match(r"\d{4}-\d{2}-\d{2}$", data) or abs(v) < 0.005:
            continue
        out.append({"data": data, "descricao": str(_primeiro(e, _K_DESC) or "Itaú").strip()[:200], "valor": round(v, 2)})
    return out


def _saldo_de(d):
    """Saldo disponível da resposta de /balances (procura o primeiro campo com cara de saldo disponível)."""
    chaves = ("available_amount", "available_balance", "availableAmount", "saldo_disponivel", "available", "balance", "amount")
    achado = []

    def andar(x):
        if achado:
            return
        if isinstance(x, dict):
            for k in chaves:
                if k in x and x[k] not in (None, ""):
                    v = x[k]
                    if isinstance(v, dict):
                        v = v.get("value") if "value" in v else v.get("amount")
                    if v not in (None, "") and not isinstance(v, (dict, list)):
                        achado.append(num(str(v).replace(",", ".")) if not isinstance(v, (int, float)) else float(v))
                        return
            for v in x.values():
                andar(v)
        elif isinstance(x, list):
            for v in x:
                andar(v)
    andar(d)
    return achado[0] if achado else None


def sincronizar(con, conta_id, dias=DIAS_BUSCA, hoje=None, executar=None) -> dict:
    from .banco_api import _gravar_saldo, _status
    from .banco_importacao import gravar_linhas
    hoje = hoje or dt.date.today()
    try:
        c = {**_cred(con, conta_id, "extrato"), "servico": "extrato"}
        _, sid = _ids(cobranca(con, conta_id))
        ini = hoje - dt.timedelta(days=min(int(dias), 89))
        linhas, pagina = [], 1
        while True:
            q = urllib.parse.urlencode({"type": "current_account", "start_date": ini.isoformat(), "end_date": hoje.isoformat(),
                                        "page_size": 200, "page": pagina})
            codigo, resp = _api(c, "GET", f'{URLS["extrato"]}/statements/{sid}?{q}', executar=executar)
            if codigo != 200:
                raise ValueError(f"O Itaú não devolveu o extrato (HTTP {codigo}): {_msg(resp)}")
            _guardar("extrato", conta_id, resp)
            d = json.loads(resp)
            novas = linhas_itau(d)
            linhas += novas
            pag = d.get("pagination") or d.get("paginacao") or {} if isinstance(d, dict) else {}
            total = int(num(pag.get("total_pages") or pag.get("totalPages") or pag.get("total_paginas") or 1))
            if pagina >= total or not novas or pagina >= 20:
                break
            pagina += 1
        r = gravar_linhas(con, int(conta_id), f"API Itaú {_agora()[:16].replace('T', ' ')}", linhas, registrar_sem_novas=False)
        codigo, resp = _api(c, "GET", f'{URLS["extrato"]}/balances', executar=executar)
        saldo = None
        if codigo == 200:
            _guardar("saldo", conta_id, resp)
            saldo = _saldo_de(json.loads(resp))
            if saldo is not None:
                _gravar_saldo(con, conta_id, hoje, saldo, None, None)
        _status(con, conta_id, None if saldo is not None else "Extrato lido; o saldo não veio no formato esperado (conferir).")
        return {"conta_id": int(conta_id), "lidas": len(linhas), "novas": r["novas"], "repetidas": r["repetidas"], "saldo": saldo}
    except Exception as e:                                             # noqa: BLE001 — registra o motivo e devolve à tela
        _status(con, conta_id, str(e)[:400])
        raise


# ------------------------------------------------------------------ boletos com Pix
def _valor17(v) -> str:
    return str(int(round(num(v) * 100))).zfill(17)


def _pct12(p) -> str:
    return str(int(round(num(p) * 100000))).zfill(12)


def _pagador(con, origem, ref, cliente) -> dict:
    from .fiscal_cadastros import _jl, _nome_chave, cliente_do_projeto
    if origem in ("instalacao", "manutencao", "continua", "seguros"):
        tom = cliente_do_projeto(con, origem, ref).get("tomador") or {}
    else:
        tom, chave = {"nome": cliente}, _nome_chave(re.sub(r"\s*\([^)]*\)\s*$", "", cliente or ""))
        for t in con.execute("SELECT * FROM fiscal_tomadores ORDER BY atualizado_em DESC"):
            if chave and _nome_chave(t["nome"]) == chave:
                tom = {**_jl(t["dados"], {}), "nome": t["nome"], "cpf_cnpj": t["cpf_cnpj"]}
                break
    doc = _so_dig(tom.get("cpf_cnpj"))
    falta = [n for n, ok in (("CPF/CNPJ", len(doc) in (11, 14)), ("CEP", len(_so_dig(tom.get("cep"))) == 8),
                             ("endereço", tom.get("logradouro")), ("cidade", tom.get("municipio")), ("UF", tom.get("uf"))) if not ok]
    if falta:
        raise ValueError(f'Cadastro do cliente "{tom.get("nome") or cliente}" incompleto para o boleto: falta {", ".join(falta)}. '
                         "Complete em Projetos › Clientes e gere de novo.")
    return {"nome": str(tom.get("nome") or cliente)[:50], "doc": doc, "logradouro": f'{tom.get("logradouro")}, {tom.get("numero") or "SN"}'[:45],
            "bairro": str(tom.get("bairro") or "")[:15], "cidade": str(tom.get("municipio"))[:20], "uf": str(tom.get("uf")).upper()[:2],
            "cep": _so_dig(tom.get("cep")), "email": tom.get("email") or ""}


def _payload_boleto(cfg, id_benef, nosso, valor, venc, pag, seu_numero, hoje) -> dict:
    """Corpo do POST /boletos (Cobrança v2, BoleCode). Valores em centavos com 17 dígitos; percentuais com 12 (5 decimais)."""
    pessoa = {"nome_pessoa": pag["nome"], "tipo_pessoa": (
        {"codigo_tipo_pessoa": "F", "numero_cadastro_pessoa_fisica": pag["doc"]} if len(pag["doc"]) == 11
        else {"codigo_tipo_pessoa": "J", "numero_cadastro_nacional_pessoa_juridica": pag["doc"]})}
    dado = {
        "descricao_instrumento_cobranca": "boleto_pix" if cfg.get("chave_pix") else "boleto",
        "tipo_boleto": "a vista", "codigo_carteira": cfg.get("carteira") or CARTEIRA_PADRAO,
        "valor_total_titulo": _valor17(valor), "codigo_especie": cfg.get("especie") or ESPECIE_PADRAO,
        "data_emissao": hoje.isoformat(),
        "pagador": {"pessoa": pessoa, "endereco": {"nome_logradouro": pag["logradouro"], "nome_bairro": pag["bairro"],
                                                   "nome_cidade": pag["cidade"], "sigla_UF": pag["uf"], "numero_CEP": pag["cep"]}},
        "dados_individuais_boleto": [{"numero_nosso_numero": nosso, "data_vencimento": venc, "valor_titulo": _valor17(valor),
                                      "texto_uso_beneficiario": seu_numero[:25], "texto_seu_numero": seu_numero[:10]}],
        "recebimento_divergente": {"codigo_tipo_autorizacao": "03"},           # não aceita valor diferente
    }
    if cfg.get("multa_pct"):
        dado["multa"] = {"codigo_tipo_multa": "02", "quantidade_dias_multa": 1, "percentual_multa": _pct12(cfg["multa_pct"])}
    if cfg.get("juros_mes_pct"):
        dado["juros"] = {"codigo_tipo_juros": "90", "quantidade_dias_juros": 1, "percentual_juros": _pct12(cfg["juros_mes_pct"])}
    corpo = {"etapa_processo_boleto": "efetivacao", "beneficiario": {"id_beneficiario": id_benef}, "dado_boleto": dado}
    if cfg.get("chave_pix"):
        corpo["dados_qrcode"] = {"chave": cfg["chave_pix"]}
    return corpo


def _achar(d, chaves):
    """Primeiro valor de qualquer uma das chaves, em qualquer nível da resposta."""
    if isinstance(d, dict):
        for k in chaves:
            if d.get(k) not in (None, "", [], {}):
                return d[k]
        for v in d.values():
            r = _achar(v, chaves)
            if r not in (None, ""):
                return r
    elif isinstance(d, list):
        for v in d:
            r = _achar(v, chaves)
            if r not in (None, ""):
                return r
    return None


def _titulo(con, origem, ref, n, hoje):
    from .contas_titulos import _montar
    tits, _, _ = _montar(con, hoje)
    for t in tits:
        if t["origem"] == origem and str(t["ref"]) == str(ref) and int(t["n"] or 0) == int(n or 0) and t["tipo"] == "receber":
            return t
    raise ValueError("Conta a receber não encontrada (pode ter sido baixada ou reprogramada). Atualize a tela.")


def _conta_cobranca(con, empresa, conta_id=None) -> int:
    """A conta Itaú da empresa do título que tem a cobrança ligada. Uma só: o boleto sai dela sem perguntar."""
    ids = [r["conta_id"] for r in con.execute(
        "SELECT b.conta_id FROM banco_cobranca b JOIN contas_fin c ON c.id=b.conta_id WHERE c.ativa=1 AND UPPER(c.empresa)=UPPER(?)",
        (empresa or "",))]
    ids = [i for i in ids if con.execute("SELECT 1 FROM banco_cred WHERE conta_id=? AND servico IN ('cobranca','pix')", (i,)).fetchone()]
    if conta_id not in (None, ""):
        if int(conta_id) not in ids:
            raise ValueError("Esta conta não está pronta para boleto (credencial de Cobrança do Itaú e dados da conta).")
        return int(conta_id)
    if not ids:
        raise ValueError(f"A {empresa or 'empresa'} ainda não tem conta Itaú pronta para boleto: ative a credencial de Cobrança "
                         "na Conciliação (botão API da conta Itaú).")
    return ids[0]


def emitir(con, origem, ref, n, vencimento=None, conta_id=None, hoje=None, executar=None) -> dict:
    """Registra no Itaú o boleto (com Pix, se a conta tem chave Pix) de uma conta a receber em aberto."""
    from . import trilha
    hoje = hoje or dt.date.today()
    t = _titulo(con, origem, ref, n, hoje)
    if t["status"] == "Baixado":
        raise ValueError("Esta conta já foi recebida.")
    if t["valor"] <= 0:
        raise ValueError("Conta sem valor.")
    venc = vencimento or t.get("data_efetiva")
    if not venc:
        raise ValueError("Informe o vencimento do boleto.")
    try:
        venc_d = dt.date.fromisoformat(str(venc)[:10])
    except ValueError:
        raise ValueError("Vencimento inválido.") from None
    if venc_d < hoje:
        raise ValueError("O vencimento já passou: escolha uma data a partir de hoje.")
    cid = _conta_cobranca(con, t["empresa"], conta_id)
    cfg = cobranca(con, cid)
    id_benef, _ = _ids(cfg)
    pag = _pagador(con, origem, ref, t["cliente"])
    c = {**_cred(con, cid, "cobranca"), "servico": "cobranca"}
    seu = f"{origem[:3].upper()}{ref}-{n}"
    with db.WRITE_LOCK:                                 # reserva o nosso número e trava o título (índice ux_boleto_ativo)
        ult = con.execute("SELECT MAX(CAST(nosso_numero AS INTEGER)) FROM banco_boletos WHERE conta_id=?", (cid,)).fetchone()[0]
        nosso = str(int(ult or 0) + 1).zfill(8)
        try:
            cur = con.execute("INSERT INTO banco_boletos (conta_id, origem, ref, n, nosso_numero, valor, vencimento, emissao, pagador, descricao, "
                              "situacao, criado_em, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                              (cid, origem, str(ref), int(n or 0), nosso, t["valor"], venc_d.isoformat(), hoje.isoformat(),
                               json.dumps(pag, ensure_ascii=False), t["descricao"], "pendente", _agora(), _agora()))
        except Exception as e:                                         # noqa: BLE001 — sqlite e postgres têm erros diferentes
            con.rollback()
            if "unique" in str(e).lower() or "ux_boleto_ativo" in str(e):
                raise ValueError("Esta conta a receber já tem um boleto ativo. Cancele o anterior para gerar outro.") from None
            raise
        bid = cur.lastrowid
        con.commit()
    corpo = _payload_boleto(cfg, id_benef, nosso, t["valor"], venc_d.isoformat(), pag, seu, hoje)
    try:
        codigo, resp = _api(c, "POST", URLS["boleto_emitir"], corpo, executar=executar)
        _guardar("boleto", cid, resp)
        if codigo not in (200, 201):
            raise ValueError(f"O Itaú não registrou o boleto (HTTP {codigo}): {_msg(resp)}")
        d = json.loads(resp)
    except Exception as e:                                             # noqa: BLE001 — libera o título e mostra o motivo
        with db.WRITE_LOCK:
            con.execute("UPDATE banco_boletos SET situacao='erro', erro=?, atualizado_em=? WHERE id=?", (str(e)[:400], _agora(), bid))
            con.commit()
        raise
    campos = {"id_boleto": _achar(d, ("id_boleto", "id_boleto_individual")),
              "linha_digitavel": _achar(d, ("numero_linha_digitavel", "linha_digitavel")),
              "codigo_barras": _achar(d, ("codigo_barras",)), "pix_emv": _achar(d, ("emv", "pix_copia_e_cola", "copia_e_cola")),
              "txid": _achar(d, ("txid",))}
    with db.WRITE_LOCK:
        con.execute("UPDATE banco_boletos SET id_boleto=?, linha_digitavel=?, codigo_barras=?, pix_emv=?, txid=?, situacao='emitido', "
                    "resposta=?, atualizado_em=? WHERE id=?", (*[str(v) if v is not None else None for v in campos.values()],
                                                             resp[:20000], _agora(), bid))
        trilha.registrar(con, "boleto emitido", origem, ref, None, {"n": int(n or 0), "nosso_numero": nosso, "valor": t["valor"],
                                                                     "vencimento": venc_d.isoformat(), "conta_id": cid})
        con.commit()
    return boleto(con, bid)


def boleto(con, bid) -> dict:
    r = con.execute("SELECT * FROM banco_boletos WHERE id=?", (int(bid),)).fetchone()
    if not r:
        raise ValueError("Boleto não encontrado.")
    d = dict(r)
    d.pop("resposta", None)
    d["pagador"] = json.loads(d["pagador"] or "{}")
    return d


def boletos_ativos(con) -> dict:
    """chave do título -> boleto mais recente (para a lista de Contas a receber)."""
    out = {}
    for r in con.execute("SELECT id, origem, ref, n, situacao, nosso_numero, vencimento, valor, pago_em, linha_digitavel, pix_emv "
                         "FROM banco_boletos WHERE situacao IN ('emitido','pago') ORDER BY id"):
        out[f'{r["origem"]}:{r["ref"]}:{r["n"]}'] = dict(r)
    return out


def _id_boleto(con, b) -> str:
    if b.get("id_boleto"):
        return b["id_boleto"]
    id_benef, _ = _ids(cobranca(con, b["conta_id"]))
    return id_benef + (cobranca(con, b["conta_id"])["carteira"]) + b["nosso_numero"]


def consultar(con, bid, executar=None) -> dict:
    """Pergunta ao Itaú a situação do boleto; pago -> dá baixa na conta a receber (data e valor do banco)."""
    from . import contas, trilha
    b = boleto(con, bid)
    if b["situacao"] != "emitido":
        return b
    cfg = cobranca(con, b["conta_id"])
    id_benef, _ = _ids(cfg)
    c = {**_cred(con, b["conta_id"], "cobranca"), "servico": "cobranca"}
    q = urllib.parse.urlencode({"id_beneficiario": id_benef, "codigo_carteira": cfg["carteira"], "nosso_numero": b["nosso_numero"]})
    codigo, resp = _api(c, "GET", f'{URLS["boleto_consultar"]}?{q}', executar=executar)
    if codigo != 200:
        raise ValueError(f"O Itaú não respondeu a consulta do boleto (HTTP {codigo}): {_msg(resp)}")
    d = json.loads(resp)
    sit = str(_achar(d, ("situacao_geral_boleto", "status_boleto", "situacao")) or "").lower()
    if "pag" in sit or "liquid" in sit:
        pago_em = str(_achar(d, ("data_inclusao_pagamento", "data_pagamento", "data_credito")) or dt.date.today().isoformat())[:10]
        v = _achar(d, ("valor_pago_total_cobranca", "valor_pago", "valor_total_pago"))
        valor = (num(v) / 100 if isinstance(v, str) and v.isdigit() and len(v) >= 10 else num(v)) if v not in (None, "") else b["valor"]
        with db.WRITE_LOCK:
            con.execute("UPDATE banco_boletos SET situacao='pago', pago_em=?, valor_pago=?, atualizado_em=? WHERE id=? AND situacao='emitido'",
                        (pago_em, valor, _agora(), b["id"]))
            con.commit()
        try:
            t = _titulo(con, b["origem"], b["ref"], b["n"], dt.date.today())
            if t["status"] != "Baixado":
                contas.baixar(con, b["origem"], b["ref"], b["n"], pago_em, valor)
        except ValueError:
            pass                                                       # já recebido/reprogramado: o boleto fica como pago
    elif "baix" in sit or "cancel" in sit:
        with db.WRITE_LOCK:
            con.execute("UPDATE banco_boletos SET situacao='baixado', atualizado_em=? WHERE id=?", (_agora(), b["id"]))
            trilha.registrar(con, "boleto baixado no banco", b["origem"], b["ref"], None, {"nosso_numero": b["nosso_numero"]})
            con.commit()
    return boleto(con, bid)


def cancelar(con, bid, executar=None) -> dict:
    """Pede a baixa (cancelamento) do boleto no Itaú; o título volta a poder ter boleto novo."""
    from . import trilha
    b = boleto(con, bid)
    if b["situacao"] == "pago":
        raise ValueError("Boleto já pago: não dá para cancelar.")
    if b["situacao"] == "emitido":
        c = {**_cred(con, b["conta_id"], "cobranca"), "servico": "cobranca"}
        codigo, resp = _api(c, "PATCH", URLS["boleto_baixar"].format(id_boleto=_id_boleto(con, b)), {}, executar=executar)
        if codigo not in (200, 204):
            raise ValueError(f"O Itaú não cancelou o boleto (HTTP {codigo}): {_msg(resp)}")
    with db.WRITE_LOCK:
        con.execute("UPDATE banco_boletos SET situacao='baixado', atualizado_em=? WHERE id=?", (_agora(), b["id"]))
        trilha.registrar(con, "boleto cancelado", b["origem"], b["ref"], None, {"nosso_numero": b["nosso_numero"]})
        con.commit()
    return boleto(con, bid)


def atualizar_boletos(con, executar=None) -> dict:
    """Rotina: consulta os boletos em aberto (do mais antigo ao mais novo). Um com erro não para os outros."""
    feitos = {"consultados": 0, "pagos": 0, "erros": 0}
    with _TRAVA_BOLETOS:
        for r in con.execute("SELECT id FROM banco_boletos WHERE situacao='emitido' ORDER BY vencimento").fetchall():
            try:
                b = consultar(con, r["id"], executar=executar)
                feitos["consultados"] += 1
                feitos["pagos"] += b["situacao"] == "pago"
            except Exception:                                          # noqa: BLE001
                feitos["erros"] += 1
    return feitos
