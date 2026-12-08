"""ERP único (esqueleto, 7/12/2026): módulos que vieram do ERP oficial, refeitos sobre o banco do Financeiro.

- CRM: oportunidades (funil por etapa), atividades de acompanhamento e o pedido ao financeiro.
- Venda: o vendedor registra a venda na oportunidade e o servidor grava DIRETO no Financeiro, no lugar certo:
    instalação -> tabela instalacao        manutenção -> manutencao       preventiva -> preventiva (boletos automáticos)
    seguro -> seguros (número "ISS ...")   monitoramento -> seguros (número "IMS ...")
  com o cliente em fiscal_tomadores, o vendedor e os módulos no projeto (base da comissão e do bônus) e a entrada e as
  parcelas em contas_parcelas (Contas a receber). O comercial NÃO marca nada como recebido: baixa só no Financeiro.
- Obras: status por setor (kit, instalação, homologação) dos projetos de instalação e manutenção.
- Protocolos: concessionária, ART, vistoria… ligados ao projeto.
- Comunicação: avisos entre setores (o pedido ao financeiro também vira aviso).

Regras de segurança (as falhas do ERP oficial que não podem voltar): o servidor escolhe tabela e campos; nada de status
financeiro vindo da tela; venda registrada uma vez só por oportunidade (UNIQUE); tudo que grava passa pela trilha.
"""
from __future__ import annotations

import base64
import datetime as dt
import json
import secrets
from pathlib import Path

from . import db, tables, trilha
from .util import iso, norm_empresa, num

SCHEMA = """
CREATE TABLE IF NOT EXISTS crm_oportunidades (
    id INTEGER PRIMARY KEY AUTOINCREMENT, titulo TEXT, cliente_nome TEXT NOT NULL, cliente_id INTEGER, cpf_cnpj TEXT,
    telefone TEXT, email TEXT, cidade TEXT, origem TEXT, tipo TEXT NOT NULL DEFAULT 'instalacao', empresa TEXT,
    etapa TEXT NOT NULL DEFAULT 'LEAD', valor_estimado REAL, modulos REAL, potencia_kwp REAL, vendedor TEXT,
    precificacao_id INTEGER, motivo_perda TEXT, obs TEXT, venda_id INTEGER, criado_por TEXT, criado_em TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS crm_atividades (
    id INTEGER PRIMARY KEY AUTOINCREMENT, oportunidade_id INTEGER NOT NULL, tipo TEXT, descricao TEXT NOT NULL, data TEXT,
    responsavel TEXT, feito_em TEXT, criado_por TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS vendas (
    id INTEGER PRIMARY KEY AUTOINCREMENT, oportunidade_id INTEGER NOT NULL UNIQUE, data TEXT NOT NULL, tipo TEXT NOT NULL,
    empresa TEXT, cliente_id INTEGER, cliente_nome TEXT, valor REAL NOT NULL, vendedor TEXT, modulos REAL, potencia_kwp REAL,
    kit TEXT, forma TEXT, destino_tab TEXT, destino_ref INTEGER, status TEXT DEFAULT 'REGISTRADA', obs TEXT,
    criado_por TEXT, criado_em TEXT);
CREATE TABLE IF NOT EXISTS obra_status (
    vinc_tab TEXT NOT NULL, vinc_ref INTEGER NOT NULL, setor TEXT NOT NULL, etapa TEXT NOT NULL, obs TEXT, por TEXT,
    atualizado_em TEXT, PRIMARY KEY (vinc_tab, vinc_ref, setor));
CREATE TABLE IF NOT EXISTS protocolos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, vinc_tab TEXT, vinc_ref INTEGER, tipo TEXT NOT NULL, numero TEXT, orgao TEXT,
    status TEXT NOT NULL DEFAULT 'ABERTO', abertura TEXT, prazo TEXT, conclusao TEXT, obs TEXT, criado_por TEXT,
    criado_em TEXT, atualizado_em TEXT);
CREATE TABLE IF NOT EXISTS avisos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, titulo TEXT NOT NULL, texto TEXT, setor TEXT, ref_tipo TEXT, ref_id INTEGER,
    status TEXT DEFAULT 'ABERTO', criado_por TEXT, criado_em TEXT, resolvido_por TEXT, resolvido_em TEXT);
"""

ETAPAS = ("LEAD", "CONTATO", "VISITA", "PROPOSTA", "NEGOCIACAO", "GANHO", "PERDIDO")
ETAPAS_ABERTAS = ETAPAS[:5]
NOMES_ETAPA = {"LEAD": "Lead", "CONTATO": "Contato feito", "VISITA": "Visita técnica", "PROPOSTA": "Proposta enviada",
               "NEGOCIACAO": "Negociação", "GANHO": "Ganho (venda)", "PERDIDO": "Perdido"}
TIPOS = {"instalacao": "Instalação", "manutencao": "Manutenção", "preventiva": "Manutenção preventiva",
         "seguro": "Seguro", "monitoramento": "Monitoramento"}
SETORES = {"kit": ("AGUARDANDO COMPRA", "COMPRADO", "EM TRÂNSITO", "ENTREGUE"),
           "instalacao": ("A AGENDAR", "AGENDADA", "EM EXECUÇÃO", "CONCLUÍDA"),
           "homologacao": ("A PROTOCOLAR", "PROTOCOLADA", "EM ANÁLISE", "APROVADA", "REPROVADA")}
STATUS_PROTOCOLO = ("ABERTO", "EM ANÁLISE", "PENDÊNCIA", "APROVADO", "REPROVADO", "CANCELADO")
TIPOS_PROTOCOLO = ("Homologação concessionária", "ART", "Vistoria", "Prefeitura", "Outro")
SETORES_AVISO = ("GERAL", "COMERCIAL", "FINANCEIRO", "OPERAÇÃO", "ESTOQUE")

CAMPOS_OPORT = ("titulo", "cliente_nome", "cliente_id", "cpf_cnpj", "telefone", "email", "cidade", "origem", "tipo", "empresa",
                "etapa", "valor_estimado", "modulos", "potencia_kwp", "vendedor", "precificacao_id", "motivo_perda", "obs")


SCHEMA_ANEXOS = """
CREATE TABLE IF NOT EXISTS crm_anexos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, oportunidade_id INTEGER NOT NULL, categoria TEXT NOT NULL, nome TEXT NOT NULL,
    arquivo TEXT NOT NULL, tamanho INTEGER, criado_por TEXT, criado_em TEXT);
"""
# colunas novas (7/12/2026): número da OP, desde quando está na etapa; orçamento da precificação ligado à OP
COLUNAS_NOVAS = (("crm_oportunidades", "numero", "TEXT"), ("crm_oportunidades", "etapa_desde", "TEXT"),
                 ("precificacoes", "oportunidade_id", "INTEGER"), ("vendas", "id_projeto", "TEXT"),
                 # 8/12/2026: a tarefa do CRM vai para a agenda do responsável (login), com hora opcional;
                 # agendada = 1 é tarefa (próxima ação), 0 é histórico (conversa que já aconteceu, mudança de etapa)
                 ("crm_atividades", "responsavel_id", "INTEGER"), ("crm_atividades", "hora", "TEXT"),
                 ("crm_atividades", "agendada", "INTEGER"))


def garantir(con) -> None:
    """Chamada no init_db: cria as tabelas do esqueleto. No Financeiro só acrescenta a coluna oportunidade_id em
    precificacoes (vazia nos orçamentos que já existem)."""
    con.executescript(SCHEMA + SCHEMA_ANEXOS)
    for tab, col, tipo in COLUNAS_NOVAS:
        cols = {r[1] for r in con.execute(f"PRAGMA table_info({tab})")}
        if cols and col not in cols:
            con.execute(f"ALTER TABLE {tab} ADD COLUMN {col} {tipo}")
    con.execute("CREATE UNIQUE INDEX IF NOT EXISTS crm_oport_numero ON crm_oportunidades(numero) WHERE numero IS NOT NULL")
    con.execute("UPDATE crm_atividades SET agendada = CASE WHEN feito_em IS NULL THEN 1 ELSE 0 END WHERE agendada IS NULL")
    con.commit()


