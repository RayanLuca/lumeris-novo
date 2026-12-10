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
    # ERP único (7/12/2026): mesma ordem e mesmos grupos do menu (Comercial -> Projetos -> Financeiro -> Banco)
    ("comercial", "Comercial", "Relatórios"), ("financeiro", "DRE Financeiro", "Relatórios"),
    ("dre_contabil", "DRE Contábil", "Relatórios"), ("planejamento", "Fluxo de Planejamento", "Relatórios"),
    # 8/12/2026: a Agenda deixou de ser aba liberada: todo login tem a sua (o servidor separa pelo dono)
    ("avisos", "Comunicação", "Rotina"),
    # 8/12/2026: o vendedor vê só as próprias vendas e OPs; o gestor de área vê as da equipe; acesso total vê todas
    ("crm", "CRM e oportunidades", "Comercial"), ("vendas", "Vendas e ranking", "Comercial"),
    ("precificacao", "Precificação", "Comercial"), ("clientes", "Cadastro de clientes", "Comercial"),
    # 8/12/2026: módulos Projetos e Instalação no padrão do ERP oficial
    ("protocolos", "Central de Protocolos", "Projetos"), ("obras", "Status dos projetos (e Status Vendas)", "Projetos"),
    ("instalacoes", "Instalações", "Instalação"),
    ("instalacao", "Projetos instalação", "Financeiro"), ("manutencao", "Projetos manutenção", "Financeiro"),
    ("continua", "Manutenção Preventiva", "Financeiro"), ("seguro", "Seguro", "Financeiro"),
    ("monitoramento", "Monitoramento", "Financeiro"), ("projeto360", "Projeto 360°", "Financeiro"),
    ("conciliacao", "Conciliação bancária", "Banco"), ("pagar", "Contas a pagar", "Banco"),
    ("receber", "Contas a receber", "Banco"), ("extrato", "Extrato de movimentações", "Banco"),
    ("custos", "Contas fixas", "Banco"), ("fluxo", "Fluxo de caixa", "Banco"),
    ("fiscal", "Painel fiscal", "Fiscal"), ("fiscal_emitidas", "Notas emitidas", "Fiscal"),
    ("fiscal_recebidas", "Notas recebidas", "Fiscal"),
    ("estoque", "Estoque, Produtos e Fornecedores", "Instalação"),
    ("entregas", "Entrega técnica", "Instalação"),     # 3/12/2026: saiu de dentro do Estoque; liberada à parte pelo master
    # 8/12/2026: equipe do app de campo e projetos liberados a ela (endereço e chave do app continuam só do acesso total)
    ("campo", "App de campo (equipe e projetos)", "Instalação"),
    ("presenca", "Controle de presença", "Instalação"), ("rh", "RH e Pessoas", "Pessoas"),
    ("folha", "Folha de pagamento", "Pessoas"),     # 4/12/2026: saiu de RH e Pessoas; quem tem RH continua vendo
)
CHAVES_ABAS = tuple(a[0] for a in ABAS)
GRUPO = {a[0]: a[2] for a in ABAS}

