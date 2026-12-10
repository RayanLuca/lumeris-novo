"""Status dos projetos (8/12/2026): um quadro só no lugar de Status Entrega do Kit, Status Instalação e Status Homologação.

Cada projeto de INSTALAÇÃO do Financeiro passa por uma esteira:
    AGUARDANDO COMPRA DO KIT -> KIT COMPRADO -> KIT ENTREGUE -> INSTALAÇÃO AGENDADA -> EM INSTALAÇÃO
    -> INSTALAÇÃO CONCLUÍDA -> EM HOMOLOGAÇÃO -> HOMOLOGADO
O cartão abre a ficha do projeto, onde o responsável registra o kit (fornecedor, valor, NF, datas), a instalação
(agenda, equipe) e a homologação (protocolo, data).

Ligações com o Financeiro (o servidor faz; a tela não escolhe):
- Valor do kit -> campo "Compra kit" do projeto (custo do projeto / DRE).
- HOMOLOGADO -> "Homologado = Sim" + "Data da homologação" no projeto: é o que a Bonificação operacional usa (valor por
  obra homologada no mês). Sair de HOMOLOGADO volta "Homologado = Não".
- EM INSTALAÇÃO -> "Status projeto" EM ANDAMENTO; INSTALAÇÃO CONCLUÍDA em diante -> EXECUTADO. Só avança: projeto
  FINALIZADO (ou mais à frente) não volta.
- Protocolo de homologação ligado ao projeto que chega a Concluído / Medidor substituído / Ligação concluída marca o
  projeto como HOMOLOGADO; serviço "Instalação de projeto" (tela Instalações) programado / em andamento / concluído
  avança a etapa da instalação.
"""
from __future__ import annotations

import datetime as dt

from . import db, trilha
from .util import iso, num

ETAPAS = ("AGUARDANDO COMPRA DO KIT", "KIT COMPRADO", "KIT ENTREGUE", "INSTALAÇÃO AGENDADA", "EM INSTALAÇÃO",
          "INSTALAÇÃO CONCLUÍDA", "EM HOMOLOGAÇÃO", "HOMOLOGADO")
GRUPO = {e: ("kit" if i < 3 else "instalacao" if i < 6 else "homologacao") for i, e in enumerate(ETAPAS)}
SETOR = "projeto"
STATUS_FIN = ("A INICIAR", "EM ANDAMENTO", "EXECUTADO", "FINALIZADO")
FIM_PROTOCOLO = {"Concluído", "Medidor substituído", "Ligação concluída"}

SCHEMA = """CREATE TABLE IF NOT EXISTS projeto_detalhes (
    vinc_ref INTEGER PRIMARY KEY, kit_fornecedor TEXT, kit_fornecedor_id INTEGER, kit_nf TEXT, kit_data_compra TEXT,
    kit_previsao TEXT, kit_entrega TEXT, inst_agendada TEXT, inst_equipe TEXT, inst_inicio TEXT, inst_fim TEXT,
    homol_protocolo TEXT, homol_pedido TEXT, obs TEXT, atualizado_por TEXT, atualizado_em TEXT);"""
CAMPOS = ("kit_fornecedor", "kit_fornecedor_id", "kit_nf", "kit_data_compra", "kit_previsao", "kit_entrega", "inst_agendada",
          "inst_equipe", "inst_inicio", "inst_fim", "homol_protocolo", "homol_pedido", "obs")
DATAS = {"kit_data_compra", "kit_previsao", "kit_entrega", "inst_agendada", "inst_inicio", "inst_fim", "homol_pedido"}