# ===================================================================== numeração: OP e ID do projeto
# OP 0001-12-26: sequência que zera todo ano + mês e ano em que a oportunidade foi aberta.
# Na venda o ID do projeto segue o padrão do Financeiro, com o mês e o ano da OP:
#   instalação IE 0001-12-26 · manutenção MN 0001-12-26 · preventiva MP 0001-12-26
#   seguro ISS-001-12-2026 · monitoramento IMS-001-12-2026 (formato de hoje, a DRE separa pelo começo ISS/IMS)
# A empresa e o vendedor ficam nos campos próprios do projeto, não mais no ID (IEV, LE, LEV eram o jeito antigo).
# A sequência continua do maior número já usado no ano, olhando também os IDs antigos (LE, IEV, LEV…), para não repetir.
import re as _re

_RE_ID = _re.compile(r"^\s*([A-Za-z]+)[\s-]*(\d+)-(\d{1,2})-(\d{2,4})")
SIGLA = {"instalacao": "IE", "manutencao": "MN", "preventiva": "MP", "seguro": "ISS", "monitoramento": "IMS"}
# onde procurar os números já usados de cada sigla: (tabela, coluna, só os que começam com…)
FONTES_ID = {"IE": (("instalacao", "id_projeto", None),),
             "MN": (("manutencao", "id_projeto", None),),
             "MP": (("preventiva", "id_contrato", None), ("continua", "id_contrato", None)),
             "ISS": (("seguros", "numero", "ISS"),), "IMS": (("seguros", "numero", "IMS"),),
             "OP": (("crm_oportunidades", "numero", None),)}


def _ano2(v) -> str:
    return str(v)[-2:]


def _proximo(con, sigla: str, ano: int) -> int:
    maior = 0
    for tab, col, comeco in FONTES_ID[sigla]:
        for (v,) in con.execute(f"SELECT {col} FROM {tab} WHERE {col} IS NOT NULL"):
            m = _RE_ID.match(str(v))
            if not m or _ano2(m.group(4)) != _ano2(ano):
                continue
            if comeco and m.group(1).upper() != comeco:
                continue
            maior = max(maior, int(m.group(2)))
    return maior + 1


def montar_id(con, sigla: str, data_iso: str) -> str:
    """ID novo da sigla no mês/ano da data (a data em que a OP foi aberta). Chamar com a trava de gravação."""
    d = dt.date.fromisoformat(str(data_iso)[:10])
    n = _proximo(con, sigla, d.year)
    if sigla in ("ISS", "IMS"):
        return f"{sigla}-{n:03d}-{d.month:02d}-{d.year}"
    return f"{sigla} {n:04d}-{d.month:02d}-{_ano2(d.year)}"


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _txt(v, limite=500):
    s = str(v).strip() if v is not None else ""
    return s[:limite] or None


def _int(v):
    try:
        return None if v in (None, "") else int(float(v))
    except (TypeError, ValueError, OverflowError):
        return None


def _num(v):
    return None if v in (None, "") else round(num(v), 2)


def _linha(con, tabela, rid):
    r = con.execute(f"SELECT * FROM {tabela} WHERE id=?", (int(rid),)).fetchone()
    if not r:
        raise LookupError("Registro não encontrado.")
    return dict(r)


# ===================================================================== CRM: oportunidades
def _limpa_oport(d: dict, parcial=False) -> dict:
    out = {}
    for k in CAMPOS_OPORT:
        if k not in d:
            continue
        v = d[k]
        if k in ("valor_estimado", "modulos", "potencia_kwp"):
            out[k] = _num(v)
        elif k in ("cliente_id", "precificacao_id"):
            out[k] = _int(v)
        elif k == "empresa":
            out[k] = norm_empresa(v) if v else None
        elif k == "obs":
            out[k] = _txt(v, 4000)
        else:
            out[k] = _txt(v)
    if "tipo" in out and out["tipo"] not in TIPOS:
        raise ValueError("Tipo de oportunidade inválido.")
    if "etapa" in out:
        out["etapa"] = (out["etapa"] or "").upper()
        if out["etapa"] == "GANHO":
            raise ValueError("A oportunidade só vira GANHO ao registrar a venda.")
        if out["etapa"] not in ETAPAS:
            raise ValueError("Etapa inválida.")
    if not parcial and not out.get("cliente_nome"):
        raise ValueError("Informe o nome do cliente.")
    return out


ETAPAS_COM_PROPOSTA = ("PROPOSTA", "NEGOCIACAO", "GANHO")


def _ajuda_venda(con, rows: list[dict]) -> None:
    """O que ajuda o vendedor em cada OP: próxima ação (a tarefa aberta mais próxima) e se está atrasada, dias parada na
    etapa e o que falta para fechar (conta de energia, simulação de preço, proposta enviada)."""
    hoje = dt.date.today()
    prox = {}
    for r in con.execute("SELECT oportunidade_id, descricao, data FROM crm_atividades WHERE feito_em IS NULL "
                         "ORDER BY CASE WHEN data IS NULL THEN 1 ELSE 0 END, data, id"):
        prox.setdefault(r["oportunidade_id"], (r["descricao"], r["data"]))
    pend = {r["oportunidade_id"]: r["n"] for r in con.execute(
        "SELECT oportunidade_id, COUNT(*) AS n FROM crm_atividades WHERE feito_em IS NULL GROUP BY oportunidade_id")}
    contas = {r[0] for r in con.execute("SELECT DISTINCT oportunidade_id FROM crm_anexos WHERE categoria='conta_energia'")}
    sims = {r[0]: r[1] for r in con.execute(
        "SELECT oportunidade_id, COUNT(*) FROM precificacoes WHERE oportunidade_id IS NOT NULL GROUP BY oportunidade_id")}
    for r in rows:
        r["tarefas_abertas"] = pend.get(r["id"], 0)
        p = prox.get(r["id"])
        r["proxima_acao"], r["proxima_data"] = (p if p else (None, None))
        r["atrasada"] = bool(r["proxima_data"] and r["proxima_data"] < hoje.isoformat())
        desde = (r.get("etapa_desde") or r.get("criado_em") or "")[:10]
        try:
            r["dias_etapa"] = (hoje - dt.date.fromisoformat(desde)).days if desde else None
        except ValueError:
            r["dias_etapa"] = None
        r["simulacoes"] = sims.get(r["id"], 0)
        r["checklist"] = {"conta_energia": r["id"] in contas, "simulacao": r["simulacoes"] > 0,
                          "proposta": r["etapa"] in ETAPAS_COM_PROPOSTA}
        r["coluna"] = r["etapa"]                  # o Kanban genérico agrupa por "coluna"


def _minhas_tarefas_op(con, ids) -> set:
    ids = sorted(ids)
    return {r[0] for r in con.execute(f"SELECT DISTINCT oportunidade_id FROM crm_atividades WHERE responsavel_id IN ({','.join('?' * len(ids))})", ids)}


def _nomes_equipe(con):
    """Nomes (chave sem acento) de quem esta pessoa comanda, ela incluída; None = acesso total (todos)."""
    eq = trilha.equipe()
    if eq is None:
        return None
    ids = sorted(eq)
    nomes = {_chave(r["nome"]) for r in con.execute(f"SELECT nome FROM acesso_usuarios WHERE id IN ({','.join('?' * len(ids))})", ids)}
    nomes.add(_chave(trilha.usuario()["nome"]))
    return nomes


def pode_ver_op(con, o: dict, tarefas: set | None = None, nomes=False) -> bool:
    """8/12/2026: o vendedor vê só as OPs dele (e as que tem tarefa no nome dele); o gestor de área, as da equipe;
    acesso total, todas."""
    nomes = _nomes_equipe(con) if nomes is False else nomes
    if nomes is None:
        return True
    if _chave(o.get("vendedor") or "") in nomes:
        return True
    return int(o["id"]) in (tarefas if tarefas is not None else _minhas_tarefas_op(con, trilha.equipe()))


def checar_op(con, rid) -> dict:
    o = _linha(con, "crm_oportunidades", rid)
    if not pode_ver_op(con, o):
        raise PermissionError("Esta oportunidade é de outro vendedor.")
    return o