# Quadro de acessos (8/12/2026). Três níveis: acesso total (tipo master), gestor de área (operacional que vê e mexe nos
# dados da equipe dele: OPs, vendas, ranking, agenda e tarefas) e colaborador (só o que é dele). Cada aba liberada pode
# ser "ver e editar" ou só "ver" (abas_ver: só as leituras passam no servidor). Funções especiais vão à parte.
NIVEIS = (("total", "Acesso total"), ("gestor", "Gestor de área"), ("colaborador", "Colaborador"))
FUNCOES = (
    ("travar_agenda", "Travar a agenda de todos", "Agenda"),
    ("ver_agenda_todos", "Ver a agenda de todos (sem mexer)", "Agenda"),
    ("ver_salarios", "Ver salários e custo por pessoa", "Pessoas"),
)
CHAVES_FUNCOES = tuple(f[0] for f in FUNCOES)
# modelos prontos: um clique marca as abas do perfil; depois dá para ajustar pessoa por pessoa
PERFIS_PADRAO = (
    ("Vendedor", ["crm", "vendas", "precificacao", "clientes", "avisos"], [], []),
    ("Financeiro", ["pagar", "receber", "conciliacao", "extrato", "custos", "fluxo", "instalacao", "manutencao", "continua",
                    "seguro", "monitoramento", "projeto360", "financeiro", "clientes", "fiscal_recebidas", "avisos"], [], []),
    ("Almoxarifado", ["estoque", "entregas", "campo", "obras", "avisos"], [], []),
    ("Projetos e obras", ["obras", "protocolos", "instalacoes", "entregas", "campo", "projeto360", "avisos"], ["projeto360"], []),
    ("RH", ["rh", "presenca", "folha", "avisos"], [], ["ver_salarios"]),
)
# abas que recebem o plano de contas, empresas e categorias no /meta (antes era "grupo Relatórios/Projetos/Banco/Fiscal";
# virou lista fixa em 7/12/2026 para a troca de nome dos grupos no menu não mudar quem vê o quê)
ABAS_COM_PLANO = frozenset((
    "comercial", "financeiro", "dre_contabil", "planejamento",
    "instalacao", "manutencao", "continua", "seguro", "monitoramento", "clientes", "projeto360", "precificacao",
    "conciliacao", "pagar", "receber", "extrato", "custos", "fluxo",
    "fiscal", "fiscal_emitidas", "fiscal_recebidas",
))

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
    # ERP único (7/12/2026). O vendedor registra a venda pela rota do CRM; o servidor grava projeto e parcelas no
    # Financeiro. Nenhuma destas abas abre as tabelas do Financeiro (instalacao, contas…) diretamente.
    "crm": [(G, "crm/opcoes", True), (None, "crm/oportunidades", False), (("PUT",), "crm/atividades", False),
            (("GET", "DELETE"), "crm/anexos", False),
            (G, "crm/vendas", False), (G, "crm/ranking", True), (G, "fiscal/tomadores", True)],
    # 8/12/2026: Rank de vendas (meta por dezena, dados manuais e TV); gravar meta/dados: só acesso total ou gestor (servidor)
    "vendas": [(G, "crm/opcoes", True), (G, "crm/vendas", False), (G, "crm/ranking", True), (None, "crm/rank", False)],
    # app de campo (8/12/2026): pessoas, senha, projetos liberados e "Buscar agora"; config e testar ficam de fora
    "campo": [(None, "campo/pessoas", False), (G, "campo/projetos", True), (P, "campo/buscar", True), (G, "campo/andamento", True),
              (G, "entrega/projetos", True)],             # a lista de projetos da tela Entrega técnica, só leitura
    "obras": [(G, "crm/opcoes", True), (G, "obras/painel", True), (("PUT",), "obras/status", True),
              (("GET", "PUT"), "obras/projetos", False)],       # Status dos projetos: ficha, kit e homologação
    "instalacoes": [(None, "obras/servicos", False), (G, "obras/servicos-opcoes", True)],
    "protocolos": [(G, "crm/opcoes", True), (None, "obras/protocolos", False), (G, "obras/painel", True),
                   (G, "obras/protocolos-opcoes", True), (None, "obras/protocolos-listas", False)],
    "avisos": [(G, "crm/opcoes", True), (None, "avisos", False)],
    # 1º/12/2026: Orçado × Realizado. Metas e regras do bônus só o master muda (o servidor recusa o operacional)
    # 2/12/2026: Configurações (regras com vigência): o operacional vê; gravar, só master (o servidor recusa)
    "comercial": _CRUD + [(None, "operacional", False), (G, "comercial/orcado", True), (G, "comercial/regras", True)],
    "financeiro": _PROJETO_DRE + [(G, "dre", False), (G, "resumo", True), (G, "kpis", True), (("PUT",), "kpis/metas", True),
                                  (G, "painel/composicao", True), (None, "relatorio", True), (G, "fluxo", True),
                                  (G, "export/relatorio.xlsx", True), (G, "banco/contas", True), (G, "contas", True),
                                  (G, "instalacao", True), (G, "manutencao", True)],
    "dre_contabil": [(G, "dre-contabil", True)],
    "planejamento": [(G, "planejamento", True)],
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