def garantir(con) -> None:
    """Tabela da ficha e, uma vez só, a etapa única a partir dos três quadros antigos (kit, instalação, homologação)."""
    con.executescript(SCHEMA)
    if con.execute("SELECT 1 FROM obra_status WHERE setor=? LIMIT 1", (SETOR,)).fetchone():
        return
    ant = {}
    for r in con.execute("SELECT vinc_ref, setor, etapa FROM obra_status WHERE vinc_tab='instalacao'"):
        ant.setdefault(r["vinc_ref"], {})[r["setor"]] = r["etapa"]
    cols = {r[1] for r in con.execute("PRAGMA table_info(instalacao)")}
    homol = {r["id"] for r in con.execute("SELECT id FROM instalacao WHERE homologado='Sim'")} if "homologado" in cols else set()
    agora = _agora()
    for ref in set(ant) | homol:
        s = ant.get(ref, {})
        k, i, h = s.get("kit"), s.get("instalacao"), s.get("homologacao")
        if ref in homol or h == "APROVADA":
            e = "HOMOLOGADO"
        elif i == "CONCLUÍDA":
            e = "EM HOMOLOGAÇÃO" if h in ("PROTOCOLADA", "EM ANÁLISE") else "INSTALAÇÃO CONCLUÍDA"
        elif i == "EM EXECUÇÃO":
            e = "EM INSTALAÇÃO"
        elif i == "AGENDADA":
            e = "INSTALAÇÃO AGENDADA"
        elif k == "ENTREGUE":
            e = "KIT ENTREGUE"
        elif k in ("COMPRADO", "EM TRÂNSITO"):
            e = "KIT COMPRADO"
        else:
            continue
        con.execute("INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, por, atualizado_em) VALUES ('instalacao',?,?,?,?,?) "
                    "ON CONFLICT DO NOTHING", (ref, SETOR, e, "migração", agora))


def _agora():
    return dt.datetime.now().isoformat(timespec="seconds")


def _etapa(con, ref) -> str:
    r = con.execute("SELECT etapa FROM obra_status WHERE vinc_tab='instalacao' AND vinc_ref=? AND setor=?", (ref, SETOR)).fetchone()
    return r["etapa"] if r else ETAPAS[0]


def _projeto(con, ref) -> dict:
    r = con.execute("SELECT * FROM instalacao WHERE id=?", (int(ref),)).fetchone()
    if not r:
        raise LookupError("Projeto não encontrado.")
    return dict(r)


def _detalhes(con, ref) -> dict:
    r = con.execute("SELECT * FROM projeto_detalhes WHERE vinc_ref=?", (ref,)).fetchone()
    return dict(r) if r else {}


# ===================================================================== efeitos no Financeiro
def _sincronizar_fin(con, ref, etapa, data_homol=None) -> None:
    """Leva a etapa para o projeto do Financeiro (homologado, data e status do projeto). Só grava o que muda."""
    from . import tables
    p = _projeto(con, ref)
    pay = {}
    n = ETAPAS.index(etapa)
    if etapa == "HOMOLOGADO":
        if p.get("homologado") != "Sim" or (data_homol and p.get("data_homologacao") != data_homol):
            pay.update(homologado="Sim", data_homologacao=data_homol or p.get("data_homologacao") or dt.date.today().isoformat())
    elif p.get("homologado") == "Sim":
        pay.update(homologado="Não", data_homologacao=None)
    atual = str(p.get("status_projeto") or "").strip().upper()
    pos = STATUS_FIN.index(atual) if atual in STATUS_FIN else 0
    alvo = 2 if n >= ETAPAS.index("INSTALAÇÃO CONCLUÍDA") else 1 if n >= ETAPAS.index("EM INSTALAÇÃO") else None
    if alvo is not None and pos < alvo:
        pay["status_projeto"] = STATUS_FIN[alvo]
    if pay:
        tables.update(con, "instalacao", ref, pay)


def mudar_etapa(con, ref, etapa, data_homol=None, so_avancar=False, origem=None) -> str:
    etapa = str(etapa or "").upper()
    if etapa not in ETAPAS:
        raise ValueError("Etapa inválida.")
    _projeto(con, ref)
    antes = _etapa(con, ref)
    if so_avancar and ETAPAS.index(etapa) <= ETAPAS.index(antes):
        return antes
    with db.WRITE_LOCK:
        if etapa != antes:
            con.execute("INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, por, atualizado_em) VALUES ('instalacao',?,?,?,?,?) "
                        "ON CONFLICT (vinc_tab, vinc_ref, setor) DO UPDATE SET etapa=excluded.etapa, por=excluded.por, "
                        "atualizado_em=excluded.atualizado_em", (ref, SETOR, etapa, trilha.lancador(), _agora()))
            trilha.registrar(con, "status", "obra_status", f"instalacao#{ref}#{SETOR}", {"etapa": antes},
                             {"etapa": etapa, **({"origem": origem} if origem else {})})
            con.commit()
        _sincronizar_fin(con, ref, etapa, data_homol)
    return etapa