def listar_oportunidades(con, q: dict | None = None) -> list[dict]:
    q = q or {}
    sql, args = "SELECT * FROM crm_oportunidades", []
    if q.get("vendedor"):
        sql += " WHERE vendedor=?"
        args.append(str(q["vendedor"]))
    rows = [dict(r) for r in con.execute(sql + " ORDER BY id DESC", args)]
    nomes = _nomes_equipe(con)
    if nomes is not None:
        minhas = _minhas_tarefas_op(con, trilha.equipe())
        rows = [r for r in rows if pode_ver_op(con, r, minhas, nomes)]
    _ajuda_venda(con, rows)
    return rows


def obter_oportunidade(con, rid: int) -> dict:
    r = checar_op(con, rid)
    _ajuda_venda(con, [r])
    return r


GESTAO = ("admin", "master", "financeiro")


def _chave(nome) -> str:
    from .comercial import _chave as ch
    return ch(nome)


def vendedores(con) -> list[str]:
    """Quem pode ser vendedor (8/12/2026): os logins com o CRM liberado, mais administrador e master, e os vendedores da
    lista comercial (RH área Comercial e Parâmetros), para não perder quem ainda não tem login."""
    nomes, vistos = [], set()
    try:
        for r in con.execute("SELECT nome, tipo, abas FROM acesso_usuarios WHERE bloqueado=0 ORDER BY nome COLLATE NOCASE"):
            try:
                abas = json.loads(r["abas"] or "[]")
            except ValueError:
                abas = []
            if r["tipo"] in ("admin", "master") or "crm" in abas:
                nomes.append(r["nome"])
                vistos.add(_chave(r["nome"]))
    except Exception:
        pass
    try:
        from .comercial import lista_vendedores
        for v in lista_vendedores(con):
            if not v.get("desligado") and _chave(v["nome"]) not in vistos:
                nomes.append(v["nome"])
                vistos.add(_chave(v["nome"]))
    except Exception:                                   # cadastro vazio no esqueleto
        pass
    return nomes


def _vendedor(digitado, papel, con=None):
    """Quem vendeu. Admin, master e quem tem Contas a pagar lançam por qualquer vendedor da lista; o vendedor com login
    próprio só lança no nome dele (não dá para pôr a venda, e a comissão, no nome de outro)."""
    if papel not in GESTAO and trilha.gestor() and con is not None and digitado and str(digitado).strip():
        # gestor de área (8/12/2026): lança por alguém da equipe dele
        nome = str(digitado).strip()
        if _chave(nome) not in (_nomes_equipe(con) or set()):
            raise ValueError(f"{nome} não é da sua equipe.")
        lista = {_chave(n): n for n in vendedores(con)}
        return lista.get(_chave(nome), nome)
    if papel in GESTAO:
        nome = (str(digitado).strip() or None) if digitado else trilha.AUTOR.get()
        if nome and con is not None and trilha.usuario() is not None:     # pela tela (login); rotinas internas não
            lista = {_chave(n): n for n in vendedores(con)}
            if lista and _chave(nome) not in lista:
                raise ValueError(f"{nome} não está na lista de vendedores (logins com o CRM e equipe comercial).")
            nome = lista.get(_chave(nome), nome)
        return nome
    return trilha.autor(digitado)


def ve_equipe() -> bool:
    """Vê mais que o próprio: acesso total (todos) ou gestor de área (a equipe). 8/12/2026: substitui a aba avulsa
    "Vendas e ranking de toda a equipe"."""
    return trilha.chefe() or trilha.gestor()


def _pessoa(con, pid):
    r = con.execute("SELECT id, nome FROM acesso_usuarios WHERE id=? AND bloqueado=0", (int(pid),)).fetchone()
    if not r:
        raise ValueError("Responsável não encontrado entre os logins.")
    return r["id"], r["nome"]


def _cliente_da_op(con, o: dict) -> None:
    """Toda OP tem cliente do Cadastro de clientes (fiscal_tomadores). Escolhido na lista: vale o nome do cadastro.
    Cliente novo: entra no cadastro na hora, nem que seja só com o nome (o resto se completa depois)."""
    from .fiscal_regras import so_digitos
    cid = o.get("cliente_id")
    if cid:
        r = con.execute("SELECT id, nome, cpf_cnpj FROM fiscal_tomadores WHERE id=?", (cid,)).fetchone()
        if not r:
            raise ValueError("Cliente não encontrado no cadastro.")
        o["cliente_nome"], o["cpf_cnpj"] = r["nome"], r["cpf_cnpj"] or o.get("cpf_cnpj")
        return
    nome = (o.get("cliente_nome") or "").strip()
    if not nome:
        raise ValueError("Escolha o cliente do cadastro ou cadastre um novo.")
    doc = so_digitos(o.get("cpf_cnpj") or "")
    if doc:
        r = con.execute("SELECT id, nome FROM fiscal_tomadores WHERE cpf_cnpj=?", (doc,)).fetchone()
        if r:
            o["cliente_id"], o["cliente_nome"] = r["id"], r["nome"]
            return
    dados = {k: o[k] for k in ("telefone", "email", "cidade") if o.get(k)}
    o["cliente_id"] = con.execute("INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES (?,?,?,?)",
                                  (nome, doc or None, json.dumps(dados, ensure_ascii=False), _agora())).lastrowid
    trilha.registrar(con, "criar", "fiscal_tomadores", o["cliente_id"], None, {"nome": nome, "origem": "CRM"})