def pode_operacional(abas, method, path, body=None, con=None, abas_ver=None):
    """path sem o prefixo /api/. True se alguma aba liberada usa esta rota. Aba "só ver" (abas_ver) vale só para GET."""
    abas = set(abas or ())
    todas = set(abas)                               # o ano / mês do topo da tela vale também para quem só vê
    if method != "GET":
        abas -= set(abas_ver or ())
    p = path.strip("/")
    if p in SEMPRE or p == "acesso/minha-senha":
        return True
    if p == "agenda" or p.startswith("agenda/"):     # 8/12/2026: todo login tem agenda; o servidor mostra só a dele
        return True
    if method == "GET" and (p == "params" or (p.startswith("consulta/") and len(p.split("/")) == 3)):
        return True
    if p == "params" and method == "PUT":
        # o ano e o mês de fechamento do topo da tela (valem para todos, como no computador principal)
        return bool(todas) and isinstance(body, dict) and bool(body) and set(body) <= PARAMS_TELA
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
    return "financeiro" if "pagar" in u["abas"] and "pagar" not in (u.get("abas_ver") or ()) else "operador"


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
        financeiro = any(a in ABAS_COM_PLANO for a in abas)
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
    # a Folha de pagamento mostra salários (4/12/2026); 8/12/2026: ou a função especial "Ver salários"
    folha = "rh" in abas or "folha" in abas or "ver_salarios" in (u.get("funcoes") or ())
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
    for c, t in (("totp_cifrado", "TEXT"), ("totp_passo", "INTEGER"), ("bloqueado_ate", "TEXT"),
                 # quadro de acessos (8/12/2026): gestor de área, equipe, abas só para ver, funções especiais, modelo usado
                 ("gestor", "INTEGER NOT NULL DEFAULT 0"), ("areas", "TEXT NOT NULL DEFAULT '[]'"),
                 ("equipe_mais", "TEXT NOT NULL DEFAULT '[]'"), ("equipe_menos", "TEXT NOT NULL DEFAULT '[]'"),
                 ("abas_ver", "TEXT NOT NULL DEFAULT '[]'"), ("funcoes", "TEXT NOT NULL DEFAULT '[]'"), ("perfil", "TEXT")):
        if c not in cols:                        # administrador com código do celular (27/11/2026)
            con.execute(f"ALTER TABLE acesso_usuarios ADD COLUMN {c} {t}")
    con.execute("CREATE TABLE IF NOT EXISTS acesso_perfis (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL UNIQUE, "
                "abas TEXT NOT NULL DEFAULT '[]', abas_ver TEXT NOT NULL DEFAULT '[]', funcoes TEXT NOT NULL DEFAULT '[]', atualizado TEXT)")
    if not con.execute("SELECT 1 FROM acesso_perfis LIMIT 1").fetchone():
        for nome, abas, ver, funcs in PERFIS_PADRAO:
            con.execute("INSERT INTO acesso_perfis (nome, abas, abas_ver, funcoes, atualizado) VALUES (?,?,?,?,?)",
                        (nome, json.dumps(abas), json.dumps(ver), json.dumps(funcs), _agora()))


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _lista_json(txt):
    try:
        v = json.loads(txt or "[]")
    except (TypeError, ValueError):
        return []
    return v if isinstance(v, list) else []


def _abas(txt):
    return [a for a in _lista_json(txt) if a in CHAVES_ABAS]


def _ids(txt):
    out = []
    for x in _lista_json(txt):
        try:
            out.append(int(x))
        except (TypeError, ValueError):
            pass
    return out


def _linha(r):
    if not r:
        return None
    d = dict(r)
    d["abas"] = _abas(d.get("abas"))
    d["abas_ver"] = [a for a in _abas(d.get("abas_ver")) if a in d["abas"]]
    d["funcoes"] = [f for f in _lista_json(d.get("funcoes")) if f in CHAVES_FUNCOES]
    d["areas"] = [str(a) for a in _lista_json(d.get("areas")) if str(a).strip()]
    d["equipe_mais"], d["equipe_menos"] = _ids(d.get("equipe_mais")), _ids(d.get("equipe_menos"))
    d["gestor"] = bool(d.get("gestor")) and d.get("tipo") == "operacional"
    return d


def nivel(u):
    return "total" if u["tipo"] in ("admin", "master") else "gestor" if u.get("gestor") else "colaborador"


def _chave_area(a):
    return _sem_acento(str(a or "")).strip().lower()


def equipe_de(con, u):
    """Ids dos logins que o gestor de área comanda (ele incluído): os da(s) área(s) dele no cadastro de funcionários,
    mais os acrescentados à mão, menos os tirados. Acesso total não tem equipe (vê todos): devolve None."""
    if u["tipo"] in ("admin", "master"):
        return None
    ids = {u["id"]}
    if not u.get("gestor"):
        return ids
    areas = {_chave_area(a) for a in u.get("areas") or []}
    if areas:
        for r in con.execute("SELECT a.id, f.area FROM acesso_usuarios a JOIN funcionarios f ON f.id=a.func_id "
                             "WHERE a.tipo='operacional'"):
            if _chave_area(r["area"]) in areas:
                ids.add(r["id"])
    validos = {r["id"] for r in con.execute("SELECT id FROM acesso_usuarios WHERE tipo='operacional'")}
    ids |= set(u.get("equipe_mais") or []) & validos
    ids -= set(u.get("equipe_menos") or [])
    ids.add(u["id"])
    return ids


