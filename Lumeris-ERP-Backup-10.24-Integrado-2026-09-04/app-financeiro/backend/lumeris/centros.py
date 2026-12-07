"""Centros de custo: cada cliente (projeto de instalação, manutenção pontual, contrato contínuo, ISS/IMS) ganha um
centro automaticamente ("ID - Cliente"); centros avulsos podem ser criados à mão."""
from __future__ import annotations

from . import db

# tabela -> (campo do ID, rótulo da origem)
FONTES = {"instalacao": ("id_projeto", "Instalação"), "manutencao": ("id_projeto", "Manutenção"),
          "continua": ("id_contrato", "Contínua"), "seguros": ("numero", "ISS/IMS")}


def nome_de(tab, row):
    campo = FONTES[tab][0]
    idv = str(row.get(campo) or "").strip()
    cli = str(row.get("cliente") or "").strip()
    if idv and cli:
        return f"{idv} - {cli}"
    return idv or cli or None


def _garantir(con, nome, origem):
    if not nome:
        return False
    cur = con.execute("INSERT INTO centros_custo (nome, origem, criado_em) VALUES (?,?,?) ON CONFLICT DO NOTHING", (nome, origem, db.agora_txt()))
    return cur.rowcount > 0


def sincronizar(con):
    """Cria o centro de custo de todo cliente cadastrado que ainda não tem um (idempotente)."""
    novos = 0
    with db.WRITE_LOCK:
        for tab, (_, rotulo) in FONTES.items():
            for r in con.execute(f"SELECT * FROM {tab}"):
                novos += _garantir(con, nome_de(tab, dict(r)), rotulo)
        con.commit()
    return novos


def sincronizar_linha(con, tab, rid):
    if tab not in FONTES:
        return
    r = con.execute(f"SELECT * FROM {tab} WHERE id=?", (rid,)).fetchone()
    if r:
        with db.WRITE_LOCK:
            _garantir(con, nome_de(tab, dict(r)), FONTES[tab][1])
            con.commit()


def criar(con, nome):
    nome = " ".join((nome or "").split())
    if not nome:
        raise ValueError("Informe o nome do centro de custo.")
    with db.WRITE_LOCK:
        if con.execute("SELECT 1 FROM centros_custo WHERE lower(nome)=lower(?)", (nome,)).fetchone():
            raise ValueError("Já existe um centro de custo com esse nome.")
        con.execute("INSERT INTO centros_custo (nome, origem, criado_em) VALUES (?,?,?)", (nome, "Manual", db.agora_txt()))
        con.commit()
    return nome


def listar(con):
    return [dict(r) for r in con.execute("SELECT nome, origem FROM centros_custo ORDER BY nome")]
