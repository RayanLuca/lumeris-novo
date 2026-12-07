"""Acesso pela rede com login de cada funcionário (27/11/2026).

- O master (no computador principal, ou um usuário do tipo master pela rede) escolhe a pessoa, marca as abas e gera uma
  senha de 8 números; no primeiro acesso a pessoa troca pela dela.
- Dois tipos: "master" (vê e edita tudo, como a senha master, e libera as abas dos operacionais) e "operacional" (só as
  abas marcadas; se a aba está liberada, pode ver e editar). Só o computador principal cria ou altera um master.
- A pessoa vem do cadastro de funcionários (tabela funcionarios, só lida: nada é gravado lá) ou, para quem não está no
  quadro (sócios, chefe do comercial), só com o nome, numa tabela própria.
- Desligado ou inativo no cadastro de funcionários: o acesso cai sozinho.
- 5 senhas erradas seguidas: o usuário fica bloqueado até um master gerar uma senha nova (sem desbloqueio por tempo,
  para ninguém travar de propósito e esperar).
- As permissões são conferidas no servidor, rota a rota (pode_operacional), não só escondidas na tela.
- A senha fica só como hash scrypt com sal (acesso._hash). A trilha registra login, bloqueio, troca de senha e mudança
  de abas, com o nome do usuário (nunca a senha).
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import secrets
import unicodedata

from . import acesso, db, trilha

ERROS_BLOQUEIO = 5
NOVA_SENHA_MIN = 8
TIPOS = ("admin", "master", "operacional")
# administrador (27/11/2026): login obrigatório também no computador principal; senha de 12+ e código do app no celular.
# Criado só na tela do próprio servidor quando ainda não existe; ninguém o cria, altera ou remove pela tela de acesso.
# 5 erros: espera 15 minutos (não fica preso até um master liberar, porque nenhum master mexe no administrador).
ADMIN_SENHA_MIN = 12
ADMIN_ESPERA_MIN = 15

# Abas que podem ser liberadas: as do menu (App.jsx, NAV), menos Parâmetros, Dados e backup e Configuração fiscal, que
# ficam só para o master (acesso, salários, banco inteiro, certificado A1).
ABAS = (
    ("comercial", "Comercial", "Relatórios"), ("financeiro", "DRE Financeiro", "Relatórios"),
    ("dre_contabil", "DRE Contábil", "Relatórios"), ("planejamento", "Fluxo de Planejamento", "Relatórios"),
    ("agenda", "Agenda e cronograma", "Rotina"),
    ("instalacao", "Projetos instalação", "Projetos"), ("manutencao", "Projetos manutenção", "Projetos"),
    ("continua", "Manutenção Preventiva", "Projetos"), ("seguro", "Seguro", "Projetos"),
    ("monitoramento", "Monitoramento", "Projetos"), ("clientes", "Clientes", "Projetos"),
    ("projeto360", "Projeto 360°", "Projetos"), ("precificacao", "Precificação", "Projetos"),
    ("conciliacao", "Conciliação bancária", "Banco"), ("pagar", "Contas a pagar", "Banco"),
    ("receber", "Contas a receber", "Banco"), ("extrato", "Extrato de movimentações", "Banco"),
    ("custos", "Contas fixas / variáveis", "Banco"), ("fluxo", "Fluxo de caixa", "Banco"),
    ("fiscal", "Painel fiscal", "Fiscal"), ("fiscal_emitidas", "Notas emitidas", "Fiscal"),
    ("fiscal_recebidas", "Notas recebidas", "Fiscal"),
    ("estoque", "Estoque, Produtos e Fornecedores", "Estoque"),
    ("entregas", "Entrega técnica", "Estoque"),     # 3/12/2026: saiu de dentro do Estoque; liberada à parte pelo master
    ("presenca", "Controle de presença", "Pessoas"), ("rh", "RH e Pessoas", "Pessoas"),
    ("folha", "Folha de pagamento", "Pessoas"),     # 4/12/2026: saiu de RH e Pessoas; quem tem RH continua vendo
)
CHAVES_ABAS = tuple(a[0] for a in ABAS)
GRUPO = {a[0]: a[2] for a in ABAS}

# --------------------------------------------------------------------- rotas de cada aba
# (métodos ou None = todos, prefixo, exato). Prefixo vale para "prefixo" e "prefixo/...".
G, P, W = ("GET",), ("POST",), ("POST", "PUT", "DELETE")
_CRUD = [(G, "banco/opcoes", True), (G, "fiscal/tomadores", True), (P, "fiscal/tomadores", True), (G, "comercial", True)]
_BANCO = [(G, "banco/opcoes", True), (G, "banco/centros-custo", True), (G, "banco/contas", True)]
_PROJETO_DRE = [(G, "projeto-dre", True), (G, "export/projeto-dre.xlsx", True)]


def _tab_projeto(tabela, forma=True):
    r = _CRUD + _PROJETO_DRE + [(None, tabela, False), (G, f"estoque/projeto/{tabela}", False)]
    if forma:
        r.append((None, f"forma-pagamento/{tabela}", False))
    return r


REGRAS = {
    # 1º/12/2026: Orçado × Realizado. Metas e regras do bônus só o master muda (o servidor recusa o operacional)
    # 2/12/2026: Configurações (regras com vigência): o operacional vê; gravar, só master (o servidor recusa)
    "comercial": _CRUD + [(None, "operacional", False), (G, "comercial/orcado", True), (G, "comercial/regras", True)],
    "financeiro": _PROJETO_DRE + [(G, "dre", False), (G, "resumo", True), (G, "kpis", True), (("PUT",), "kpis/metas", True),
                                  (G, "painel/composicao", True), (None, "relatorio", True), (G, "fluxo", True),
                                  (G, "export/relatorio.xlsx", True), (G, "banco/contas", True), (G, "contas", True),
                                  (G, "instalacao", True), (G, "manutencao", True)],
    "dre_contabil": [(G, "dre-contabil", True)],
    "planejamento": [(G, "planejamento", True)],
    "agenda": [(None, "agenda", False)],
    "projeto360": _PROJETO_DRE + [(G, "instalacao", True), (G, "manutencao", True), (G, "estoque/saidas", True),
                                  (G, "pessoas/escala", True), (G, "pessoas/rateio", True)],
    "precificacao": [(None, "precificacao", False)],
    "instalacao": _tab_projeto("instalacao"),
    "manutencao": _tab_projeto("manutencao"),
    "continua": _tab_projeto("preventiva", forma=False) + [(None, "continua", False)],
    # Seguro e Monitoramento são a mesma tabela (seguros), separadas pelo começo do número (ISS / IMS)
    "seguro": _tab_projeto("seguros"),
    "monitoramento": _tab_projeto("seguros"),
    "clientes": [(None, "fiscal/tomadores", False)],
    "custos": _CRUD + _BANCO + [(None, "custos", False)],
    "pagar": _BANCO + [(G, "contas", True), (None, "custos/preparar-mes", True)],
    "receber": _BANCO + [(G, "contas", True), (None, "custos/preparar-mes", True), (G, "contas/boleto", False)],
    "conciliacao": _BANCO + [(G, "conciliacao", True), (None, "banco/contas", False), (None, "banco/ajustar", True),
                             (None, "banco/buscar", True), (None, "banco/conciliar", True), (None, "banco/conciliar-sugestoes", True),
                             (None, "banco/desvincular", True), (None, "banco/mov", False)],
    "extrato": _BANCO + [(G, "banco/extrato", True)],
    "fluxo": _BANCO + [(G, "banco/fluxo", True), (G, "fluxo", True)],
    "fiscal": [(G, "fiscal/painel", True), (G, "fiscal/opcoes", True), (G, "fiscal/agenda", True), (G, "fiscal/apuracao", True),
               (None, "fiscal/simular", True), (G, "fiscal/sefaz-status", True), (None, "fiscal/inutilizar", True)],
    "fiscal_emitidas": [(G, "fiscal/opcoes", True), (None, "fiscal/notas", False), (None, "fiscal/validar", True),
                        (G, "fiscal/cliente-projeto", True), (G, "fiscal/tomadores", True), (G, "fiscal/planilha-notas", True),
                        (G, "fiscal/config/modelo", False)],
    "fiscal_recebidas": [(G, "fiscal/opcoes", True), (None, "fiscal/recebidas", False)],
    "presenca": [(("GET", "PUT"), "pessoas/presenca", True), (P, "pessoas/alocar", True), (None, "pessoas/escala", False),
                 (P, "pessoas/confirmar", True)],
    "rh": [(None, "pessoas", False), (None, "rh", False), (G, "estoque/saidas", True), (G, "export/funcionarios.xlsx", True)],
    # Folha de pagamento: folha, ajustes, contas da folha, extrato da contabilidade, rateio, presença (fechamento) e a
    # lista de funcionários (só leitura); não abre o cadastro, a ficha nem o resto do RH
    "folha": [(None, "pessoas/folha", False), (None, "pessoas/contabil", False), (G, "pessoas/rateio", True),
              (("GET",), "pessoas/presenca", True), (P, "pessoas/confirmar", True), (G, "pessoas/funcionarios", True),
              (G, "pessoas/rescisoes", True), (None, "pessoas/bonus", False)],    # bonificação operacional (4/12/2026)
}
SEMPRE = ("ping", "sessao", "logout", "meta")
CAMPOS_CUSTO_PESSOA = ("valor", "valor_hora", "base")    # rateio da presença: o que revela a remuneração de cada pessoa
PARAMS_TELA = {"ano", "mes_fechamento"}           # o seletor de ano / mês de fechamento do topo da tela


def _casa(p, method, regra):
    metodos, prefixo, exato = regra
    if metodos is not None and method not in metodos:
        return False
    return p == prefixo or (not exato and p.startswith(prefixo + "/"))


def tipo_conta(con, origem, ref):
    """'pagar' ou 'receber' de um título (origem + ref), para conferir quem só tem uma das duas abas."""
    from .contas_base import ORIGENS_PROJETO
    if origem in ORIGENS_PROJETO:
        return "receber"
    if origem == "custo":
        return "pagar"
    if origem == "lancamento":
        try:
            r = con.execute("SELECT tipo FROM lancamentos WHERE id=?", (int(ref),)).fetchone()
        except (TypeError, ValueError):
            return None
        return {"Pagar": "pagar", "Receber": "receber"}.get(r["tipo"]) if r else None
    return None


def _contas_ok(abas, method, p, body, con):
    """Contas a pagar e a receber usam as mesmas rotas (/api/contas/...): confere o tipo de cada título gravado."""
    tem = {t for t in ("pagar", "receber") if t in abas}
    if not tem:
        return False
    if tem == {"pagar", "receber"}:
        return True
    sub = p.split("/", 1)[1] if "/" in p else ""
    body = body if isinstance(body, dict) else {}
    if sub == "nova":
        return str(body.get("tipo") or "").lower() in tem
    if sub == "contrato-continuo":
        return "receber" in tem
    itens = body.get("itens") if sub in ("excluir", "baixar-lote") else None
    itens = itens if isinstance(itens, list) and itens else [body]
    return all(isinstance(i, dict) and tipo_conta(con, i.get("origem"), i.get("ref")) in tem for i in itens)


def pode_operacional(abas, method, path, body=None, con=None):
    """path sem o prefixo /api/. True se alguma aba liberada usa esta rota."""
    abas = set(abas or ())
    p = path.strip("/")
    if p in SEMPRE or p == "acesso/minha-senha":
        return True
    if method == "GET" and (p == "params" or (p.startswith("consulta/") and len(p.split("/")) == 3)):
        return True
    if p == "params" and method == "PUT":
        # o ano e o mês de fechamento do topo da tela (valem para todos, como no computador principal)
        return bool(abas) and isinstance(body, dict) and bool(body) and set(body) <= PARAMS_TELA
    # nunca para o operacional, mesmo que uma regra abaixo case: certificado, credencial do banco, acesso, trilha, backup
    if (p.startswith("fiscal/config") and method != "GET") or (p.startswith("banco/contas/") and "/api" in p and method == "PUT") \
            or p.split("/")[0] in ("acesso", "trilha", "backup", "importar", "dados-mensais", "categorias", "depara", "plano",
                                   "empresas", "custos_modelo", "lancamentos"):
        return False
    if (p == "contas" or p.startswith("contas/")) and method != "GET":
        return con is not None and _contas_ok(abas, method, p, body, con)
    # o controle financeiro do estoque e da entrega técnica (contas a pagar, liberação) é de quem tem Contas a pagar
    if ("estoque" in abas and (p == "estoque" or p.startswith("estoque/"))) \
            or ("entregas" in abas and p.startswith("entrega/")):
        return True if "pagar" in abas else acesso.operador_pode(method, p)
    for aba in abas:
        if any(_casa(p, method, r) for r in REGRAS.get(aba, ())):
            return True
    return False


# auditoria 02/12/2026 (2ª rodada, R1): a DRE do projeto vem por ?tab=…&id=…; cada aba só abre a dos projetos dela
ABAS_DO_PROJETO = {"instalacao": {"instalacao", "projeto360", "financeiro"}, "manutencao": {"manutencao", "projeto360", "financeiro"},
                   "continua": {"continua", "financeiro"}}


def projeto_dre_ok(abas, sub, q) -> bool:
    if sub not in ("projeto-dre", "export/projeto-dre.xlsx"):
        return True
    return bool(ABAS_DO_PROJETO.get(str((q or {}).get("tab") or ""), set()) & set(abas or ()))


def papel_rotas(u):
    if u["tipo"] == "admin":
        return "admin"
    """Papel passado ao route(): o master como master; o operacional com Contas a pagar como "financeiro" (estoque e
    entrega técnica completos, mas nunca a liberação de acesso, que o route() só abre para admin e master); sem Contas a
    pagar, segue as travas do operador no estoque e na entrega técnica (não mexe em custo nem em conta a pagar)."""
    if u["tipo"] == "master":
        return "master"
    return "financeiro" if "pagar" in u["abas"] else "operador"


def rotulo(u):
    return f'{u["usuario"]} ({u["tipo"]})'


def _empresa_painel(e):
    if not isinstance(e, dict):
        return e
    c = e.get("certificado")
    integ = e.get("integracoes") or {}
    return {**e, "certificado": {k: c.get(k) for k in ("titular", "valido_ate", "dias_para_vencer", "situacao")} if isinstance(c, dict) else c,
            "integracoes": {s: {k: i.get(k) for k in ("servico", "provedor", "ambiente", "ativo")} for s, i in integ.items() if isinstance(i, dict)}}


def filtrar_resposta(u, sub, res):
    """O que o operacional não pode ver nas rotas que pode usar: caminhos do computador, valores de RH e financeiros."""
    abas = u["abas"]
    if u["tipo"] == "admin":                     # administrador: tudo, como o computador principal antes do login
        return {**res, "usuario": _publico(u)} if sub == "meta" and isinstance(res, dict) else res
    if sub == "meta" and isinstance(res, dict):
        if u["tipo"] == "master":
            return {**res, "papel": "master", "usuario": _publico(u)}
        financeiro = any(GRUPO[a] in ("Relatórios", "Projetos", "Banco", "Fiscal") for a in abas)
        p = res.get("params") or {}
        base = res if financeiro else {"plano": [], "empresas": [], "categorias": [], "subcategorias": [], "categoria_codigo": {},
                                       "params": {"ano": p.get("ano"), "mes_fechamento": p.get("mes_fechamento")}}
        return {**base, "versao": res.get("versao"), "banco": "", "pasta_backup": "", "papel": "usuario", "usuario": _publico(u)}
    if u["tipo"] == "master":
        return res
    # auditoria 02/12/2026 (M1): a configuração fiscal (certificado, integrações, retorno dos provedores) é do master;
    # o Painel fiscal mostra só a situação, e Notas emitidas recebe só os modelos de nota que usa
    if sub == "fiscal/painel" and isinstance(res, dict):
        res = {**res, "empresas": [_empresa_painel(e) for e in res.get("empresas") or []]}
    if (sub == "fiscal/config/modelo" or sub.startswith("fiscal/config/modelo/")) and isinstance(res, dict):
        res = {"modelos": res.get("modelos") or []}
    if sub == "comercial/orcado" and isinstance(res, dict) and "financeiro" not in abas:
        # o CAC soma salários da equipe comercial e marketing (DRE): sem a aba DRE Financeiro, fica escondido
        res = {**res, "cac": None}
    folha = "rh" in abas or "folha" in abas         # a Folha de pagamento mostra salários (4/12/2026)
    if not folha and sub == "pessoas/presenca" and isinstance(res, dict):
        res["funcionarios"] = [{k: v for k, v in f.items() if k not in acesso.CAMPOS_RH} for f in res.get("funcionarios", [])]
    if not folha and sub == "pessoas/rateio" and isinstance(res, list):
        # custo por pessoa e valor da hora deixam deduzir o salário (auditoria 27/11/2026, F1): sem a aba RH, só quem
        # trabalhou, dias e horas; o custo total da equipe na obra continua no próprio projeto (mao_obra)
        res = [{k: v for k, v in x.items() if k not in CAMPOS_CUSTO_PESSOA} for x in res if isinstance(x, dict)]
    if "pagar" not in abas and (sub == "estoque/nf/ler" or sub.startswith("estoque/nf/fila/")) and isinstance(res, dict):
        res["contas"] = []
        if isinstance(res.get("conta_auto"), dict):
            res["conta_auto"] = {"modo": res["conta_auto"].get("modo"), "texto": res["conta_auto"].get("texto")}
    if sub == "contas" and isinstance(res, dict) and "financeiro" not in abas:
        tem = {t for t in ("pagar", "receber") if t in abas}
        if tem != {"pagar", "receber"}:
            res["itens"] = [i for i in res.get("itens", []) if i.get("tipo") in tem]
    return res


# --------------------------------------------------------------------- cadastro
TABELA = """CREATE TABLE IF NOT EXISTS acesso_usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT, usuario TEXT NOT NULL UNIQUE, nome TEXT NOT NULL, func_id INTEGER,
    tipo TEXT NOT NULL DEFAULT 'operacional', abas TEXT NOT NULL DEFAULT '[]', senha_hash TEXT NOT NULL,
    trocar_senha INTEGER NOT NULL DEFAULT 1, erros INTEGER NOT NULL DEFAULT 0, bloqueado INTEGER NOT NULL DEFAULT 0,
    criado TEXT, atualizado TEXT, ultimo_acesso TEXT)"""


def tabela(con):
    con.execute(TABELA)
    cols = {r[1] for r in con.execute("PRAGMA table_info(acesso_usuarios)")}
    for c, t in (("totp_cifrado", "TEXT"), ("totp_passo", "INTEGER"), ("bloqueado_ate", "TEXT")):
        if c not in cols:                        # administrador com código do celular (27/11/2026)
            con.execute(f"ALTER TABLE acesso_usuarios ADD COLUMN {c} {t}")


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _abas(txt):
    try:
        v = json.loads(txt or "[]")
    except ValueError:
        return []
    return [a for a in v if a in CHAVES_ABAS] if isinstance(v, list) else []


def _linha(r):
    if not r:
        return None
    d = dict(r)
    d["abas"] = _abas(d.get("abas"))
    return d


def _publico(u):
    return {"id": u["id"], "usuario": u["usuario"], "nome": u["nome"], "tipo": u["tipo"], "abas": list(u["abas"])}


def _func_ativo(con, func_id):
    """Funcionário do cadastro ainda ativo (não desligado). Só leitura da tabela funcionarios."""
    if func_id is None:
        return True
    r = con.execute("SELECT ativo, desligamento FROM funcionarios WHERE id=?", (func_id,)).fetchone()
    if not r or not r["ativo"]:
        return False
    deslig = str(r["desligamento"] or "")[:10]
    return not deslig or deslig > dt.date.today().isoformat()


def obter(con, uid):
    with db.WRITE_LOCK:
        tabela(con)
        return _linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?", (uid,)).fetchone())


def usuario_valido(con, uid):
    """Usuário da sessão, se continua podendo entrar (existe, não bloqueado, funcionário ativo); senão None."""
    u = obter(con, uid)
    if not u or u["bloqueado"] or u["tipo"] not in TIPOS or not _func_ativo(con, u["func_id"]):
        return None
    if u["tipo"] == "admin" and not (u["senha_hash"] and u.get("totp_cifrado")):
        return None                              # administrador zerado pelo RESETAR_ADMIN: configura de novo no servidor
    return u


def _sem_acento(s):
    return "".join(c for c in unicodedata.normalize("NFKD", s) if not unicodedata.combining(c))


def _gerar_usuario(con, nome):
    partes = [p for p in "".join(ch if ch.isalnum() else " " for ch in _sem_acento(nome).lower()).split() if p]
    if not partes:
        raise ValueError("Informe o nome.")
    base = partes[0] if len(partes) == 1 else f"{partes[0]}.{partes[-1]}"
    u, n = base, 2
    while con.execute("SELECT 1 FROM acesso_usuarios WHERE usuario=?", (u,)).fetchone():
        u, n = f"{base}{n}", n + 1
    return u


def gerar_senha():
    """8 números sorteados com o gerador seguro do sistema (secrets)."""
    return "".join(secrets.choice("0123456789") for _ in range(8))


def _limpa_abas(abas):
    if not isinstance(abas, list):
        raise ValueError("Lista de abas inválida.")
    fora = [a for a in abas if a not in CHAVES_ABAS]
    if fora:
        raise ValueError("Aba que não pode ser liberada: " + ", ".join(map(str, fora)) + ".")
    return [a for a in CHAVES_ABAS if a in abas]


def _pode_gerir(quem_admin, alvo_tipo):
    if alvo_tipo == "admin":
        raise PermissionError("O administrador só é configurado na tela do próprio servidor (ou pelo RESETAR_ADMIN).")
    if alvo_tipo == "master" and not quem_admin:
        raise PermissionError("Só o computador principal cria, altera ou remove um usuário master.")


def listar(con):
    """Usuários e a lista de funcionários para escolher (só nome, área, função: nada de salário ou documento)."""
    with db.WRITE_LOCK:
        tabela(con)
        us = [_linha(r) for r in con.execute("SELECT * FROM acesso_usuarios WHERE tipo<>'admin' ORDER BY nome COLLATE NOCASE")]
    funcs = [dict(r) for r in con.execute("SELECT id, nome, area, funcao, ativo, desligamento FROM funcionarios ORDER BY nome COLLATE NOCASE")]
    ativos = {f["id"] for f in funcs if _func_ativo(con, f["id"])}
    lista = [{"id": u["id"], "usuario": u["usuario"], "nome": u["nome"], "func_id": u["func_id"], "tipo": u["tipo"],
              "abas": u["abas"], "trocar_senha": bool(u["trocar_senha"]), "bloqueado": bool(u["bloqueado"]),
              "funcionario_ativo": u["func_id"] is None or u["func_id"] in ativos, "ultimo_acesso": u["ultimo_acesso"]} for u in us]
    usados = {u["func_id"] for u in us if u["func_id"] is not None}
    return {"usuarios": lista, "abas": [{"chave": k, "rotulo": r, "grupo": g} for k, r, g in ABAS],
            "funcionarios": [{"id": f["id"], "nome": f["nome"], "area": f["area"], "funcao": f["funcao"]}
                             for f in funcs if f["id"] in ativos and f["id"] not in usados]}


def criar(con, dados, quem_admin):
    """Novo usuário: do cadastro de funcionários (func_id) ou só com o nome (quem não está no quadro). Devolve a senha
    sorteada (aparece uma vez na tela; no banco fica só o hash)."""
    tipo = dados.get("tipo") or "operacional"
    if tipo not in TIPOS:
        raise ValueError("Tipo inválido.")
    _pode_gerir(quem_admin, tipo)
    abas = [] if tipo == "master" else _limpa_abas(dados.get("abas") or [])
    func_id = dados.get("func_id")
    senha = gerar_senha()
    with db.WRITE_LOCK:
        tabela(con)
        if func_id not in (None, ""):
            try:
                func_id = int(func_id)
            except (TypeError, ValueError):
                raise ValueError("Funcionário inválido.")
            f = con.execute("SELECT nome FROM funcionarios WHERE id=?", (func_id,)).fetchone()
            if not f or not _func_ativo(con, func_id):
                raise ValueError("Funcionário não encontrado ou desligado.")
            if con.execute("SELECT 1 FROM acesso_usuarios WHERE func_id=?", (func_id,)).fetchone():
                raise ValueError("Este funcionário já tem acesso.")
            nome = f["nome"]
        else:
            func_id = None
            nome = " ".join(str(dados.get("nome") or "").split())
            if len(nome) < 3:
                raise ValueError("Informe o nome de quem vai usar o acesso.")
        usuario = _gerar_usuario(con, nome)
        agora = _agora()
        cur = con.execute("INSERT INTO acesso_usuarios (usuario, nome, func_id, tipo, abas, senha_hash, trocar_senha, criado, atualizado) "
                          "VALUES (?,?,?,?,?,?,1,?,?)", (usuario, nome, func_id, tipo, json.dumps(abas), acesso._hash(senha), agora, agora))
        uid = cur.lastrowid
        trilha.registrar(con, "acesso: criar usuário", "acesso_usuarios", uid, None,
                         {"usuario": usuario, "nome": nome, "tipo": tipo, "abas": abas})
        con.commit()
    return {"id": uid, "usuario": usuario, "senha": senha}


def alterar(con, uid, dados, quem_admin):
    """Muda as abas (e o tipo, só no computador principal). Derruba as sessões abertas do usuário: vale na hora."""
    with db.WRITE_LOCK:
        tabela(con)
        u = _linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?", (uid,)).fetchone())
        if not u:
            raise LookupError("Usuário não encontrado.")
        _pode_gerir(quem_admin, u["tipo"])
        tipo = dados.get("tipo") or u["tipo"]
        if tipo not in TIPOS:
            raise ValueError("Tipo inválido.")
        _pode_gerir(quem_admin, tipo)
        abas = [] if tipo == "master" else _limpa_abas(dados.get("abas") if "abas" in dados else u["abas"])
        con.execute("UPDATE acesso_usuarios SET tipo=?, abas=?, atualizado=? WHERE id=?", (tipo, json.dumps(abas), _agora(), uid))
        trilha.registrar(con, "acesso: alterar abas", "acesso_usuarios", uid, {"tipo": u["tipo"], "abas": u["abas"]},
                         {"tipo": tipo, "abas": abas})
        _encerrar(con, uid)
        con.commit()
    return {"ok": True}


def nova_senha(con, uid, quem_admin):
    """Gera outra senha de 8 números, desbloqueia e pede a troca no próximo acesso."""
    senha = gerar_senha()
    with db.WRITE_LOCK:
        tabela(con)
        u = _linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?", (uid,)).fetchone())
        if not u:
            raise LookupError("Usuário não encontrado.")
        _pode_gerir(quem_admin, u["tipo"])
        con.execute("UPDATE acesso_usuarios SET senha_hash=?, trocar_senha=1, erros=0, bloqueado=0, atualizado=? WHERE id=?",
                    (acesso._hash(senha), _agora(), uid))
        trilha.registrar(con, "acesso: nova senha", "acesso_usuarios", uid, {"bloqueado": bool(u["bloqueado"])}, {"bloqueado": False})
        _encerrar(con, uid)
        con.commit()
    return {"id": uid, "usuario": u["usuario"], "senha": senha}


def remover(con, uid, quem_admin):
    with db.WRITE_LOCK:
        tabela(con)
        u = _linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?", (uid,)).fetchone())
        if not u:
            raise LookupError("Usuário não encontrado.")
        _pode_gerir(quem_admin, u["tipo"])
        con.execute("DELETE FROM acesso_usuarios WHERE id=?", (uid,))
        trilha.registrar(con, "acesso: remover usuário", "acesso_usuarios", uid,
                         {"usuario": u["usuario"], "tipo": u["tipo"], "abas": u["abas"]}, None)
        _encerrar(con, uid)
        con.commit()
    return {"ok": True}


def _encerrar(con, uid):
    acesso._tabela(con)
    con.execute("DELETE FROM sessoes WHERE usuario_id=?", (uid,))


# --------------------------------------------------------------------- login e troca de senha
class Bloqueado(Exception):
    pass


_HASH_FALSO = acesso._hash(secrets.token_hex(8))      # usuário inexistente: confere mesmo assim (mesmo tempo de resposta)


PRECISA_CODIGO = "precisa_codigo"          # senha certa do administrador, falta o código do celular


def _msg_bloqueio(u):
    if u["tipo"] == "admin":
        return f"Administrador bloqueado depois de {ERROS_BLOQUEIO} erros seguidos. Tente de novo em {ADMIN_ESPERA_MIN} minutos."
    return "Usuário bloqueado depois de 5 senhas erradas. Peça a um master para gerar uma senha nova."


def _erro_login(con, u, motivo):
    """Conta um erro (senha ou código); no 5º seguido, bloqueia (o administrador por 15 minutos)."""
    ate = (dt.datetime.now() + dt.timedelta(minutes=ADMIN_ESPERA_MIN)).isoformat(timespec="seconds") if u["tipo"] == "admin" else None
    with db.WRITE_LOCK:
        con.execute("UPDATE acesso_usuarios SET erros=erros+1, bloqueado=CASE WHEN erros+1>=? THEN 1 ELSE bloqueado END, "
                    "bloqueado_ate=CASE WHEN erros+1>=? THEN ? ELSE bloqueado_ate END WHERE id=?",
                    (ERROS_BLOQUEIO, ERROS_BLOQUEIO, ate, u["id"]))
        r = con.execute("SELECT erros, bloqueado FROM acesso_usuarios WHERE id=?", (u["id"],)).fetchone()
        trilha.registrar(con, f"acesso: {motivo}" + (" (bloqueado)" if r["bloqueado"] else ""), "acesso_usuarios",
                         u["id"], None, {"erros": r["erros"]})
        con.commit()
    if r["bloqueado"]:
        raise Bloqueado(_msg_bloqueio(u))


def _abrir_sessao(con, u, ip, extra=None):
    acesso.limpar_sessoes(con)
    token = secrets.token_urlsafe(32)
    agora = _agora()
    with db.WRITE_LOCK:
        acesso._tabela(con)
        con.execute(f"UPDATE acesso_usuarios SET erros=0, bloqueado=0, bloqueado_ate=NULL, ultimo_acesso=?{extra or ''} WHERE id=?",
                    (agora, u["id"]))
        con.execute("INSERT INTO sessoes (token_hash, papel, criado, ip, ultimo, usuario_id) VALUES (?,?,?,?,?,?)",
                    (hashlib.sha256(token.encode()).hexdigest(), "usuario", agora, ip, agora, u["id"]))
        trilha.registrar(con, "acesso: entrou", "acesso_usuarios", u["id"])
        con.commit()
    return token


def login(con, usuario, senha, ip, codigo=None, local=False):
    """Devolve (token, usuário), None (usuário ou senha errados) ou PRECISA_CODIGO (administrador: senha certa, falta o
    código do celular). Bloqueado: exceção. Pela rede só com o acesso pela rede ligado; no computador principal, sempre."""
    if not local and not acesso.rede_ativa():
        return None
    usuario = str(usuario or "").strip().lower()
    senha = str(senha or "").strip()
    with db.WRITE_LOCK:
        tabela(con)
        u = _linha(con.execute("SELECT * FROM acesso_usuarios WHERE usuario=?", (usuario,)).fetchone())
    certo = acesso._confere(senha, (u["senha_hash"] or _HASH_FALSO) if u else _HASH_FALSO) and bool(u and u["senha_hash"])
    if not u:
        return None
    quem = trilha.QUEM.set((rotulo(u), ip))
    try:
        if u["bloqueado"] and u["tipo"] == "admin" and str(u.get("bloqueado_ate") or "") <= _agora():
            with db.WRITE_LOCK:                  # passou a espera do administrador: libera
                con.execute("UPDATE acesso_usuarios SET bloqueado=0, erros=0, bloqueado_ate=NULL WHERE id=?", (u["id"],))
                con.commit()
            u["bloqueado"], u["erros"] = 0, 0
        if u["bloqueado"]:
            raise Bloqueado(_msg_bloqueio(u))
        if not certo:
            _erro_login(con, u, "senha errada")
            return None
        if u["tipo"] not in TIPOS or not _func_ativo(con, u["func_id"]):
            return None
        extra = None
        if u["tipo"] == "admin":
            if not u.get("totp_cifrado"):
                return None                      # zerado: configura de novo na tela do servidor
            if not str(codigo or "").strip():
                return PRECISA_CODIGO
            from . import segredo, totp
            try:
                seg = segredo.abrir(u["totp_cifrado"])
            except ValueError:
                raise Bloqueado("O código do administrador foi cadastrado em outro computador. Rode o RESETAR_ADMIN neste "
                                "servidor e configure o administrador de novo.")
            passo = totp.conferir(seg, codigo, u.get("totp_passo"))
            if passo is None:
                _erro_login(con, u, "código do celular errado")
                return None
            extra = f", totp_passo={int(passo)}"
        return _abrir_sessao(con, u, ip, extra), u
    finally:
        trilha.QUEM.reset(quem)


# --------------------------------------------------------------------- administrador: primeira configuração e recuperação
_PENDENTES: dict = {}                       # configuração em andamento: token -> dados (só na memória, 10 minutos)
_PEND_MIN = 10


def admin_configurado(con) -> bool:
    with db.WRITE_LOCK:
        tabela(con)
        r = con.execute("SELECT 1 FROM acesso_usuarios WHERE tipo='admin' AND COALESCE(senha_hash,'')<>'' "
                        "AND COALESCE(totp_cifrado,'')<>''").fetchone()
    return bool(r)


def iniciar_admin(con, dados) -> dict:
    """1º passo (só no computador principal, sem administrador configurado): usuário, nome e senha. Devolve o segredo e o
    QR Code para o app do celular; nada é gravado até o código ser confirmado."""
    if admin_configurado(con):
        raise PermissionError("O administrador já está configurado.")
    usuario = str(dados.get("usuario") or "").strip().lower()
    nome = " ".join(str(dados.get("nome") or "").split())
    senha, conf = str(dados.get("senha") or "").strip(), str(dados.get("confirmar") or "").strip()
    if not (3 <= len(usuario) <= 30) or not all(c.isalnum() or c in "._-" for c in usuario) or not usuario.isascii():
        raise ValueError("Usuário: de 3 a 30 letras ou números, sem espaço nem acento (pode ter ponto).")
    if len(nome) < 3:
        raise ValueError("Informe o nome do administrador.")
    if len(senha) < ADMIN_SENHA_MIN:
        raise ValueError(f"A senha do administrador precisa de pelo menos {ADMIN_SENHA_MIN} caracteres.")
    msg = _senha_fraca(senha)
    if msg:
        raise ValueError(msg)
    if senha != conf:
        raise ValueError("A confirmação não é igual à senha.")
    with db.WRITE_LOCK:
        tabela(con)
        r = con.execute("SELECT tipo FROM acesso_usuarios WHERE usuario=?", (usuario,)).fetchone()
    if r and r["tipo"] != "admin":
        raise ValueError("Este usuário já existe. Escolha outro.")
    from . import qrcode_mini, totp
    seg = totp.novo_segredo()
    tok = secrets.token_urlsafe(24)
    agora = dt.datetime.now()
    for k in [k for k, v in _PENDENTES.items() if v["ate"] < agora]:
        _PENDENTES.pop(k, None)
    _PENDENTES[tok] = {"usuario": usuario, "nome": nome, "senha_hash": acesso._hash(senha), "segredo": seg,
                       "ate": agora + dt.timedelta(minutes=_PEND_MIN)}
    endereco = totp.uri(seg, usuario)
    return {"token": tok, "segredo": seg, "qr": [[1 if x else 0 for x in lin] for lin in qrcode_mini.gerar(endereco)]}


def confirmar_admin(con, dados, ip):
    """2º passo: o código que o app mostrou. Grava o administrador (segredo cifrado pelo Windows) e já abre a sessão."""
    p = _PENDENTES.get(str(dados.get("token") or ""))
    if not p or p["ate"] < dt.datetime.now():
        raise ValueError("A configuração expirou. Comece de novo.")
    from . import segredo, totp
    passo = totp.conferir(p["segredo"], dados.get("codigo"))
    if passo is None:
        raise ValueError("Código errado. Confira se o app mostra a conta Lumeris e digite o código que está na tela agora.")
    with db.WRITE_LOCK:
        tabela(con)
        if con.execute("SELECT 1 FROM acesso_usuarios WHERE tipo='admin' AND COALESCE(senha_hash,'')<>'' "
                       "AND COALESCE(totp_cifrado,'')<>''").fetchone():
            raise PermissionError("O administrador já está configurado.")
        antigos = [r["id"] for r in con.execute("SELECT id FROM acesso_usuarios WHERE tipo='admin'")]
        for aid in antigos:
            _encerrar(con, aid)
        con.execute("DELETE FROM acesso_usuarios WHERE tipo='admin'")
        agora = _agora()
        uid = con.execute("INSERT INTO acesso_usuarios (usuario, nome, func_id, tipo, abas, senha_hash, trocar_senha, criado, atualizado, "
                          "totp_cifrado, totp_passo) VALUES (?,?,NULL,'admin','[]',?,0,?,?,?,?)",
                          (p["usuario"], p["nome"], p["senha_hash"], agora, agora, segredo.proteger(p["segredo"]), passo)).lastrowid
        quem = trilha.QUEM.set((f'{p["usuario"]} (admin)', ip))
        try:
            trilha.registrar(con, "acesso: administrador configurado", "acesso_usuarios", uid, None,
                             {"usuario": p["usuario"], "nome": p["nome"]})
        finally:
            trilha.QUEM.reset(quem)
        con.commit()
    _PENDENTES.clear()
    u = obter(con, uid)
    return _abrir_sessao(con, u, ip), u


def resetar_admin(con) -> int:
    """RESETAR_ADMIN (só rodando no próprio servidor): zera a senha e o código do celular do administrador e encerra as
    sessões dele. Na próxima abertura, a tela do servidor pede para configurar de novo. Os outros usuários não mudam."""
    with db.WRITE_LOCK:
        tabela(con)
        ids = [r["id"] for r in con.execute("SELECT id FROM acesso_usuarios WHERE tipo='admin'")]
        for aid in ids:
            _encerrar(con, aid)
            con.execute("UPDATE acesso_usuarios SET senha_hash='', totp_cifrado=NULL, totp_passo=NULL, erros=0, bloqueado=0, "
                        "bloqueado_ate=NULL, atualizado=? WHERE id=?", (_agora(), aid))
            quem = trilha.QUEM.set(("RESETAR_ADMIN (no servidor)", "local"))
            try:
                trilha.registrar(con, "acesso: administrador zerado", "acesso_usuarios", aid)
            finally:
                trilha.QUEM.reset(quem)
        con.commit()
    return len(ids)


def _senha_fraca(s):
    if len(s) < NOVA_SENHA_MIN:
        return f"Use pelo menos {NOVA_SENHA_MIN} caracteres."
    if len(set(s)) == 1:
        return "Não use o mesmo caractere repetido."
    if s.isdigit() and (s in "01234567890123456789" or s in "98765432109876543210"):
        return "Não use números em sequência."
    return None


def trocar_senha(con, uid, atual, nova, token_hash=None):
    """Troca pela senha da própria pessoa. Encerra as outras sessões dela (fica só esta)."""
    atual, nova = str(atual or "").strip(), str(nova or "").strip()
    with db.WRITE_LOCK:
        tabela(con)
        u = _linha(con.execute("SELECT * FROM acesso_usuarios WHERE id=?", (uid,)).fetchone())
        if not u:
            raise LookupError("Usuário não encontrado.")
        if not acesso._confere(atual, u["senha_hash"]):
            raise ValueError("A senha atual não confere.")
        msg = _senha_fraca(nova)
        if not msg and u["tipo"] == "admin" and len(nova) < ADMIN_SENHA_MIN:
            msg = f"A senha do administrador precisa de pelo menos {ADMIN_SENHA_MIN} caracteres."
        if msg:
            raise ValueError(msg)
        if nova == atual:
            raise ValueError("A senha nova precisa ser diferente da atual.")
        con.execute("UPDATE acesso_usuarios SET senha_hash=?, trocar_senha=0, erros=0, atualizado=? WHERE id=?",
                    (acesso._hash(nova), _agora(), uid))
        trilha.registrar(con, "acesso: trocou a senha", "acesso_usuarios", uid)
        acesso._tabela(con)
        con.execute("DELETE FROM sessoes WHERE usuario_id=? AND token_hash<>?", (uid, token_hash or ""))
        con.commit()
    return {"ok": True}