def contexto(con, u):
    """O que o servidor põe em trilha.USUARIO a cada pedido (8/12/2026): quem é, nível, equipe e funções especiais."""
    d = {k: u[k] for k in ("id", "nome", "tipo", "abas")}
    d.update({"abas_ver": list(u.get("abas_ver") or []), "funcoes": list(u.get("funcoes") or []), "gestor": nivel(u) == "gestor"})
    eq = equipe_de(con, u)
    d["equipe"] = sorted(eq) if eq is not None else None
    return d


def _publico(u):
    return {"id": u["id"], "usuario": u["usuario"], "nome": u["nome"], "tipo": u["tipo"], "abas": list(u["abas"]),
            "abas_ver": list(u.get("abas_ver") or []), "funcoes": list(u.get("funcoes") or []), "nivel": nivel(u)}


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
    """Quadro de acessos: usuários (com nível, área, equipe e permissões), funcionários para escolher (só nome, área,
    função: nada de salário ou documento), abas, funções especiais, áreas e modelos prontos."""
    with db.WRITE_LOCK:
        tabela(con)
        con.commit()
        us = [_linha(r) for r in con.execute("SELECT * FROM acesso_usuarios WHERE tipo<>'admin' ORDER BY nome COLLATE NOCASE")]
    funcs = [dict(r) for r in con.execute("SELECT id, nome, area, funcao, ativo, desligamento FROM funcionarios ORDER BY nome COLLATE NOCASE")]
    ativos = {f["id"] for f in funcs if _func_ativo(con, f["id"])}
    area_de = {f["id"]: f["area"] for f in funcs}
    nomes = {u["id"]: u["nome"] for u in us}
    lista = []
    for u in us:
        eq = equipe_de(con, u)
        lista.append({"id": u["id"], "usuario": u["usuario"], "nome": u["nome"], "func_id": u["func_id"], "tipo": u["tipo"],
                      "nivel": nivel(u), "area": area_de.get(u["func_id"]) or "", "abas": u["abas"], "abas_ver": u["abas_ver"],
                      "funcoes": u["funcoes"], "areas": u["areas"], "equipe_mais": u["equipe_mais"], "equipe_menos": u["equipe_menos"],
                      "equipe": [nomes[i] for i in sorted(eq or (), key=lambda i: nomes.get(i, "")) if i != u["id"] and i in nomes]
                      if u.get("gestor") else [],
                      "perfil": u.get("perfil") or "", "trocar_senha": bool(u["trocar_senha"]), "bloqueado": bool(u["bloqueado"]),
                      "funcionario_ativo": u["func_id"] is None or u["func_id"] in ativos, "ultimo_acesso": u["ultimo_acesso"]})
    usados = {u["func_id"] for u in us if u["func_id"] is not None}
    areas = sorted({str(f["area"]).strip() for f in funcs if f["id"] in ativos and str(f["area"] or "").strip()}, key=_chave_area)
    return {"usuarios": lista, "abas": [{"chave": k, "rotulo": r, "grupo": g} for k, r, g in ABAS],
            "funcoes": [{"chave": k, "rotulo": r, "grupo": g} for k, r, g in FUNCOES],
            "niveis": [{"chave": k, "rotulo": r} for k, r in NIVEIS], "areas": areas, "perfis": perfis(con),
            "funcionarios": [{"id": f["id"], "nome": f["nome"], "area": f["area"], "funcao": f["funcao"]}
                             for f in funcs if f["id"] in ativos and f["id"] not in usados]}


def _tipo_do_nivel(dados, atual=None):
    """O nível escolhido na tela vira o tipo gravado: total = master; gestor e colaborador = operacional."""
    nv = dados.get("nivel")
    if nv in (None, ""):
        return dados.get("tipo") or atual or "operacional"
    if nv not in dict(NIVEIS):
        raise ValueError("Nível inválido.")
    return "master" if nv == "total" else "operacional"