def homologado_pelo_protocolo(con, prot: dict) -> None:
    """Chamado ao salvar um protocolo: de homologação, ligado a projeto de instalação e encerrado com sucesso."""
    if prot.get("vinc_tab") != "instalacao" or not prot.get("vinc_ref"):
        return
    if "homolog" not in str(prot.get("tipo") or "").lower() or prot.get("status") not in FIM_PROTOCOLO:
        return
    data = prot.get("conclusao") or dt.date.today().isoformat()
    mudar_etapa(con, prot["vinc_ref"], "HOMOLOGADO", data, so_avancar=True, origem=f"protocolo {prot.get('numero_interno')}")


def pelo_servico(con, ref, status) -> None:
    """Chamado pela tela Instalações (serviço "Instalação de projeto")."""
    alvo = {"programada": "INSTALAÇÃO AGENDADA", "em_andamento": "EM INSTALAÇÃO", "concluida": "INSTALAÇÃO CONCLUÍDA"}.get(status)
    if alvo and ref:
        mudar_etapa(con, ref, alvo, so_avancar=True, origem="Instalações")


# ===================================================================== leitura
def listar(con, q: dict | None = None) -> list[dict]:
    q = q or {}
    st = {r["vinc_ref"]: dict(r) for r in con.execute("SELECT * FROM obra_status WHERE vinc_tab='instalacao' AND setor=?", (SETOR,))}
    det = {r["vinc_ref"]: dict(r) for r in con.execute("SELECT * FROM projeto_detalhes")}
    prots = {}
    for r in con.execute("SELECT vinc_ref, numero_interno, status FROM protocolos WHERE vinc_tab='instalacao' AND vinc_ref IS NOT NULL ORDER BY id"):
        prots.setdefault(r["vinc_ref"], []).append(f"{r['numero_interno']} · {r['status']}")
    hoje = dt.date.today()
    out = []
    for r in con.execute("SELECT id, id_projeto, cliente, empresa, vendedor, inicio, modulos, compra_kit, status_projeto, homologado, "
                         "data_homologacao, data_conclusao, equipe FROM instalacao ORDER BY id DESC"):
        s, d = st.get(r["id"]), det.get(r["id"], {})
        etapa = s["etapa"] if s else ETAPAS[0]
        if q.get("ocultar_finalizados") and etapa == "HOMOLOGADO" and str(r["status_projeto"] or "").upper() == "FINALIZADO":
            continue
        desde = (s or {}).get("atualizado_em") or r["inicio"]
        try:
            dias = (hoje - dt.date.fromisoformat(str(desde)[:10])).days if desde else None
        except ValueError:
            dias = None
        out.append({"vinc_tab": "instalacao", "vinc_ref": r["id"], "id_projeto": r["id_projeto"], "cliente": r["cliente"],
                    "empresa": r["empresa"], "vendedor": r["vendedor"], "data": r["inicio"], "modulos": r["modulos"],
                    "compra_kit": r["compra_kit"], "status_projeto": r["status_projeto"], "homologado": r["homologado"],
                    "data_homologacao": r["data_homologacao"], "entrega_tecnica": r["data_conclusao"], "equipe": r["equipe"],
                    "coluna": etapa, "grupo": GRUPO[etapa], "dias_etapa": dias, "por": (s or {}).get("por"),
                    "kit_fornecedor": d.get("kit_fornecedor"), "kit_previsao": d.get("kit_previsao"),
                    "inst_agendada": d.get("inst_agendada"), "protocolos": prots.get(r["id"], [])})
    return out


