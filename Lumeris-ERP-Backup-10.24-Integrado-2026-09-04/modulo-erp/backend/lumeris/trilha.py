"""Trilha de alterações (auditoria 19/11/2026, A1): quem mudou o quê no financeiro, com o antes e o depois.

- Grava: alteração e exclusão de contas a pagar/receber, lançamentos e projetos (tabelas editáveis), baixa e desfazer
  baixa, ajuste de saldo, exclusão de movimentação manual, envio de extrato desfeito, desvincular conciliação e
  restauração de backup.
- "Quem": o papel (admin = computador principal, master, operador) e o aparelho (IP), postos pelo servidor a cada
  requisição (QUEM). Rotinas automáticas aparecem como "sistema".
- Só acrescenta: no SQLite, gatilhos impedem alterar ou apagar linhas da trilha (nem o próprio sistema consegue).
  Restaurar um backup traz a trilha daquele backup e a restauração fica registrada nela.
"""
from __future__ import annotations

import contextvars
import datetime as dt
import json

from . import db

QUEM: contextvars.ContextVar = contextvars.ContextVar("lumeris_quem", default=("sistema", ""))
# nome do funcionário conectado (login por funcionário); None = computador principal ou senha compartilhada (sem pessoa)
AUTOR: contextvars.ContextVar = contextvars.ContextVar("lumeris_autor", default=None)
# login conectado (8/12/2026): {"id", "nome", "tipo", "abas"}, posto pelo servidor. None = rotina interna ou teste
# (vale como o administrador). Serve para a agenda de cada login e para o vendedor ver só as vendas dele.
USUARIO: contextvars.ContextVar = contextvars.ContextVar("lumeris_usuario", default=None)


def usuario():
    return USUARIO.get()


def chefe() -> bool:
    """Acesso total: administrador ou master (ou rotina interna). Vê e mexe nos dados de todos."""
    u = USUARIO.get()
    return u is None or u.get("tipo") in ("admin", "master")


def equipe():
    """Quadro de acessos (8/12/2026): None = vê todos (acesso total); senão os ids dos logins que esta pessoa comanda,
    ela incluída (gestor de área). O colaborador comanda só a si mesmo."""
    if chefe():
        return None
    u = USUARIO.get()
    return set(u.get("equipe") or [u["id"]])


def na_equipe(uid) -> bool:
    eq = equipe()
    return eq is None or (uid is not None and int(uid) in eq)


def gestor() -> bool:
    """Gestor de área (tem equipe além de si mesmo)."""
    u = USUARIO.get()
    return bool(u and u.get("gestor") and not chefe())


def funcao(nome) -> bool:
    """Função especial liberada no quadro de acessos (o acesso total tem todas)."""
    u = USUARIO.get()
    return chefe() or nome in (u.get("funcoes") or ())


def autor(digitado=None):
    """Quem fez (27/11/2026, auditoria L2): com login de funcionário vale o nome dele, posto pelo servidor; o que veio
    digitado na tela é ignorado. Sem pessoa identificada (computador principal, senha compartilhada), vale o digitado."""
    nome = AUTOR.get()
    if nome:
        return nome
    return (str(digitado).strip() or None) if digitado is not None else None


def lancador() -> str:
    """Quem está lançando agora: o nome do funcionário conectado ou, sem pessoa, o papel (admin, master, operador, sistema)."""
    return AUTOR.get() or QUEM.get()[0]

# tabelas cujo antes/depois vale guardar (as editáveis do financeiro)
VIGIADAS = ("custos", "lancamentos", "instalacao", "manutencao", "continua", "preventiva", "seguros", "custos_modelo")

TABELA = """CREATE TABLE IF NOT EXISTS trilha (
    id INTEGER PRIMARY KEY AUTOINCREMENT, quando TEXT, papel TEXT, ip TEXT, acao TEXT, tabela TEXT, ref TEXT,
    antes TEXT, depois TEXT)"""
GATILHOS = (
    "CREATE TRIGGER IF NOT EXISTS trilha_sem_alterar BEFORE UPDATE ON trilha "
    "BEGIN SELECT RAISE(ABORT, 'A trilha de alterações não pode ser alterada.'); END",
    "CREATE TRIGGER IF NOT EXISTS trilha_sem_apagar BEFORE DELETE ON trilha "
    "BEGIN SELECT RAISE(ABORT, 'A trilha de alterações não pode ser apagada.'); END",
)


def criar(con) -> None:
    """Chamada no init_db. Os gatilhos são do SQLite; no PostgreSQL a trilha existe, sem a trava (ver PONTOS_POSTGRES)."""
    con.execute(TABELA)
    if not db.eh_postgres(con):
        for g in GATILHOS:
            con.execute(g)


def linha(con, tabela, ref) -> dict | None:
    if tabela not in VIGIADAS and tabela not in ("contas_fin", "extrato_mov"):
        return None
    r = con.execute(f"SELECT * FROM {tabela} WHERE id=?", (ref,)).fetchone()
    return dict(r) if r else None


def _txt(v):
    return None if v is None else json.dumps(v, ensure_ascii=False, default=str, sort_keys=True)


def registrar(con, acao, tabela, ref, antes=None, depois=None) -> None:
    """Acrescenta uma linha. Não faz commit: entra na mesma gravação da alteração (as duas ou nenhuma)."""
    papel, ip = QUEM.get()
    if antes is not None and depois is not None:            # guarda só o que mudou (e o id, para achar)
        mud = {k for k in set(antes) | set(depois) if antes.get(k) != depois.get(k)}
        if not mud:
            return
        antes = {k: antes.get(k) for k in mud}
        depois = {k: depois.get(k) for k in mud}
    con.execute("INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES (?,?,?,?,?,?,?,?)",
                (dt.datetime.now().isoformat(timespec="seconds"), papel, ip, acao, tabela, None if ref is None else str(ref),
                 _txt(antes), _txt(depois)))


def listar(con, limite=500, tabela=None, ref=None) -> list:
    sql, args = "SELECT * FROM trilha", []
    cond = []
    if tabela:
        cond.append("tabela=?"); args.append(tabela)
    if ref not in (None, ""):
        cond.append("ref=?"); args.append(str(ref))
    if cond:
        sql += " WHERE " + " AND ".join(cond)
    sql += " ORDER BY id DESC LIMIT ?"
    args.append(max(1, min(int(limite or 500), 5000)))
    out = []
    for r in con.execute(sql, args):
        d = dict(r)
        for k in ("antes", "depois"):
            d[k] = json.loads(d[k]) if d[k] else None
        out.append(d)
    return out