def _permissoes(con, dados, tipo, atual=None):
    """Campos de permissão já conferidos. O que não veio fica como estava."""
    atual = atual or {}

    def pega(k, padrao):
        return dados[k] if k in dados else atual.get(k, padrao)
    if tipo == "master":
        return {"abas": [], "abas_ver": [], "funcoes": [], "gestor": 0, "areas": [], "equipe_mais": [], "equipe_menos": [],
                "perfil": None}
    abas = _limpa_abas(pega("abas", []))
    ver = pega("abas_ver", [])
    if not isinstance(ver, list):
        raise ValueError("Lista de abas só para ver inválida.")
    ver = [a for a in _limpa_abas([a for a in ver if a in CHAVES_ABAS]) if a in abas]
    funcs = pega("funcoes", [])
    if not isinstance(funcs, list) or any(f not in CHAVES_FUNCOES for f in funcs):
        raise ValueError("Função especial inválida.")
    nv = dados.get("nivel")
    gestor = (nv == "gestor") if nv else bool(atual.get("gestor"))
    areas = [str(a).strip()[:60] for a in (pega("areas", []) or []) if str(a).strip()] if gestor else []
    ids = {r["id"] for r in con.execute("SELECT id FROM acesso_usuarios WHERE tipo='operacional'")}

    def lista_ids(k):
        v = pega(k, []) or []
        if not isinstance(v, list):
            raise ValueError("Equipe inválida.")
        out = []
        for x in v:
            try:
                x = int(x)
            except (TypeError, ValueError):
                raise ValueError("Equipe inválida.")
            if x not in ids:
                raise ValueError("Pessoa da equipe não encontrada (só colaboradores e gestores entram numa equipe).")
            out.append(x)
        return sorted(set(out))
    perfil = pega("perfil", None)
    return {"abas": abas, "abas_ver": ver, "funcoes": [f for f in CHAVES_FUNCOES if f in funcs], "gestor": 1 if gestor else 0,
            "areas": areas, "equipe_mais": lista_ids("equipe_mais") if gestor else [],
            "equipe_menos": lista_ids("equipe_menos") if gestor else [], "perfil": (str(perfil).strip()[:60] or None) if perfil else None}


_COLS_PERM = ("abas", "abas_ver", "funcoes", "gestor", "areas", "equipe_mais", "equipe_menos", "perfil")


def _valores(p):
    return tuple(json.dumps(p[c]) if isinstance(p[c], list) else p[c] for c in _COLS_PERM)


# --------------------------------------------------------------------- modelos prontos (perfis)
def perfis(con):
    tabela(con)
    out = []
    for r in con.execute("SELECT * FROM acesso_perfis ORDER BY nome COLLATE NOCASE"):
        abas = _abas(r["abas"])
        out.append({"id": r["id"], "nome": r["nome"], "abas": abas, "abas_ver": [a for a in _abas(r["abas_ver"]) if a in abas],
                    "funcoes": [f for f in _lista_json(r["funcoes"]) if f in CHAVES_FUNCOES]})
    return out


def salvar_perfil(con, dados, pid=None):
    nome = " ".join(str(dados.get("nome") or "").split())[:60]
    if len(nome) < 2:
        raise ValueError("Dê um nome ao modelo (ex.: Vendedor).")
    p = _permissoes(con, {"abas": dados.get("abas") or [], "abas_ver": dados.get("abas_ver") or [],
                          "funcoes": dados.get("funcoes") or []}, "operacional")
    with db.WRITE_LOCK:
        tabela(con)
        dup = con.execute("SELECT id FROM acesso_perfis WHERE nome=? COLLATE NOCASE", (nome,)).fetchone()
        if dup and dup["id"] != pid:
            raise ValueError("Já existe um modelo com este nome.")
        vals = (nome, json.dumps(p["abas"]), json.dumps(p["abas_ver"]), json.dumps(p["funcoes"]), _agora())
        if pid:
            if not con.execute("SELECT 1 FROM acesso_perfis WHERE id=?", (pid,)).fetchone():
                raise LookupError("Modelo não encontrado.")
            con.execute("UPDATE acesso_perfis SET nome=?, abas=?, abas_ver=?, funcoes=?, atualizado=? WHERE id=?", vals + (pid,))
        else:
            pid = con.execute("INSERT INTO acesso_perfis (nome, abas, abas_ver, funcoes, atualizado) VALUES (?,?,?,?,?)", vals).lastrowid
        trilha.registrar(con, "acesso: salvar modelo", "acesso_perfis", pid, None, {"nome": nome, **p})
        con.commit()
    return {"id": pid, "perfis": perfis(con)}


