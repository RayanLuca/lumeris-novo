"""Bloco Fiscal – cadastros e acesso aos dados: configuração fiscal das empresas, modelos de nota, dados fiscais dos
produtos, certificado A1, integrações (provedores), tomadores e o registro de eventos. É aqui que fica o SQL dos
cadastros fiscais (o das notas emitidas está no fiscal.py e o das recebidas no fiscal_recebidas.py); para a futura troca
de banco, veja PONTOS_POSTGRES.md.
Separado do fiscal.py em 16/11/2026 sem mudar comportamento; o fiscal.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import base64
import datetime as dt
import re
import secrets
from pathlib import Path

from . import config, db, segredo
from .util import norm_empresa, num, parse_date
from .fiscal_regras import (
    CADASTRO_NOTAS, CADASTRO_REV, CAMPOS_EMPRESA, CATEGORIAS_VENDA, EMPRESAS, MODELO_NFE_LUMERIS, MODELOS_INICIAIS,
    PADRAO_EMPRESA, PROVEDORES, SERVICOS, TEXTO_ISENCAO_PR, TEXTO_ISENCAO_SP, _agora, _cat, _fiscal_produto, _jl, _js,
    cnpj_ok, so_digitos)


# ------------------------------------------------------------------ empresas (dados fiscais)
def empresa_cfg(con, emp) -> dict:
    emp = norm_empresa(emp, "ILUMINAR")
    r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", (emp,)).fetchone()
    base = {"empresa": emp, "ambiente": "homologacao", "uf": "SP", "municipio": "Sorocaba", "cod_municipio": "3552205",
            "nfse_serie": "1", "nfe_serie": "1", "nfe_natureza": "Venda de mercadoria", "nfe_cfop_dentro": "5102",
            "nfe_cfop_fora": "6102", "cbs_pct": 0.9, "ibs_pct": 0.1, **PADRAO_EMPRESA.get(emp, {})}
    base["nfe_cst"] = "102" if base.get("crt") == "1" else "00"
    if r:
        base.update(_jl(r["dados"], {}))
    return base


def salvar_empresa(con, emp, d):
    emp = norm_empresa(emp, "ILUMINAR")
    atual = empresa_cfg(con, emp)
    for k in CAMPOS_EMPRESA:
        if k in d:
            atual[k] = d[k]
    for k in ("cnpj", "cep", "cod_municipio", "ie", "im"):
        if atual.get(k) and k != "ie":
            atual[k] = so_digitos(atual[k])
    if atual.get("cnpj") and not cnpj_ok(atual["cnpj"]):
        raise ValueError("CNPJ da empresa inválido (confira os dígitos).")
    if atual.get("ambiente") not in ("homologacao", "producao"):
        atual["ambiente"] = "homologacao"
    with db.WRITE_LOCK:
        con.execute("INSERT INTO fiscal_empresas (empresa, dados, atualizado_em) VALUES (?,?,?) ON CONFLICT(empresa) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
                    (emp, _js(atual), _agora()))
        con.commit()
    return atual


# ------------------------------------------------------------------ modelos de nota (dados fiscais gravados)
def _semear_modelos(con):
    """Primeira vez: grava os três modelos das notas reais. A cada revisão do cadastro, completa o que estiver vazio."""
    if not con.execute("SELECT 1 FROM fiscal_modelos LIMIT 1").fetchone():
        with db.transacao_imediata(con):      # duas telas abrindo juntas na 1ª vez: confere de novo lá dentro e semeia uma vez
            if not con.execute("SELECT 1 FROM fiscal_modelos LIMIT 1").fetchone():
                for m in MODELOS_INICIAIS:
                    con.execute("INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES (?,?,?,?,1,1,?)",
                                (m["empresa"], m["tipo"], m["nome"], _js(m["dados"]), _agora()))
                con.execute("INSERT INTO params (chave, valor) VALUES ('fiscal_modelo_nfe_lumeris', '1') ON CONFLICT DO NOTHING")
    # bancos que já tinham os modelos: a NF-e de produto da Lumeris entra uma única vez (a marca em params garante)
    if not con.execute("SELECT 1 FROM params WHERE chave='fiscal_modelo_nfe_lumeris'").fetchone():
        with db.transacao_imediata(con):
            if con.execute("INSERT INTO params (chave, valor) VALUES ('fiscal_modelo_nfe_lumeris', '1') ON CONFLICT DO NOTHING").rowcount == 1:
                m = MODELO_NFE_LUMERIS
                padrao = 0 if con.execute("SELECT 1 FROM fiscal_modelos WHERE empresa='LUMERIS' AND tipo='NFE' AND padrao=1").fetchone() else 1
                con.execute("INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES (?,?,?,?,?,1,?)",
                            (m["empresa"], m["tipo"], m["nome"], _js(m["dados"]), padrao, _agora()))
    for r in con.execute("SELECT id, dados FROM fiscal_modelos WHERE tipo='NFE'").fetchall():     # só se o texto não foi editado
        d = _jl(r["dados"], {})
        novo = dict(d)
        if any(t in (d.get("info_legal") or "") for t in (TEXTO_ISENCAO_SP, TEXTO_ISENCAO_PR)):
            # 17/11/2026: texto fixo de isenção sai do modelo; a emissão escreve o do artigo de cada item isento
            txt = d["info_legal"].replace(TEXTO_ISENCAO_SP, "").replace(TEXTO_ISENCAO_PR, "")
            novo["info_legal"] = " ".join(txt.split())
        novo.setdefault("operacao", "venda")
        novo.setdefault("variante", 0)
        if novo != d:
            with db.WRITE_LOCK:
                con.execute("UPDATE fiscal_modelos SET dados=?, atualizado_em=? WHERE id=?", (_js(novo), _agora(), r["id"]))
                con.commit()
    for r in con.execute("SELECT id, dados FROM fiscal_modelos WHERE tipo='NFSE'").fetchall():
        d = _jl(r["dados"], {})
        if d.get("local_prestacao") != "tomador":
            with db.WRITE_LOCK:
                con.execute("UPDATE fiscal_modelos SET dados=? WHERE id=?", (_js({**d, "local_prestacao": "tomador"}), r["id"]))
                con.commit()
    for emp, cad in CADASTRO_NOTAS.items():
        cfg = empresa_cfg(con, emp)
        if int(num(cfg.get("cadastro_rev"))) >= CADASTRO_REV:
            continue
        novos = {k: v for k, v in cad.items() if not str(cfg.get(k) or "").strip()}
        salvar_empresa(con, emp, {**novos, "cadastro_rev": CADASTRO_REV})


def modelos(con, todos=False) -> list:
    _semear_modelos(con)
    sql = "SELECT * FROM fiscal_modelos" + ("" if todos else " WHERE ativo=1") + " ORDER BY empresa, tipo DESC, padrao DESC, nome"
    return [{"id": r["id"], "empresa": r["empresa"], "tipo": r["tipo"], "nome": r["nome"], "padrao": bool(r["padrao"]),
             "ativo": bool(r["ativo"]), "dados": _jl(r["dados"], {}), "atualizado_em": r["atualizado_em"]} for r in con.execute(sql)]


def salvar_modelo(con, d, mid=None):
    emp = norm_empresa(d.get("empresa"), "ILUMINAR")
    tipo = "NFE" if d.get("tipo") == "NFE" else "NFSE"
    nome = (d.get("nome") or "").strip()
    dados = d.get("dados") or {}
    if not nome:
        raise ValueError("Dê um nome ao modelo.")
    if tipo == "NFE":
        if dados.get("ncm") and len(so_digitos(dados.get("ncm"))) != 8:
            raise ValueError("NCM deve ter 8 dígitos.")
        for k in ("cfop_dentro", "cfop_fora"):
            if dados.get(k) and len(so_digitos(dados.get(k))) != 4:
                raise ValueError("CFOP deve ter 4 dígitos (dentro e fora do estado).")
    elif not str(dados.get("cod_trib") or "").strip():
        raise ValueError("Informe o código de tributação do serviço.")
    _semear_modelos(con)
    with db.WRITE_LOCK:
        if d.get("padrao"):
            con.execute("UPDATE fiscal_modelos SET padrao=0 WHERE empresa=? AND tipo=?", (emp, tipo))
        if mid:
            con.execute("UPDATE fiscal_modelos SET empresa=?, tipo=?, nome=?, dados=?, padrao=?, ativo=1, atualizado_em=? WHERE id=?",
                        (emp, tipo, nome, _js(dados), 1 if d.get("padrao") else 0, _agora(), mid))
        else:
            mid = con.execute("INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES (?,?,?,?,?,1,?)",
                              (emp, tipo, nome, _js(dados), 1 if d.get("padrao") else 0, _agora())).lastrowid
        con.commit()
    return mid


def excluir_modelo(con, mid):
    """Só desativa: as notas já feitas guardam a própria cópia dos dados fiscais."""
    with db.WRITE_LOCK:
        con.execute("UPDATE fiscal_modelos SET ativo=0, padrao=0, atualizado_em=? WHERE id=?", (_agora(), mid))
        con.commit()


def produtos_venda(con) -> list:
    """Itens ativos das categorias vendáveis, com saldo, custo médio, os dados fiscais gravados e (desde 17/11/2026) a
    regra fiscal resolvida por empresa (`regra`: valores, fonte e pendências — ver fiscal_produtos)."""
    from . import estoque, fiscal_produtos
    linhas = {r["item_id"]: _jl(r["dados"], {}) for r in con.execute("SELECT * FROM fiscal_produtos")}
    cfgs = {e: empresa_cfg(con, e) for e in EMPRESAS}
    lr = fiscal_produtos.regras(con)
    return [{"id": i["id"], "codigo": i["codigo"], "nome": i["nome"], "categoria": i["categoria"], "saldo": i["saldo"],
             "custo_medio": i["custo_medio"], "fiscal": _fiscal_produto(linhas.get(i["id"])),
             "regra": {e: fiscal_produtos.resolver(linhas.get(i["id"]) or {}, e, cfgs[e], lr) for e in EMPRESAS}}
            for i in estoque.itens(con) if i["ativo"] and _cat(i["categoria"]) in CATEGORIAS_VENDA]


def salvar_produto_fiscal(con, item_id, d, empresa="ILUMINAR"):
    item_id = int(item_id)
    emp = norm_empresa(empresa or d.get("empresa"), "ILUMINAR")
    if not con.execute("SELECT 1 FROM estoque_itens WHERE id=?", (item_id,)).fetchone():
        raise ValueError("Produto não encontrado no estoque.")
    ncm = so_digitos(d.get("ncm"))
    if len(ncm) != 8:
        raise ValueError("NCM deve ter 8 dígitos.")
    r = con.execute("SELECT dados FROM fiscal_produtos WHERE item_id=?", (item_id,)).fetchone()
    dados = _jl(r["dados"], {}) if r else {}
    dados.update({"ncm": ncm, "un": (d.get("un") or "UN").strip().upper()[:6], "origem": so_digitos(d.get("origem"))[:1] or "0"})
    sit = {"cst": so_digitos(d.get("cst"))[:3], "aliq_icms": num(d.get("aliq_icms"))}
    if emp == "ILUMINAR":
        dados.update(sit)                       # formato antigo, mantido
    else:
        dados.setdefault("empresas", {})[emp] = sit
    with db.WRITE_LOCK:
        con.execute("INSERT INTO fiscal_produtos (item_id, dados, atualizado_em) VALUES (?,?,?) ON CONFLICT(item_id) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
                    (item_id, _js(dados), _agora()))
        con.commit()
    return dados


def _lembrar_produtos(con, itens, emp="ILUMINAR"):
    """Desde 17/11/2026 o cadastro do produto (Configuração fiscal › Produtos) é quem manda: a nota só completa o que
    ainda estiver vazio (NCM, unidade, origem) e nunca troca a regra fiscal (CST, alíquotas) já cadastrada."""
    for i in itens or []:
        if str(i.get("item_id") or "").isdigit() and len(so_digitos(i.get("ncm"))) == 8:
            r = con.execute("SELECT dados FROM fiscal_produtos WHERE item_id=?", (int(i["item_id"]),)).fetchone()
            atual = _jl(r["dados"], {}) if r else {}
            if atual.get("ncm"):
                continue
            try:
                from . import fiscal_produtos
                fiscal_produtos.salvar_produto(con, [int(i["item_id"])], {"ncm": i.get("ncm"), "un": i.get("un"), "origem": i.get("origem")}, parcial=True)
            except ValueError:
                pass


def _dir(*partes) -> Path:
    p = config.db_path().parent.joinpath("fiscal", *partes)
    p.mkdir(parents=True, exist_ok=True)
    return p


# ------------------------------------------------------------------ certificado A1
def certificado(con, emp) -> dict | None:
    r = con.execute("SELECT * FROM fiscal_certificados WHERE empresa=?", (norm_empresa(emp, "ILUMINAR"),)).fetchone()
    if not r:
        return None
    d = {k: r[k] for k in r.keys() if k != "senha_cifrada"}
    venc = parse_date(d.get("valido_ate"))
    d["dias_para_vencer"] = (venc - dt.date.today()).days if venc else None
    d["situacao"] = "vencido" if venc and venc < dt.date.today() else "vence_logo" if venc and d["dias_para_vencer"] <= 30 else "ok"
    return d


def salvar_certificado(con, emp, nome_arquivo, conteudo_b64, senha):
    emp = norm_empresa(emp, "ILUMINAR")
    if not senha:
        raise ValueError("Informe a senha do certificado.")
    if not str(nome_arquivo or "").lower().endswith((".pfx", ".p12")):
        raise ValueError("Envie o certificado A1 (arquivo .pfx ou .p12). O A3 (cartão/token) não permite emissão automática.")
    dados = base64.b64decode(conteudo_b64 or "")
    if len(dados) < 500:
        raise ValueError("Arquivo do certificado vazio ou inválido.")
    destino = _dir("certificados") / f"{emp.lower()}.pfx"
    tmp = destino.with_suffix(".novo")
    tmp.write_bytes(dados)
    try:
        info = segredo.ler_certificado(str(tmp), senha)
    except ValueError:
        tmp.unlink(missing_ok=True)
        raise
    cnpj = (re.search(r":(\d{14})", info.get("titular") or "") or [None, None])[1]
    cfg = empresa_cfg(con, emp)
    if cnpj and cfg.get("cnpj") and so_digitos(cfg["cnpj"]) != cnpj:
        tmp.unlink(missing_ok=True)
        raise ValueError(f"Este certificado é do CNPJ {cnpj}, diferente do cadastrado para {emp.title()}.")
    if not info.get("tem_chave"):
        tmp.unlink(missing_ok=True)
        raise ValueError("O arquivo não tem a chave privada: exporte o certificado A1 com a chave (.pfx).")
    tmp.replace(destino)
    titular = (re.search(r"CN=([^,]+)", info.get("titular") or "") or [None, info.get("titular")])[1]
    with db.WRITE_LOCK:
        con.execute("INSERT INTO fiscal_certificados (empresa, arquivo, titular, cnpj, emissor, valido_de, valido_ate, senha_cifrada, enviado_em) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(empresa) DO UPDATE SET arquivo=excluded.arquivo, "
                    "titular=excluded.titular, cnpj=excluded.cnpj, emissor=excluded.emissor, valido_de=excluded.valido_de, "
                    "valido_ate=excluded.valido_ate, senha_cifrada=excluded.senha_cifrada, enviado_em=excluded.enviado_em",
                    (emp, str(destino), titular, cnpj, (re.search(r"CN=([^,]+)", info.get("emissor") or "") or [None, info.get("emissor")])[1],
                     info.get("valido_de"), info.get("valido_ate"), segredo.proteger(senha), _agora()))
        con.commit()
    return certificado(con, emp)


def remover_certificado(con, emp):
    emp = norm_empresa(emp, "ILUMINAR")
    c = certificado(con, emp)
    if c and c.get("arquivo"):
        Path(c["arquivo"]).unlink(missing_ok=True)
    with db.WRITE_LOCK:
        con.execute("DELETE FROM fiscal_certificados WHERE empresa=?", (emp,))
        con.commit()


# ------------------------------------------------------------------ integrações
# segredo do webhook no banco: cifrado pelo Windows ("dpapi:..."), como os tokens. O banco vai para o Drive; lá o segredo
# não abre (auditoria 19/11/2026, B1). Valor sem o prefixo = gravado antes: continua valendo e é cifrado ao iniciar.
PREFIXO_CIFRADO = "dpapi:"


def _webhook_abrir(v):
    if not v or not str(v).startswith(PREFIXO_CIFRADO):
        return v
    try:
        return segredo.abrir(str(v)[len(PREFIXO_CIFRADO):])
    except ValueError:
        return None                      # cifrado noutro computador/usuário: gere um novo (salvar a integração)


def _webhook_guardar(v):
    if not v or str(v).startswith(PREFIXO_CIFRADO) or not segredo.disponivel():
        return v
    return PREFIXO_CIFRADO + segredo.proteger(str(v))


def cifrar_segredos_webhook(con) -> int:
    """Uma vez por banco (ao iniciar): cifra os segredos de webhook gravados em texto por versões anteriores."""
    if not segredo.disponivel():
        return 0
    n = 0
    with db.WRITE_LOCK:
        for r in con.execute("SELECT empresa, servico, webhook_segredo FROM fiscal_integracoes WHERE webhook_segredo IS NOT NULL "
                             "AND webhook_segredo <> '' AND webhook_segredo NOT LIKE ?", (PREFIXO_CIFRADO + "%",)).fetchall():
            con.execute("UPDATE fiscal_integracoes SET webhook_segredo=? WHERE empresa=? AND servico=?",
                        (_webhook_guardar(r["webhook_segredo"]), r["empresa"], r["servico"]))
            n += 1
        con.commit()
    return n


def integracoes(con) -> list:
    salvas = {(r["empresa"], r["servico"]): dict(r) for r in con.execute("SELECT * FROM fiscal_integracoes")}
    out = []
    for emp in EMPRESAS:
        for s in SERVICOS:
            r = salvas.get((emp, s), {})
            prov = r.get("provedor") or ("xml" if s == "recebimento" else "manual")
            out.append({"empresa": emp, "servico": s, "provedor": prov, "ambiente": r.get("ambiente") or "homologacao",
                        "url_base": r.get("url_base"), "tem_token": bool(r.get("token_cifrado")), "ativo": bool(r.get("ativo")),
                        "webhook": PROVEDORES.get(prov, {}).get("webhook", False), "webhook_segredo": _webhook_abrir(r.get("webhook_segredo")),
                        "atualizado_em": r.get("atualizado_em")})
    return out


def salvar_integracao(con, d):
    emp, serv, prov = norm_empresa(d.get("empresa"), "ILUMINAR"), d.get("servico"), d.get("provedor")
    if serv not in SERVICOS or prov not in PROVEDORES or serv not in PROVEDORES[prov]["servicos"]:
        raise ValueError("Provedor inválido para este serviço.")
    atual = con.execute("SELECT * FROM fiscal_integracoes WHERE empresa=? AND servico=?", (emp, serv)).fetchone()
    token = atual["token_cifrado"] if atual else None
    if d.get("token"):
        token = segredo.proteger(str(d["token"]).strip())
    if d.get("remover_token"):
        token = None
    webhook = (atual["webhook_segredo"] if atual else None)
    if not _webhook_abrir(webhook):              # sem segredo (ou cifrado noutro computador): gera um novo
        webhook = secrets.token_urlsafe(24)
    webhook = _webhook_guardar(webhook)
    ambiente = d.get("ambiente") if d.get("ambiente") in ("homologacao", "producao") else "homologacao"
    ativo = 1 if d.get("ativo") else 0
    if ativo and "token" in PROVEDORES[prov]["precisa"] and not token:
        raise ValueError("Este provedor precisa do token (chave da API) para ser ativado.")
    if ativo and "certificado" in PROVEDORES[prov]["precisa"] and not certificado(con, emp):
        raise ValueError("Envie o certificado A1 da empresa antes de ativar esta integração.")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO fiscal_integracoes (empresa, servico, provedor, ambiente, token_cifrado, url_base, webhook_segredo, ativo, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(empresa, servico) DO UPDATE SET provedor=excluded.provedor, "
                    "ambiente=excluded.ambiente, token_cifrado=excluded.token_cifrado, url_base=excluded.url_base, "
                    "webhook_segredo=excluded.webhook_segredo, ativo=excluded.ativo, atualizado_em=excluded.atualizado_em",
                    (emp, serv, prov, ambiente, token, (d.get("url_base") or "").strip() or None, webhook, ativo, _agora()))
        con.commit()
    return integracoes(con)


def _integracao(con, emp, serv):
    return next((i for i in integracoes(con) if i["empresa"] == emp and i["servico"] == serv), None)


def evento(con, nota_id, recebida_id, tipo, descricao):
    with db.WRITE_LOCK:
        con.execute("INSERT INTO fiscal_eventos (nota_id, recebida_id, quando, tipo, descricao) VALUES (?,?,?,?,?)",
                    (nota_id, recebida_id, _agora(), tipo, descricao))
        con.commit()


# ------------------------------------------------------------------ tomadores (clientes da nota)
def tomadores(con, q="", limite=40):
    t = f"%{(q or '').strip()}%"
    return [{**_jl(r["dados"], {}), "id": r["id"], "nome": r["nome"], "cpf_cnpj": r["cpf_cnpj"], "atualizado_em": r["atualizado_em"]}
            for r in con.execute("SELECT * FROM fiscal_tomadores WHERE nome LIKE ? OR cpf_cnpj LIKE ? ORDER BY nome COLLATE NOCASE LIMIT ?",
                                 (t, t, int(limite)))]


# ------------------------------------------------------------------ cliente do projeto (destinatário automático)
# ACOPLAMENTO COM O ERP (17/11/2026): hoje o projeto (centro de custo) só guarda o NOME do cliente. Quando o Financeiro
# for acoplado ao ERP, registre aqui a função que lê o cadastro de clientes de lá:
#     fiscal_cadastros.CADASTRO_CLIENTES_ERP = lambda con, tab, ref, nome: {"nome": ..., "cpf_cnpj": ..., "ie": ...,
#         "ind_ie": "1"|"2"|"9", "email": ..., "telefone": ..., "cep": ..., "logradouro": ..., "numero": ...,
#         "complemento": ..., "bairro": ..., "municipio": ..., "cod_municipio": ..., "uf": ...}   (ou None se não achar)
# Ela passa a ser a primeira fonte; as demais continuam como reserva. Os campos seguem editáveis na nota.
CADASTRO_CLIENTES_ERP = None
CAMPOS_TOMADOR = ("nome", "cpf_cnpj", "ie", "ind_ie", "im", "email", "telefone", "cep", "logradouro", "numero", "complemento",
                  "bairro", "municipio", "cod_municipio", "uf")


def _nome_chave(s):
    import unicodedata
    return " ".join(unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().upper().split())


def cliente_do_projeto(con, tab, ref) -> dict:
    """Destinatário sugerido para a nota de um projeto. Fontes, na ordem:
    1. cadastro de clientes do ERP (CADASTRO_CLIENTES_ERP — ainda não ligado);
    2. a última nota já feita para este mesmo projeto;
    3. o cadastro de clientes das notas (fiscal_tomadores) com o mesmo nome do cliente do projeto;
    4. só o nome do cliente do projeto (o resto fica para digitar)."""
    if tab not in ("instalacao", "manutencao", "continua", "seguros") or not str(ref or "").isdigit():
        raise ValueError("Projeto inválido.")
    r = con.execute(f"SELECT * FROM {tab} WHERE id=?", (int(ref),)).fetchone()
    if not r:
        raise ValueError("Projeto não encontrado.")
    # o nome do cliente no projeto às vezes leva anotação: "Laércio Suguimoto (Hibrido)" -> "Laércio Suguimoto"
    nome = re.sub(r"\s*\([^)]*\)\s*$", "", (r["cliente"] or "").strip()).strip()
    limpar =lambda d: {k: d.get(k) for k in CAMPOS_TOMADOR if d.get(k) not in (None, "")}       # noqa: E731
    if CADASTRO_CLIENTES_ERP:
        try:
            d = CADASTRO_CLIENTES_ERP(con, tab, int(ref), nome)
        except Exception:  # noqa: BLE001 — falha no ERP não pode travar a nota: cai para as outras fontes
            d = None
        if d:
            return {"tomador": limpar(d), "fonte": "erp", "rotulo": "cadastro de clientes do ERP"}
    rd = dict(r)
    cid = rd.get("cliente_id")
    if not cid and tab == "continua" and rd.get("contrato_id"):          # boleto da Preventiva: cliente do contrato
        c2 = con.execute("SELECT cliente_id FROM preventiva WHERE id=?", (rd["contrato_id"],)).fetchone()
        cid = c2[0] if c2 else None
    if cid:                                   # 26/11/2026: cliente ligado ao projeto no cadastro de clientes
        t = con.execute("SELECT * FROM fiscal_tomadores WHERE id=?", (int(cid),)).fetchone()
        if t:
            return {"tomador": limpar({**_jl(t["dados"], {}), "nome": t["nome"], "cpf_cnpj": t["cpf_cnpj"]}), "fonte": "clientes",
                    "rotulo": "cliente ligado ao projeto (cadastro de clientes)"}
    n = con.execute("SELECT tomador FROM fiscal_notas WHERE vinc_tab=? AND vinc_ref=? AND tomador IS NOT NULL ORDER BY id DESC LIMIT 1",
                    (tab, int(ref))).fetchone()
    if n and (_jl(n["tomador"], {}) or {}).get("cpf_cnpj"):
        return {"tomador": limpar(_jl(n["tomador"], {})), "fonte": "nota", "rotulo": "última nota deste projeto"}
    if nome:
        chave = _nome_chave(nome)
        for t in con.execute("SELECT * FROM fiscal_tomadores ORDER BY atualizado_em DESC"):
            if _nome_chave(t["nome"]) == chave:
                return {"tomador": limpar({**_jl(t["dados"], {}), "nome": t["nome"], "cpf_cnpj": t["cpf_cnpj"]}), "fonte": "clientes",
                        "rotulo": "cliente já usado em outra nota"}
    return {"tomador": {"nome": nome} if nome else {}, "fonte": "projeto", "rotulo": "só o nome do projeto — complete os dados"}


def salvar_cliente(con, body: dict) -> dict:
    """Cadastro de clientes (26/11/2026): grava um cliente (fiscal_tomadores) para a nota do projeto puxar os dados.
    Com id: edita aquele cadastro; sem id: cria (ou atualiza o de mesmo CPF/CNPJ)."""
    from . import trilha
    tom = {k: str(body.get(k) or "").strip() for k in CAMPOS_TOMADOR}
    if not tom["nome"]:
        raise ValueError("Informe o nome do cliente.")
    doc = so_digitos(tom["cpf_cnpj"])
    if doc and len(doc) not in (11, 14):
        raise ValueError("CPF deve ter 11 dígitos e CNPJ 14.")
    tom["cep"] = so_digitos(tom["cep"])
    tom["uf"] = tom["uf"].upper()[:2]
    cid = body.get("id")
    if cid not in (None, ""):
        cid = int(cid)
        antes = con.execute("SELECT * FROM fiscal_tomadores WHERE id=?", (cid,)).fetchone()
        if not antes:
            raise ValueError("Cliente não encontrado.")
        if doc:
            outro = con.execute("SELECT id FROM fiscal_tomadores WHERE cpf_cnpj=? AND id<>?", (doc, cid)).fetchone()
            if outro:
                raise ValueError("Já existe outro cliente com este CPF/CNPJ.")
        dados = _js({k: v for k, v in tom.items() if k not in ("nome", "cpf_cnpj")})
        con.execute("UPDATE fiscal_tomadores SET nome=?, cpf_cnpj=?, dados=?, atualizado_em=? WHERE id=?",
                    (tom["nome"], doc or None, dados, _agora(), cid))
        trilha.registrar(con, "editar", "fiscal_tomadores", cid, dict(antes), {**tom, "cpf_cnpj": doc})
        con.commit()
        return {"ok": True, "id": cid}
    _guardar_tomador(con, {**tom, "cpf_cnpj": doc})
    r = con.execute("SELECT id FROM fiscal_tomadores WHERE (cpf_cnpj=? AND ?<>'') OR (nome=? AND COALESCE(cpf_cnpj,'')='') "
                    "ORDER BY atualizado_em DESC LIMIT 1", (doc, doc, tom["nome"])).fetchone()
    trilha.registrar(con, "criar", "fiscal_tomadores", r["id"] if r else None, None, {**tom, "cpf_cnpj": doc})
    ligados = vincular_por_nome(con, r["id"]) if r else 0
    con.commit()
    return {"ok": True, "id": r["id"] if r else None, "projetos_ligados": ligados}


# ------------------------------------------------------------------ vínculo projeto -> cliente do cadastro (26/11/2026)
# O projeto guarda cliente_id; o nome digitado no projeto fica como está (ex.: "Laércio (Híbrido)"). A tela Clientes mostra
# o histórico de projetos e serviços de cada cliente.
TABS_CLIENTE = {"instalacao": ("id_projeto", "inicio", "venda_valor", "Instalação"),
                "manutencao": ("id_projeto", "data", "venda_valor", "Manutenção"),
                "preventiva": ("id_contrato", "vig_inicio", "venda_valor", "Manutenção Preventiva"),
                "seguros": ("numero", "data", "valor", "Seguro / Monitoramento")}


def _chave_projeto(nome):
    return _nome_chave(re.sub(r"\s*\([^)]*\)\s*$", "", str(nome or "").strip()))


def vincular_por_nome(cur, tomador_id=None) -> int:
    """Liga ao cadastro os projetos SEM cliente cujo nome (sem a anotação entre parênteses) é igual ao de um único
    cliente. Não grava commit (quem chama decide). Devolve quantos ligou."""
    por_nome = {}
    for t in cur.execute("SELECT id, nome FROM fiscal_tomadores"):
        por_nome.setdefault(_nome_chave(t[1]), []).append(t[0])
    n = 0
    for tab in (*TABS_CLIENTE, "continua"):
        cols = {r[1] for r in cur.execute(f"PRAGMA table_info({tab})")}
        if "cliente_id" not in cols:
            continue
        for r in cur.execute(f"SELECT id, cliente FROM {tab} WHERE cliente_id IS NULL").fetchall():
            ids = por_nome.get(_chave_projeto(r[1])) or []
            if len(ids) == 1 and (tomador_id is None or ids[0] == tomador_id):
                cur.execute(f"UPDATE {tab} SET cliente_id=? WHERE id=?", (ids[0], r[0]))
                n += 1
    return n


def _linha_projeto(tab, r):
    cod, data, valor, tipo = TABS_CLIENTE[tab]
    if tab == "seguros":
        tipo = "Monitoramento" if str(r["numero"] or "").strip().upper().startswith("IMS") else "Seguro"
    return {"tab": tab, "id": r["id"], "codigo": r[cod] or "", "cliente": r["cliente"] or "", "data": r[data] or "",
            "valor": num(r[valor]), "tipo": tipo, "empresa": r["empresa"] or "", "cliente_id": r["cliente_id"]}


def projetos_do_cliente(con, cid: int) -> dict:
    out = []
    for tab in TABS_CLIENTE:
        out += [_linha_projeto(tab, r) for r in con.execute(f"SELECT * FROM {tab} WHERE cliente_id=?", (int(cid),))]
    out.sort(key=lambda x: x["data"], reverse=True)
    return {"projetos": out, "total": round(sum(x["valor"] for x in out), 2), "qtd": len(out)}


def projetos_sem_cliente(con) -> list:
    out = []
    for tab in TABS_CLIENTE:
        out += [_linha_projeto(tab, r) for r in con.execute(f"SELECT * FROM {tab} WHERE cliente_id IS NULL AND TRIM(COALESCE(cliente,''))<>''")]
    out.sort(key=lambda x: x["data"], reverse=True)
    return out


def vincular_projeto(con, tab: str, ref: int, cliente_id) -> dict:
    """Liga (ou desliga, com cliente_id vazio) um projeto a um cliente. Preventiva leva junto os boletos do contrato."""
    from . import trilha
    if tab not in TABS_CLIENTE:
        raise ValueError("Projeto inválido.")
    cid = int(cliente_id) if cliente_id not in (None, "") else None
    if cid is not None and not con.execute("SELECT 1 FROM fiscal_tomadores WHERE id=?", (cid,)).fetchone():
        raise ValueError("Cliente não encontrado.")
    antes = con.execute(f"SELECT cliente_id FROM {tab} WHERE id=?", (int(ref),)).fetchone()
    if not antes:
        raise ValueError("Projeto não encontrado.")
    con.execute(f"UPDATE {tab} SET cliente_id=? WHERE id=?", (cid, int(ref)))
    if tab == "preventiva":
        con.execute("UPDATE continua SET cliente_id=? WHERE contrato_id=?", (cid, int(ref)))
    trilha.registrar(con, "editar", tab, int(ref), {"cliente_id": antes[0]}, {"cliente_id": cid})
    con.commit()
    return {"ok": True}


def excluir_cliente(con, cid: int) -> dict:
    from . import trilha
    antes = con.execute("SELECT * FROM fiscal_tomadores WHERE id=?", (int(cid),)).fetchone()
    if not antes:
        raise ValueError("Cliente não encontrado.")
    for tab in (*TABS_CLIENTE, "continua"):
        con.execute(f"UPDATE {tab} SET cliente_id=NULL WHERE cliente_id=?", (int(cid),))
    con.execute("DELETE FROM fiscal_tomadores WHERE id=?", (int(cid),))
    trilha.registrar(con, "excluir", "fiscal_tomadores", int(cid), dict(antes), None)
    con.commit()
    return {"ok": True}


def _guardar_tomador(con, tom):
    nome, doc = (tom.get("nome") or "").strip(), so_digitos(tom.get("cpf_cnpj"))
    if not nome:
        return
    dados = _js({k: v for k, v in tom.items() if k not in ("id", "nome", "cpf_cnpj")})
    with db.transacao_imediata(con):          # procurar e gravar juntos: o mesmo cliente salvo 2 vezes ao mesmo tempo vira 1 cadastro
        r = con.execute("SELECT id FROM fiscal_tomadores WHERE (cpf_cnpj=? AND ?<>'') OR (nome=? AND COALESCE(cpf_cnpj,'')='')", (doc, doc, nome)).fetchone()
        if r:
            con.execute("UPDATE fiscal_tomadores SET nome=?, cpf_cnpj=?, dados=?, atualizado_em=? WHERE id=?", (nome, doc or None, dados, _agora(), r["id"]))
        else:
            con.execute("INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES (?,?,?,?)", (nome, doc or None, dados, _agora()))