def criar_oportunidade(con, d: dict, papel="admin") -> dict:
    o = _limpa_oport(d)
    o.setdefault("tipo", "instalacao")
    o.setdefault("etapa", "LEAD")
    o["vendedor"] = _vendedor(o.get("vendedor"), papel, con)
    agora = _agora()
    o.update(criado_por=trilha.lancador(), criado_em=agora, atualizado_em=agora, etapa_desde=agora)
    with db.WRITE_LOCK:
        try:
            _cliente_da_op(con, o)
            o["numero"] = montar_id(con, "OP", agora)
            cols = list(o)
            cur = con.execute(f"INSERT INTO crm_oportunidades ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                              [o[c] for c in cols])
            rid = cur.lastrowid
            trilha.registrar(con, "criar", "crm_oportunidades", rid, None, o)
            con.commit()
        except Exception:
            con.rollback()
            raise
    return obter_oportunidade(con, rid)


def alterar_oportunidade(con, rid: int, d: dict, papel="admin") -> dict:
    with db.WRITE_LOCK:
        antes = _linha(con, "crm_oportunidades", rid)
        if antes["etapa"] == "GANHO":
            raise ValueError("Oportunidade ganha não muda mais: a venda já está no Financeiro. Peça a alteração ao financeiro.")
        o = _limpa_oport(d, parcial=True)
        if papel not in GESTAO and not trilha.gestor():
            o.pop("vendedor", None)              # o vendedor não troca o dono da oportunidade
        elif "vendedor" in o:
            o["vendedor"] = _vendedor(o["vendedor"], papel, con)
        if "tipo" in o and o["tipo"] != antes["tipo"] and antes.get("venda_id"):
            raise ValueError("O tipo de negócio não muda depois da venda registrada.")
        if o.get("cliente_id") and o["cliente_id"] != antes.get("cliente_id"):
            _cliente_da_op(con, o)                # trocou o cliente: vem do cadastro
        elif antes.get("cliente_id"):
            for k in ("cliente_id", "cliente_nome", "cpf_cnpj"):
                o.pop(k, None)                    # o nome do cliente é o do cadastro; corrige-se no Cadastro de clientes
        if not o:
            return obter_oportunidade(con, rid)
        if o.get("etapa") == "PERDIDO" and not (o.get("motivo_perda") or antes.get("motivo_perda")):
            raise ValueError("Informe o motivo da perda.")
        o["atualizado_em"] = _agora()
        if o.get("etapa") and o["etapa"] != antes["etapa"]:
            o["etapa_desde"] = o["atualizado_em"]
            _historico(con, rid, "Etapa", f"{NOMES_ETAPA.get(antes['etapa'], antes['etapa'])} → {NOMES_ETAPA.get(o['etapa'], o['etapa'])}"
                       + (f" (motivo: {o.get('motivo_perda') or antes.get('motivo_perda')})" if o["etapa"] == "PERDIDO" else ""))
        if o.get("tipo") and o["tipo"] != antes["tipo"]:
            _historico(con, rid, "Tipo", f"Tipo de negócio: {TIPOS[antes['tipo']]} → {TIPOS[o['tipo']]}")
        con.execute(f"UPDATE crm_oportunidades SET {','.join(c + '=?' for c in o)} WHERE id=?", [*o.values(), int(rid)])
        trilha.registrar(con, "alterar", "crm_oportunidades", rid, antes, _linha(con, "crm_oportunidades", rid))
        con.commit()
    return obter_oportunidade(con, rid)


def excluir_oportunidade(con, rid: int) -> dict:
    with db.WRITE_LOCK:
        antes = _linha(con, "crm_oportunidades", rid)
        if antes["etapa"] == "GANHO" or antes.get("venda_id"):
            raise ValueError("Oportunidade com venda registrada não pode ser excluída.")
        arquivos = [r["arquivo"] for r in con.execute("SELECT arquivo FROM crm_anexos WHERE oportunidade_id=?", (int(rid),))]
        con.execute("DELETE FROM crm_atividades WHERE oportunidade_id=?", (int(rid),))
        con.execute("DELETE FROM crm_anexos WHERE oportunidade_id=?", (int(rid),))
        con.execute("UPDATE precificacoes SET oportunidade_id=NULL WHERE oportunidade_id=?", (int(rid),))   # o orçamento fica
        con.execute("DELETE FROM crm_oportunidades WHERE id=?", (int(rid),))
        trilha.registrar(con, "excluir", "crm_oportunidades", rid, antes, None)
        con.commit()
    for a in arquivos:
        try:
            (_pasta_anexos(rid) / Path(a).name).unlink()
        except OSError:
            pass
    return {"ok": True}


# --------------------------------------------------------------------- anexos (fotos e conta de energia)
# 7/12/2026: primeiro lugar para guardar o material da simulação; ficam em dados/crm/<OP>/ com nome sorteado pelo sistema
CATEGORIAS_ANEXO = {"conta_energia": "Conta de energia", "foto": "Foto do local", "documento": "Documento"}
EXTENSOES = {".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
ASSINATURA = {".pdf": (b"%PDF",), ".jpg": (b"\xff\xd8\xff",), ".jpeg": (b"\xff\xd8\xff",), ".png": (b"\x89PNG",), ".webp": (b"RIFF",)}
LIMITE_ANEXO = 10 * 1024 * 1024


def _pasta_anexos(oport_id) -> Path:
    from . import config
    p = config.db_path().parent / "crm" / str(int(oport_id))
    p.mkdir(parents=True, exist_ok=True)
    return p


def listar_anexos(con, oport_id: int) -> list[dict]:
    out = []
    for r in con.execute("SELECT id, oportunidade_id, categoria, nome, tamanho, criado_por, criado_em FROM crm_anexos "
                         "WHERE oportunidade_id=? ORDER BY id DESC", (int(oport_id),)):
        x = dict(r)
        x["rotulo"] = CATEGORIAS_ANEXO.get(x["categoria"], x["categoria"])
        out.append(x)
    return out


def anexar(con, oport_id: int, d: dict) -> dict:
    _linha(con, "crm_oportunidades", oport_id)
    cat = d.get("categoria")
    if cat not in CATEGORIAS_ANEXO:
        raise ValueError("Escolha o que é o arquivo (conta de energia, foto ou documento).")
    nome = Path(str(d.get("nome") or "")).name[:150]
    ext = Path(nome).suffix.lower()
    if ext not in EXTENSOES:
        raise ValueError("Anexe PDF ou imagem (JPG, PNG, WEBP).")
    try:
        dados = base64.b64decode(str(d.get("base64") or "").split(",")[-1], validate=True)
    except (ValueError, TypeError):
        raise ValueError("Arquivo inválido.")
    if not dados:
        raise ValueError("Arquivo vazio.")
    if len(dados) > LIMITE_ANEXO:
        raise ValueError("Arquivo grande demais (máx. 10 MB).")
    if not dados.startswith(ASSINATURA[ext]):
        raise ValueError("O conteúdo do arquivo não confere com o tipo (" + ext + ").")
    arquivo = f"{secrets.token_hex(8)}{ext}"
    (_pasta_anexos(oport_id) / arquivo).write_bytes(dados)
    with db.WRITE_LOCK:
        aid = con.execute("INSERT INTO crm_anexos (oportunidade_id, categoria, nome, arquivo, tamanho, criado_por, criado_em) "
                          "VALUES (?,?,?,?,?,?,?)", (int(oport_id), cat, nome, arquivo, len(dados), trilha.lancador(), _agora())).lastrowid
        trilha.registrar(con, "anexar", "crm_anexos", aid, None, {"oportunidade_id": int(oport_id), "categoria": cat, "nome": nome})
        con.commit()
    return {"id": aid}


def baixar_anexo(con, aid: int):
    r = _linha(con, "crm_anexos", aid)
    f = _pasta_anexos(r["oportunidade_id"]) / Path(r["arquivo"]).name      # só o nome guardado pelo sistema, nunca caminho
    if not f.is_file():
        raise LookupError("Arquivo não encontrado.")
    return f.read_bytes(), EXTENSOES.get(f.suffix.lower(), "application/octet-stream"), r["nome"]


def excluir_anexo(con, aid: int) -> dict:
    with db.WRITE_LOCK:
        r = _linha(con, "crm_anexos", aid)
        con.execute("DELETE FROM crm_anexos WHERE id=?", (int(aid),))
        trilha.registrar(con, "excluir", "crm_anexos", aid, r, None)
        con.commit()
    try:
        (_pasta_anexos(r["oportunidade_id"]) / Path(r["arquivo"]).name).unlink()
    except OSError:
        pass
    return {"ok": True}


# --------------------------------------------------------------------- simulações de preço da OP
def simulacoes(con, oport_id: int) -> list[dict]:
    return [dict(r) for r in con.execute(
        "SELECT id, cliente, empresa, opcao, preco, margem, status, atualizado_em FROM precificacoes WHERE oportunidade_id=? "
        "ORDER BY id DESC", (int(oport_id),))]


# --------------------------------------------------------------------- atividades (acompanhamento)
def atividades(con, oport_id: int) -> list[dict]:
    return [dict(r) for r in con.execute("SELECT * FROM crm_atividades WHERE oportunidade_id=? ORDER BY COALESCE(data, criado_em) DESC, id DESC",
                                         (int(oport_id),))]


TIPOS_CONVERSA = ("Ligação", "WhatsApp", "E-mail", "Reunião", "Visita", "Nota")


def _historico(con, oport_id, tipo, texto):
    """Registro automático na linha do tempo (mudança de etapa, de tipo). Chamar dentro da trava de gravação."""
    con.execute("INSERT INTO crm_atividades (oportunidade_id, tipo, descricao, data, responsavel, feito_em, agendada, criado_por, criado_em) "
                "VALUES (?,?,?,?,?,?,0,?,?)", (int(oport_id), tipo, texto[:2000], dt.date.today().isoformat(), trilha.lancador(),
                                               _agora(), trilha.lancador(), _agora()))


def _responsavel(con, d, papel):
    """Responsável da tarefa: quem cria; administrador, master e financeiro podem passar para outro login."""
    u = trilha.usuario()
    pid = _int(d.get("responsavel_id"))
    if pid and (papel in GESTAO or u is None):
        return _pessoa(con, pid)
    if pid and trilha.gestor():                 # gestor de área (8/12/2026): passa a tarefa a alguém da equipe
        if not trilha.na_equipe(pid):
            raise ValueError("Esta pessoa não é da sua equipe.")
        return _pessoa(con, pid)
    if u:
        return u["id"], u["nome"]
    return None, trilha.autor(d.get("responsavel"))


def criar_atividade(con, oport_id: int, d: dict, papel="admin") -> dict:
    _linha(con, "crm_oportunidades", oport_id)
    desc = _txt(d.get("descricao"), 2000)
    if not desc:
        raise ValueError("Descreva a atividade.")
    tipo, data = _txt(d.get("tipo")) or "Tarefa", iso(d.get("data"))
    hora = None
    if str(d.get("hora") or "").strip():
        from .agenda import _hora
        hora = _hora(d.get("hora"), "Horário")
    # conversa que já aconteceu (ligação, WhatsApp, visita… com data de hoje ou antes) é histórico: entra como feita.
    # Tarefa, ou qualquer coisa com data futura, é a próxima ação do vendedor e vai para a agenda do responsável
    tarefa = d.get("tarefa") in (True, 1, "1") or tipo == "Tarefa" or bool(data and data > dt.date.today().isoformat())
    if tarefa and not data:
        raise ValueError("Informe a data da próxima ação.")
    rid, rnome = _responsavel(con, d, papel) if tarefa else (None, trilha.autor(d.get("responsavel")))
    if tarefa:
        from .agenda import checar_trava
        checar_trava(con, data, hora)
    with db.WRITE_LOCK:
        cur = con.execute("INSERT INTO crm_atividades (oportunidade_id, tipo, descricao, data, hora, responsavel, responsavel_id, feito_em, agendada, "
                          "criado_por, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                          (int(oport_id), tipo, desc, data, hora, rnome, rid, None if tarefa else _agora(), 1 if tarefa else 0,
                           trilha.lancador(), _agora()))
        con.commit()
    return _linha(con, "crm_atividades", cur.lastrowid)


def concluir_atividade(con, aid: int, d: dict) -> dict:
    """Concluir / reabrir a tarefa; com descricao, data ou hora, remarca (a trava da agenda vale também)."""
    with db.WRITE_LOCK:
        a = _linha(con, "crm_atividades", aid)
        if any(k in d for k in ("descricao", "data", "hora")) and not a["feito_em"]:
            desc = _txt(d.get("descricao"), 2000) if "descricao" in d else a["descricao"]
            data = iso(d.get("data")) if "data" in d else a["data"]
            hora = a["hora"]
            if "hora" in d:
                from .agenda import _hora
                hora = _hora(d["hora"], "Horário") if str(d.get("hora") or "").strip() else None
            if not desc or not data:
                raise ValueError("Informe o que fazer e a data.")
            from .agenda import checar_trava
            checar_trava(con, data, hora)
            con.execute("UPDATE crm_atividades SET descricao=?, data=?, hora=? WHERE id=?", (desc, data, hora, int(aid)))
        else:
            con.execute("UPDATE crm_atividades SET feito_em=? WHERE id=?", (None if d.get("reabrir") else _agora(), int(aid)))
        con.commit()
    return _linha(con, "crm_atividades", aid)


def linha_do_tempo(con, oport_id: int) -> dict:
    """Tudo o que aconteceu na OP, do mais novo para o mais antigo: conversas, tarefas concluídas, mudanças de etapa,
    arquivos, simulações de preço, pedidos ao financeiro e a venda. As tarefas abertas vêm à parte."""
    o = _linha(con, "crm_oportunidades", oport_id)
    ev, abertas = [], []
    for a in con.execute("SELECT * FROM crm_atividades WHERE oportunidade_id=?", (int(oport_id),)):
        a = dict(a)
        if not a["feito_em"]:
            abertas.append(a)
            continue
        quando = a["feito_em"] if a.get("agendada") else (f"{a['data']}T{a['criado_em'][11:19]}" if a.get("data") and a.get("criado_em")
                                                         and a["data"] != a["criado_em"][:10] else a["criado_em"])
        ev.append({"quando": quando, "tipo": a["tipo"] or "Nota", "texto": a["descricao"], "por": a["responsavel"] or a["criado_por"],
                   "grupo": "tarefa" if a.get("agendada") else ("sistema" if a["tipo"] in ("Etapa", "Tipo") else "conversa"),
                   "atividade_id": a["id"]})
    for r in con.execute("SELECT nome, categoria, criado_por, criado_em FROM crm_anexos WHERE oportunidade_id=?", (int(oport_id),)):
        ev.append({"quando": r["criado_em"], "tipo": "Arquivo", "texto": f"{CATEGORIAS_ANEXO.get(r['categoria'], r['categoria'])}: {r['nome']}",
                   "por": r["criado_por"], "grupo": "sistema"})
    for r in con.execute("SELECT id, opcao, preco, status, atualizado_em FROM precificacoes WHERE oportunidade_id=?", (int(oport_id),)):
        ev.append({"quando": r["atualizado_em"], "tipo": "Simulação", "grupo": "sistema", "por": None,
                   "texto": f"Simulação de preço nº {r['id']}" + (f" ({r['opcao']})" if r["opcao"] else "")
                            + (f": R$ {num(r['preco']):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".") if r["preco"] else "")
                            + (f" · {r['status']}" if r["status"] else "")})
    for r in con.execute("SELECT texto, status, criado_por, criado_em, resolvido_por FROM avisos WHERE ref_tipo='crm_oportunidades' AND ref_id=?",
                         (int(oport_id),)):
        ev.append({"quando": r["criado_em"], "tipo": "Pedido ao financeiro", "texto": r["texto"] or "", "por": r["criado_por"], "grupo": "sistema",
                   "situacao": "respondido" if r["status"] == "RESOLVIDO" else "aguardando o financeiro"})
    if o.get("venda_id"):
        v = con.execute("SELECT id, id_projeto, valor, criado_por, criado_em FROM vendas WHERE id=?", (o["venda_id"],)).fetchone()
        if v:
            ev.append({"quando": v["criado_em"], "tipo": "Venda", "grupo": "venda", "por": v["criado_por"],
                       "texto": f"Venda nº {v['id']} registrada: projeto {v['id_projeto'] or ''} no Financeiro"})
    ev.append({"quando": o["criado_em"], "tipo": "Abertura", "texto": f"Oportunidade {o.get('numero') or ''} aberta", "por": o["criado_por"],
               "grupo": "sistema"})
    ev = [e for e in ev if e.get("quando")]
    ev.sort(key=lambda e: e["quando"], reverse=True)
    abertas.sort(key=lambda a: (a["data"] or "9999", a["hora"] or ""))
    return {"eventos": ev, "abertas": abertas}


# --------------------------------------------------------------------- pedido ao financeiro
def pedir_financeiro(con, oport_id: int, d: dict) -> dict:
    o = _linha(con, "crm_oportunidades", oport_id)
    texto = _txt(d.get("texto"), 2000)
    if not texto:
        raise ValueError("Escreva o que precisa do financeiro.")
    return criar_aviso(con, {"titulo": f"Pedido do comercial: {o['cliente_nome']}", "texto": texto, "setor": "FINANCEIRO",
                             "ref_tipo": "crm_oportunidades", "ref_id": o["id"]})


# ===================================================================== VENDA -> Financeiro
def _cliente(con, o: dict, d: dict) -> int | None:
    """Cliente da venda em fiscal_tomadores (o mesmo cadastro das notas e dos projetos): pelo id, pelo CPF/CNPJ ou novo."""
    from .fiscal_regras import so_digitos
    cid = _int(d.get("cliente_id")) or o.get("cliente_id")
    if cid and con.execute("SELECT 1 FROM fiscal_tomadores WHERE id=?", (cid,)).fetchone():
        return cid
    doc = so_digitos(d.get("cpf_cnpj") or o.get("cpf_cnpj"))
    nome = (d.get("cliente_nome") or o["cliente_nome"]).strip()
    if doc:
        r = con.execute("SELECT id FROM fiscal_tomadores WHERE cpf_cnpj=?", (doc,)).fetchone()
        if r:
            return r["id"]
    dados = {k: v for k, v in (("telefone", o.get("telefone")), ("email", o.get("email")), ("cidade", o.get("cidade"))) if v}
    cur = con.execute("INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES (?,?,?,?)",
                      (nome, doc or None, json.dumps(dados, ensure_ascii=False), _agora()))
    return cur.lastrowid


def _parcelas(d: dict, valor: float) -> list[dict]:
    """Entrada e parcelas digitadas na venda. Só vencimento, valor, forma e conta: recebimento (baixa) é do Financeiro."""
    from .contas_base import FORMAS
    lista, total = [], 0.0
    for i, x in enumerate(d.get("parcelas") or [], 1):
        if not isinstance(x, dict):
            raise ValueError("Parcelas inválidas.")
        nome = "Entrada" if x.get("tipo") == "entrada" else f"Parcela {i}"
        v = round(num(x.get("valor")), 2)
        if v <= 0:
            raise ValueError(f"{nome}: informe o valor.")
        venc = iso(x.get("data_prevista"))
        if not venc:
            raise ValueError(f"{nome}: informe o vencimento.")
        forma = _txt(x.get("forma"))
        if forma and forma not in FORMAS:
            raise ValueError(f"{nome}: forma de pagamento inválida.")
        lista.append({"tipo": "entrada" if x.get("tipo") == "entrada" else "parcela", "valor": v, "data_prevista": venc,
                      "forma": forma, "conta_id": _int(x.get("conta_id")), "obs": _txt(x.get("obs"))})
        total += v
    if lista and abs(round(total, 2) - valor) > 0.009:
        fmt = lambda z: f"R$ {z:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
        raise ValueError(f"A entrada e as parcelas somam {fmt(total)}; a venda é de {fmt(valor)}. Os valores precisam fechar.")
    return lista


def _projeto(o: dict, venda: dict, cliente_id, parcelas) -> tuple[str, dict]:
    """Tabela do Financeiro e campos do projeto novo. Só campos de venda: nada de status pago, NF ou custo."""
    tipo, data, codigo = venda["tipo"], venda["data"], venda["id_projeto"]
    base = {"cliente": venda["cliente_nome"], "cliente_id": cliente_id, "empresa": venda["empresa"], "vendedor": venda["vendedor"],
            "mod_pagto": venda["mod_pagto"],
            "observacao": f"Venda nº {venda['id']} registrada no CRM ({o.get('numero') or 'oportunidade ' + str(o['id'])})."}
    if tipo == "instalacao":
        return "instalacao", {**base, "id_projeto": codigo, "inicio": data, "venda_valor": venda["valor"], "modulos": venda["modulos"],
                              "status_projeto": "A INICIAR", "status_nf": "NÃO EMITIDA"}
    if tipo == "manutencao":
        return "manutencao", {**base, "id_projeto": codigo, "data": data, "venda_valor": venda["valor"], "status_fin": "A INICIAR",
                              "status_nf": "NÃO EMITIDA"}
    if tipo == "preventiva":
        n = max(1, len(parcelas)) if parcelas else 12
        primeiro = parcelas[0]["data_prevista"] if parcelas else data
        return "preventiva", {**base, "id_contrato": codigo, "venda_valor": venda["valor"], "parcelas": n, "primeiro_vencimento": primeiro,
                              "vig_inicio": data, "vig_fim": "", "status_fin": "VIGENTE"}
    return "seguros", {**base, "numero": codigo, "data": data, "valor": venda["valor"], "vig_inicio": data,
                       "vig_fim": "", "status_fin": "VIGENTE", "status_nf": "NÃO EMITIDA"}


def registrar_venda(con, oport_id: int, d: dict, papel="admin") -> dict:
    """O vendedor fecha a venda: grava a venda, o projeto no Financeiro, o cliente e as parcelas a receber.
    Tudo sob a trava de gravação; se a programação das parcelas falhar, o projeto criado é desfeito."""
    from .contas_base import FP_ORIGENS
    from .contas_forma_pagamento import salvar_forma_pagamento
    with db.WRITE_LOCK:
        o = _linha(con, "crm_oportunidades", oport_id)
        if o["etapa"] == "GANHO" or con.execute("SELECT 1 FROM vendas WHERE oportunidade_id=?", (int(oport_id),)).fetchone():
            raise ValueError("Esta oportunidade já tem venda registrada.")
        if o["etapa"] == "PERDIDO":
            raise ValueError("Oportunidade perdida: reabra antes de registrar a venda.")
        valor = round(num(d.get("valor")), 2)
        if valor <= 0:
            raise ValueError("Informe o valor da venda.")
        tipo = d.get("tipo") or o["tipo"]
        if tipo not in TIPOS:
            raise ValueError("Tipo de venda inválido.")
        data = iso(d.get("data")) or dt.date.today().isoformat()
        parcelas = _parcelas(d, valor)
        formas = sorted({p["forma"] for p in parcelas if p["forma"]})
        venda = {"oportunidade_id": o["id"], "data": data, "tipo": tipo, "empresa": norm_empresa(d.get("empresa") or o.get("empresa")),
                 "cliente_nome": (_txt(d.get("cliente_nome")) or o["cliente_nome"]), "valor": valor,
                 "vendedor": _vendedor(d.get("vendedor") or o.get("vendedor"), papel, con),
                 "modulos": _num(d.get("modulos")) if d.get("modulos") not in (None, "") else o.get("modulos"),
                 "potencia_kwp": _num(d.get("potencia_kwp")) if d.get("potencia_kwp") not in (None, "") else o.get("potencia_kwp"),
                 "kit": _txt(d.get("kit"), 2000), "forma": json.dumps(parcelas, ensure_ascii=False),
                 "obs": _txt(d.get("obs"), 2000) or (None if parcelas else "Forma de pagamento a combinar com o financeiro."),
                 "criado_por": trilha.lancador(), "criado_em": _agora()}
        if not venda["vendedor"]:
            raise ValueError("Informe o vendedor.")
        try:
            cliente_id = _cliente(con, o, d)
            venda["cliente_id"] = cliente_id
            cols = [c for c in venda]
            cur = con.execute(f"INSERT INTO vendas ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", [venda[c] for c in cols])
            venda["id"] = cur.lastrowid
            con.commit()
        except Exception:
            con.rollback()
            raise
        venda["mod_pagto"] = ", ".join(formas) or None
        # ID do projeto no padrão do Financeiro, com o mês e o ano em que a OP foi aberta (IE 0001-12-26)
        venda["id_projeto"] = montar_id(con, SIGLA[tipo], o.get("criado_em") or data)
        tab, campos = _projeto(o, venda, cliente_id, parcelas)
        ref = None
        try:
            ref = tables.insert(con, tab, campos)
            if parcelas and tab in FP_ORIGENS:
                salvar_forma_pagamento(con, tab, ref, {"parcelas": parcelas})
            con.execute("UPDATE vendas SET destino_tab=?, destino_ref=?, id_projeto=? WHERE id=?", (tab, ref, venda["id_projeto"], venda["id"]))
            if tab == "instalacao":                   # a simulação fechada (ou a última) passa a comparar orçado × real
                sims = [r[0] for r in con.execute("SELECT id FROM precificacoes WHERE oportunidade_id=? AND status='FECHADO'", (o["id"],))]
                if not sims:
                    sims = [r[0] for r in con.execute("SELECT id FROM precificacoes WHERE oportunidade_id=? ORDER BY id DESC LIMIT 1", (o["id"],))]
                for sid in sims:
                    con.execute("UPDATE precificacoes SET projeto_id=? WHERE id=? AND projeto_id IS NULL", (ref, sid))
            con.execute("UPDATE crm_oportunidades SET etapa='GANHO', venda_id=?, cliente_id=?, atualizado_em=? WHERE id=?",
                        (venda["id"], cliente_id, _agora(), o["id"]))
            trilha.registrar(con, "venda", "vendas", venda["id"], None,
                             {k: venda[k] for k in ("oportunidade_id", "id_projeto", "tipo", "empresa", "cliente_nome", "valor", "vendedor")}
                             | {"destino": f"{tab}#{ref}", "parcelas": len(parcelas)})
            con.commit()
        except Exception:
            con.rollback()
            if ref is not None:
                con.execute("DELETE FROM contas_parcelas WHERE origem=? AND ref=?", (tab, str(ref)))
                if tab == "preventiva":
                    con.execute("DELETE FROM continua WHERE contrato_id=?", (ref,))
                con.execute(f"DELETE FROM {tab} WHERE id=?", (ref,))
            con.execute("DELETE FROM vendas WHERE id=?", (venda["id"],))
            con.commit()
            raise
    return obter_venda(con, venda["id"])


def obter_venda(con, vid: int) -> dict:
    v = _linha(con, "vendas", vid)
    nomes = _nomes_equipe(con)
    if nomes is not None and _chave(v.get("vendedor") or "") not in nomes:
        raise PermissionError("Esta venda é de outro vendedor.")
    v["parcelas"] = json.loads(v.get("forma") or "[]")
    return v


def _meu_nome():
    u = trilha.usuario()
    return _chave(u["nome"]) if u else None


def listar_vendas(con, q: dict | None = None) -> list[dict]:
    """Vendas do ano do jeito do Relatório comercial (8/12/2026): todos os projetos do Financeiro pela data de início,
    com a comissão pela regra do vendedor; as que vieram do CRM trazem a OP de origem. O vendedor vê só as dele."""
    from . import comercial
    q = q or {}
    ano = int(q.get("ano") or dt.date.today().year)
    origem = {}
    for r in con.execute("SELECT v.id, v.destino_tab, v.destino_ref, v.oportunidade_id, v.forma, o.numero FROM vendas v "
                         "LEFT JOIN crm_oportunidades o ON o.id=v.oportunidade_id WHERE v.destino_ref IS NOT NULL"):
        tab = "continua" if r["destino_tab"] == "preventiva" else r["destino_tab"]
        origem[(tab, r["destino_ref"])] = {"venda_id": r["id"], "oportunidade_id": r["oportunidade_id"], "op_numero": r["numero"],
                                           "parcelas": len(json.loads(r["forma"] or "[]"))}
    nomes = _nomes_equipe(con)
    out = []
    for v in comercial.vendas(con, ano):
        if nomes is not None and _chave(v["vendedor"]) not in nomes:
            continue
        if q.get("vendedor") and _chave(v["vendedor"]) != _chave(q["vendedor"]):
            continue
        out.append({**v, **origem.get((v["tab"], v["id"]), {"venda_id": None, "oportunidade_id": None, "op_numero": None, "parcelas": None})})
    out.sort(key=lambda x: (x["data"], x["codigo"]), reverse=True)
    return out


def ranking(con, ano: int, mes: int = 0) -> list[dict]:
    """Ranking pelo mesmo número do Relatório comercial (projetos do Financeiro pela data de início), com o funil do CRM
    de cada vendedor (OPs abertas no período: em andamento, ganhas, perdidas e a conversão). Quem não vê a equipe
    recebe só a própria linha, com a posição."""
    from . import comercial
    vs = [v for v in comercial.vendas(con, ano) if not mes or v["mes"] == int(mes)]
    por = {}
    for v in vs:
        x = por.setdefault(_chave(v["vendedor"]), {"vendedor": v["vendedor"], "vendas": 0, "valor": 0.0, "modulos": 0.0, "comissao": 0.0,
                                                    "abertas": 0, "ganhas": 0, "perdidas": 0})
        x["vendas"] += 1
        x["valor"] += v["valor"]
        x["modulos"] += v["modulos"] or 0
        x["comissao"] += v["comissao"]
    pref = f"{int(ano):04d}" + (f"-{int(mes):02d}" if mes else "")
    for r in con.execute("SELECT vendedor, etapa FROM crm_oportunidades WHERE substr(criado_em,1,?)=?", (len(pref), pref)):
        if not r["vendedor"]:
            continue
        x = por.setdefault(_chave(r["vendedor"]), {"vendedor": r["vendedor"], "vendas": 0, "valor": 0.0, "modulos": 0.0, "comissao": 0.0,
                                                    "abertas": 0, "ganhas": 0, "perdidas": 0})
        x["ganhas" if r["etapa"] == "GANHO" else "perdidas" if r["etapa"] == "PERDIDO" else "abertas"] += 1
    rows = sorted(por.values(), key=lambda x: (-x["valor"], x["vendedor"]))
    for i, r in enumerate(rows, 1):
        r["posicao"] = i
        r["valor"], r["comissao"], r["modulos"] = round(r["valor"], 2), round(r["comissao"], 2), round(r["modulos"], 2)
        fech = r["ganhas"] + r["perdidas"]
        r["conversao"] = round(r["ganhas"] / fech, 4) if fech else None
        r["ticket"] = round(r["valor"] / r["vendas"], 2) if r["vendas"] else None
        r["de"] = len(rows)
    nomes = _nomes_equipe(con)              # posição e "de N" continuam sendo na empresa inteira
    if nomes is not None:
        rows = [r for r in rows if _chave(r["vendedor"]) in nomes]
    return rows


# ===================================================================== OBRAS: status por setor
def painel_obras(con, setor: str) -> list[dict]:
    if setor not in SETORES:
        raise ValueError("Setor inválido.")
    st = {(r["vinc_tab"], r["vinc_ref"]): dict(r) for r in con.execute("SELECT * FROM obra_status WHERE setor=?", (setor,))}
    out = []
    for tab, campo_data in (("instalacao", "inicio"), ("manutencao", "data")):
        if setor == "kit" and tab != "instalacao":
            continue
        for r in con.execute(f"SELECT id, id_projeto, cliente, empresa, vendedor, {campo_data} AS data FROM {tab} ORDER BY id DESC"):
            s = st.get((tab, r["id"]))
            out.append({"vinc_tab": tab, "vinc_ref": r["id"], "id_projeto": r["id_projeto"], "cliente": r["cliente"],
                        "empresa": r["empresa"], "vendedor": r["vendedor"], "data": r["data"],
                        "coluna": s["etapa"] if s else SETORES[setor][0], "obs": s["obs"] if s else None,
                        "por": s["por"] if s else None, "atualizado_em": s["atualizado_em"] if s else None})
    return out


def mudar_status(con, d: dict) -> dict:
    tab, ref, setor = d.get("vinc_tab"), _int(d.get("vinc_ref")), d.get("setor")
    if tab not in ("instalacao", "manutencao") or not ref or setor not in SETORES:
        raise ValueError("Projeto ou setor inválido.")
    etapa = str(d.get("etapa") or "").upper()
    if etapa not in SETORES[setor]:
        raise ValueError("Etapa inválida para este setor.")
    if not con.execute(f"SELECT 1 FROM {tab} WHERE id=?", (ref,)).fetchone():
        raise LookupError("Projeto não encontrado.")
    with db.WRITE_LOCK:
        antes = con.execute("SELECT etapa FROM obra_status WHERE vinc_tab=? AND vinc_ref=? AND setor=?", (tab, ref, setor)).fetchone()
        con.execute("INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, obs, por, atualizado_em) VALUES (?,?,?,?,?,?,?) "
                    "ON CONFLICT (vinc_tab, vinc_ref, setor) DO UPDATE SET etapa=excluded.etapa, obs=excluded.obs, "
                    "por=excluded.por, atualizado_em=excluded.atualizado_em",
                    (tab, ref, setor, etapa, _txt(d.get("obs")), trilha.lancador(), _agora()))
        trilha.registrar(con, "status", "obra_status", f"{tab}#{ref}#{setor}", {"etapa": antes["etapa"] if antes else None},
                         {"etapa": etapa})
        con.commit()
    return {"ok": True}


# ===================================================================== PROTOCOLOS
CAMPOS_PROT = ("vinc_tab", "vinc_ref", "tipo", "numero", "orgao", "status", "abertura", "prazo", "conclusao", "obs")


def _limpa_prot(d: dict, parcial=False) -> dict:
    out = {}
    for k in CAMPOS_PROT:
        if k not in d:
            continue
        v = d[k]
        if k == "vinc_ref":
            out[k] = _int(v)
        elif k in ("abertura", "prazo", "conclusao"):
            out[k] = iso(v)
        else:
            out[k] = _txt(v, 2000 if k == "obs" else 200)
    if "vinc_tab" in out and out["vinc_tab"] not in (None, "instalacao", "manutencao", "preventiva", "seguros"):
        raise ValueError("Projeto inválido.")
    if "status" in out:
        out["status"] = (out["status"] or "ABERTO").upper()
        if out["status"] not in STATUS_PROTOCOLO:
            raise ValueError("Situação inválida.")
    if not parcial and not out.get("tipo"):
        raise ValueError("Informe o tipo do protocolo.")
    return out


def listar_protocolos(con) -> list[dict]:
    rows = [dict(r) for r in con.execute("SELECT * FROM protocolos ORDER BY COALESCE(prazo, abertura) , id DESC")]
    hoje = dt.date.today().isoformat()
    for r in rows:
        r["coluna"] = r["status"]
        r["atrasado"] = bool(r.get("prazo") and r["prazo"] < hoje and r["status"] not in ("APROVADO", "REPROVADO", "CANCELADO"))
        if r.get("vinc_tab") in ("instalacao", "manutencao", "preventiva", "seguros") and r.get("vinc_ref"):
            c = con.execute(f"SELECT cliente FROM {r['vinc_tab']} WHERE id=?", (r["vinc_ref"],)).fetchone()
            r["cliente"] = c["cliente"] if c else None
    return rows


def salvar_protocolo(con, d: dict, pid: int | None = None) -> dict:
    p = _limpa_prot(d, parcial=pid is not None)
    with db.WRITE_LOCK:
        if pid is None:
            p.setdefault("status", "ABERTO")
            p.update(criado_por=trilha.lancador(), criado_em=_agora(), atualizado_em=_agora())
            cols = list(p)
            pid = con.execute(f"INSERT INTO protocolos ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                              [p[c] for c in cols]).lastrowid
            trilha.registrar(con, "criar", "protocolos", pid, None, p)
        else:
            antes = _linha(con, "protocolos", pid)
            if p:
                p["atualizado_em"] = _agora()
                con.execute(f"UPDATE protocolos SET {','.join(c + '=?' for c in p)} WHERE id=?", [*p.values(), int(pid)])
                trilha.registrar(con, "alterar", "protocolos", pid, antes, _linha(con, "protocolos", pid))
        con.commit()
    return _linha(con, "protocolos", pid)


def excluir_protocolo(con, pid: int) -> dict:
    with db.WRITE_LOCK:
        antes = _linha(con, "protocolos", pid)
        con.execute("DELETE FROM protocolos WHERE id=?", (int(pid),))
        trilha.registrar(con, "excluir", "protocolos", pid, antes, None)
        con.commit()
    return {"ok": True}


# ===================================================================== COMUNICAÇÃO
def listar_avisos(con, q: dict | None = None) -> list[dict]:
    q = q or {}
    sql, args = "SELECT * FROM avisos", []
    if q.get("status"):
        sql += " WHERE status=?"
        args.append(str(q["status"]).upper())
    return [dict(r) for r in con.execute(sql + " ORDER BY id DESC LIMIT 300", args)]


def criar_aviso(con, d: dict) -> dict:
    titulo = _txt(d.get("titulo"), 200)
    if not titulo:
        raise ValueError("Informe o título do aviso.")
    setor = (_txt(d.get("setor")) or "GERAL").upper()
    if setor not in SETORES_AVISO:
        raise ValueError("Setor inválido.")
    with db.WRITE_LOCK:
        cur = con.execute("INSERT INTO avisos (titulo, texto, setor, ref_tipo, ref_id, criado_por, criado_em) VALUES (?,?,?,?,?,?,?)",
                          (titulo, _txt(d.get("texto"), 4000), setor, _txt(d.get("ref_tipo")), _int(d.get("ref_id")),
                           trilha.lancador(), _agora()))
        con.commit()
    return _linha(con, "avisos", cur.lastrowid)


def resolver_aviso(con, aid: int, d: dict) -> dict:
    with db.WRITE_LOCK:
        _linha(con, "avisos", aid)
        if d.get("reabrir"):
            con.execute("UPDATE avisos SET status='ABERTO', resolvido_por=NULL, resolvido_em=NULL WHERE id=?", (int(aid),))
        else:
            con.execute("UPDATE avisos SET status='RESOLVIDO', resolvido_por=?, resolvido_em=? WHERE id=?",
                        (trilha.lancador(), _agora(), int(aid)))
        con.commit()
    return _linha(con, "avisos", aid)


# ===================================================================== opções da tela
def opcoes(con) -> dict:
    from .contas_base import FORMAS
    from .agenda import pessoas
    contas = [{"id": r["id"], "nome": r["nome"]} for r in con.execute(
        "SELECT id, nome FROM contas_fin WHERE ativa=1 AND tipo='Conta corrente' ORDER BY ordem, id")]
    u = trilha.usuario()
    todos = u is None or u["tipo"] in ("admin", "master") or ("pagar" in (u.get("abas") or []) and "pagar" not in (u.get("abas_ver") or []))
    gestao = todos or trilha.gestor()          # 8/12/2026: o gestor de área escolhe entre a equipe dele
    vend = vendedores(con)
    if not todos and gestao:
        nomes = _nomes_equipe(con) or set()
        vend = [n for n in vend if _chave(n) in nomes]
    return {"etapas": list(ETAPAS), "nomes_etapa": NOMES_ETAPA, "tipos": TIPOS, "setores": {k: list(v) for k, v in SETORES.items()},
            "status_protocolo": list(STATUS_PROTOCOLO), "tipos_protocolo": list(TIPOS_PROTOCOLO),
            "setores_aviso": list(SETORES_AVISO), "formas": FORMAS, "contas": contas, "vendedores": vend,
            "empresas": ["ILUMINAR", "LUMERIS"], "conversas": list(TIPOS_CONVERSA),
            # 8/12/2026: quem está conectado; gestão escolhe o vendedor e o responsável da tarefa, os demais ficam no próprio nome
            "eu": {"id": u["id"], "nome": u["nome"]} if u else None, "gestao": gestao, "equipe": ve_equipe(),
            "pessoas": pessoas(con) if todos else pessoas(con, so_equipe=True) if gestao else []}


# ===================================================================== rotas (/api/crm, /api/obras, /api/avisos)
def rota(method, parts, q, body, con, papel="admin"):
    head = parts[0]
    body = body if isinstance(body, dict) else {}
    sub = parts[1] if len(parts) > 1 else ""
    rid = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    try:
        if head == "crm":
            if sub == "opcoes" and method == "GET":
                return opcoes(con)
            if sub == "oportunidades":
                if len(parts) == 2:
                    if method == "GET":
                        return listar_oportunidades(con, q)
                    if method == "POST":
                        return criar_oportunidade(con, body, papel)
                elif rid is not None and len(parts) == 3:
                    checar_op(con, rid)                  # 8/12/2026: OP de outro vendedor não abre nem por link
                    if method == "PUT":
                        return alterar_oportunidade(con, rid, body, papel)
                    if method == "DELETE":
                        return excluir_oportunidade(con, rid)
                    if method == "GET":
                        return obter_oportunidade(con, rid)
                elif rid is not None and len(parts) == 4:
                    checar_op(con, rid)
                    acao = parts[3]
                    if acao == "anexos" and method == "GET":
                        return listar_anexos(con, rid)
                    if acao == "anexos" and method == "POST":
                        return anexar(con, rid, body)
                    if acao == "simulacoes" and method == "GET":
                        return simulacoes(con, rid)
                    if acao == "atividades" and method == "GET":
                        return atividades(con, rid)
                    if acao == "atividades" and method == "POST":
                        return criar_atividade(con, rid, body, papel)
                    if acao == "linha" and method == "GET":
                        return linha_do_tempo(con, rid)
                    if acao == "vender" and method == "POST":
                        return registrar_venda(con, rid, body, papel)
                    if acao == "pedir-financeiro" and method == "POST":
                        return pedir_financeiro(con, rid, body)
            if sub == "atividades" and rid is not None and method == "PUT":
                a = _linha(con, "crm_atividades", rid)
                if not (a.get("responsavel_id") and trilha.na_equipe(a["responsavel_id"])):   # o responsável (ou o gestor dele) conclui mesmo sem ver a OP
                    checar_op(con, a["oportunidade_id"])
                return concluir_atividade(con, rid, body)
            if sub == "anexos" and rid is not None and len(parts) == 3:
                checar_op(con, _linha(con, "crm_anexos", rid)["oportunidade_id"])
                if method == "GET":
                    return baixar_anexo(con, rid)
                if method == "DELETE":
                    return excluir_anexo(con, rid)
            if sub == "vendas" and method == "GET":
                return obter_venda(con, rid) if rid is not None else listar_vendas(con, q)
            if sub == "ranking" and method == "GET":
                return ranking(con, int(q.get("ano") or dt.date.today().year), int(q.get("mes") or 0))
        if head == "obras":
            if sub == "painel" and method == "GET":
                return painel_obras(con, q.get("setor") or "instalacao")
            if sub == "status" and method == "PUT":
                return mudar_status(con, body)
            if sub == "protocolos":
                if method == "GET" and rid is None:
                    return listar_protocolos(con)
                if method == "POST" and rid is None:
                    return salvar_protocolo(con, body)
                if method == "PUT" and rid is not None:
                    return salvar_protocolo(con, body, rid)
                if method == "DELETE" and rid is not None:
                    return excluir_protocolo(con, rid)
        if head == "avisos":
            aid = int(sub) if sub.isdigit() else None
            if method == "GET" and aid is None:
                return listar_avisos(con, q)
            if method == "POST" and aid is None:
                return criar_aviso(con, body)
            if method == "PUT" and aid is not None:
                return resolver_aviso(con, aid, body)
    except LookupError as e:
        raise ValueError(str(e))
    raise LookupError("Rota não encontrada.")