def excluir_perfil(con, pid):
    with db.WRITE_LOCK:
        tabela(con)
        r = con.execute("SELECT nome FROM acesso_perfis WHERE id=?", (pid,)).fetchone()
        if not r:
            raise LookupError("Modelo não encontrado.")
        con.execute("DELETE FROM acesso_perfis WHERE id=?", (pid,))
        trilha.registrar(con, "acesso: excluir modelo", "acesso_perfis", pid, {"nome": r["nome"]}, None)
        con.commit()
    return {"perfis": perfis(con)}


def criar(con, dados, quem_admin):
    """Novo usuário: do cadastro de funcionários (func_id) ou só com o nome (quem não está no quadro). Devolve a senha
    sorteada (aparece uma vez na tela; no banco fica só o hash)."""
    tipo = _tipo_do_nivel(dados)
    if tipo not in TIPOS:
        raise ValueError("Tipo inválido.")
    _pode_gerir(quem_admin, tipo)
    func_id = dados.get("func_id")
    senha = gerar_senha()
    with db.WRITE_LOCK:
        tabela(con)
        perm = _permissoes(con, dados, tipo)
        abas = perm["abas"]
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
        cur = con.execute("INSERT INTO acesso_usuarios (usuario, nome, func_id, tipo, senha_hash, trocar_senha, criado, atualizado, "
                          + ", ".join(_COLS_PERM) + ") VALUES (?,?,?,?,?,1,?,?," + ",".join("?" * len(_COLS_PERM)) + ")",
                          (usuario, nome, func_id, tipo, acesso._hash(senha), agora, agora) + _valores(perm))
        uid = cur.lastrowid
        trilha.registrar(con, "acesso: criar usuário", "acesso_usuarios", uid, None,
                         {"usuario": usuario, "nome": nome, "tipo": tipo, **perm})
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
        tipo = _tipo_do_nivel(dados, u["tipo"])
        if tipo not in TIPOS:
            raise ValueError("Tipo inválido.")
        _pode_gerir(quem_admin, tipo)
        perm = _permissoes(con, dados, tipo, u)
        if uid in perm["equipe_mais"]:
            perm["equipe_mais"] = [i for i in perm["equipe_mais"] if i != uid]
        con.execute("UPDATE acesso_usuarios SET tipo=?, atualizado=?, " + ", ".join(f"{c}=?" for c in _COLS_PERM) + " WHERE id=?",
                    (tipo, _agora()) + _valores(perm) + (uid,))
        trilha.registrar(con, "acesso: alterar permissões", "acesso_usuarios", uid,
                         {"tipo": u["tipo"], **{c: u.get(c) for c in _COLS_PERM}}, {"tipo": tipo, **perm})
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
        for r in con.execute("SELECT id, equipe_mais, equipe_menos FROM acesso_usuarios WHERE gestor=1").fetchall():
            mais, menos = [i for i in _ids(r["equipe_mais"]) if i != uid], [i for i in _ids(r["equipe_menos"]) if i != uid]
            con.execute("UPDATE acesso_usuarios SET equipe_mais=?, equipe_menos=? WHERE id=?", (json.dumps(mais), json.dumps(menos), r["id"]))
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


def login(con, usuario, senha, ip, codigo=None, local=False, sem_codigo=False):
    """Devolve (token, usuário), None (usuário ou senha errados) ou PRECISA_CODIGO (administrador: senha certa, falta o
    código do celular). Bloqueado: exceção. Pela rede só com o acesso pela rede ligado; no computador principal, sempre.
    sem_codigo: modo desenvolvimento (o servidor só passa True neste computador, sem rede): a senha basta."""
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
        if u["tipo"] == "admin" and not sem_codigo:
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


def configurar_admin_sem_celular(con, dados, ip):
    """Modo desenvolvimento: cadastra o administrador só com usuário, nome e senha (o segredo do celular é gerado e
    confirmado aqui mesmo). Ao ligar a segurança (LIGAR_SEGURANCA.bat) o administrador é zerado e cadastrado de novo,
    agora com o celular."""
    from . import totp
    r = iniciar_admin(con, dados)
    seg = _PENDENTES[r["token"]]["segredo"]
    return confirmar_admin(con, {"token": r["token"], "codigo": totp.codigo(seg, totp.passo_atual())}, ip)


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