def ficha(con, ref) -> dict:
    p = _projeto(con, ref)
    prots = [dict(r) for r in con.execute("SELECT id, numero_interno, numero, tipo, concessionaria, status, prazo FROM protocolos "
                                          "WHERE vinc_tab='instalacao' AND vinc_ref=? ORDER BY id DESC", (ref,))]
    try:
        servs = [dict(r) for r in con.execute("SELECT id, tipo, status, data_prevista, data_conclusao, responsavel FROM servicos "
                                              "WHERE vinc_tab='instalacao' AND vinc_ref=? ORDER BY id DESC", (ref,))]
    except Exception:
        servs = []
    hist = [dict(r) for r in con.execute("SELECT quando, papel, antes, depois FROM trilha WHERE tabela='obra_status' AND ref=? "
                                         "ORDER BY id DESC LIMIT 30", (f"instalacao#{ref}#{SETOR}",))]
    forn = [{"id": r["id"], "nome": r["fantasia"] or r["nome"]} for r in con.execute(
        "SELECT id, nome, fantasia FROM estoque_fornecedores WHERE COALESCE(ativo,1)=1 ORDER BY COALESCE(fantasia, nome) COLLATE NOCASE")]
    return {"projeto": {k: p.get(k) for k in ("id", "id_projeto", "cliente", "empresa", "vendedor", "inicio", "modulos", "compra_kit",
                                               "status_projeto", "homologado", "data_homologacao", "data_conclusao", "equipe")},
            "etapa": _etapa(con, ref), "detalhes": _detalhes(con, ref), "protocolos": prots, "servicos": servs,
            "historico": hist, "fornecedores": forn, "etapas": list(ETAPAS)}


# ===================================================================== gravação da ficha
def salvar(con, ref, d: dict) -> dict:
    ref = int(ref)
    p = _projeto(con, ref)
    det = {}
    for k in CAMPOS:
        if k in d:
            v = d[k]
            if k in DATAS:
                det[k] = iso(v)
            elif k == "kit_fornecedor_id":
                det[k] = int(v) if str(v or "").isdigit() else None
            else:
                det[k] = (" ".join(str(v).split())[:500] or None) if v is not None else None
    if det.get("kit_fornecedor_id"):
        f = con.execute("SELECT nome, fantasia FROM estoque_fornecedores WHERE id=?", (det["kit_fornecedor_id"],)).fetchone()
        if not f:
            raise ValueError("Fornecedor não encontrado.")
        det["kit_fornecedor"] = f["fantasia"] or f["nome"]
    with db.WRITE_LOCK:
        if det:
            antes = _detalhes(con, ref)
            det.update(atualizado_por=trilha.lancador(), atualizado_em=_agora())
            cols = list(det)
            con.execute(f"INSERT INTO projeto_detalhes (vinc_ref, {','.join(cols)}) VALUES (?, {','.join('?' * len(cols))}) "
                        f"ON CONFLICT (vinc_ref) DO UPDATE SET {','.join(c + '=excluded.' + c for c in cols)}",
                        [ref, *det.values()])
            trilha.registrar(con, "alterar", "projeto_detalhes", ref, antes or None, det)
            con.commit()
        if "compra_kit" in d:              # valor do kit = custo "Compra kit" do projeto no Financeiro
            from . import tables
            v = round(num(d.get("compra_kit")), 2) if str(d.get("compra_kit") or "").strip() != "" else None
            if v is not None and v < 0:
                raise ValueError("O valor do kit não pode ser negativo.")
            if v != p.get("compra_kit"):
                tables.update(con, "instalacao", ref, {"compra_kit": v})
        if d.get("etapa"):
            mudar_etapa(con, ref, d["etapa"], iso(d.get("data_homologacao")))
        elif "data_homologacao" in d and _etapa(con, ref) == "HOMOLOGADO" and iso(d["data_homologacao"]):
            _sincronizar_fin(con, ref, "HOMOLOGADO", iso(d["data_homologacao"]))
    return ficha(con, ref)


def rota(method, parts, q, body, con):
    """/api/obras/projetos[/id]"""
    rid = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    if rid is None and method == "GET":
        return {"etapas": list(ETAPAS), "grupos": GRUPO, "projetos": listar(con, q)}
    if rid is not None and method == "GET":
        return ficha(con, rid)
    if rid is not None and method == "PUT":
        return salvar(con, rid, body)
    raise LookupError("Rota não encontrada.")
