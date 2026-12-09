"""Banco › Configurações (2/12/2026): manutenção dos centros de custo e das subcategorias da DRE.

Centros de custo
- Lista = tabela centros_custo + nomes que só existem nos lançamentos (custos / lancamentos), com quantos usam cada um.
- Renomear: o nome novo vale também nos lançamentos antigos. Se o nome novo já existe, é "excluir e mover".
- Excluir: com lançamentos, pede para qual centro mover antes; sem lançamentos, só apaga.
- Centro criado pelo cadastro de um projeto (ID - Cliente) não muda aqui: acompanha o projeto (senão volta sozinho).

Subcategorias
- Ficam na tabela categorias (antigas "categorias do Conta Azul"), agora com a linha da DRE (codigo).
- Só para despesas: a conta a pagar grava codigo = linha da DRE e categoria = subcategoria. A DRE soma pelo codigo,
  então a subcategoria só detalha (relatórios, Análise Controller), nunca muda o resultado.
- Renomear leva o nome novo aos lançamentos e ao de-para do extrato. Mudar a linha vale para os lançamentos novos.

Tudo fica na trilha. Quem chega aqui: administrador e master (o operacional é barrado em acesso_usuarios)."""
from __future__ import annotations

from . import centros, db, trilha
from .contas_base import CATEGORIA_CODIGO

TABELAS_CC = ("custos", "lancamentos")


def _limpo(nome):
    return " ".join(str(nome or "").split())


# ------------------------------------------------------------------ centros de custo
def _automaticos(con):
    """Nomes de centro que o cadastro dos projetos gera hoje."""
    out = set()
    for tab in centros.FONTES:
        for r in con.execute(f"SELECT * FROM {tab}"):
            n = centros.nome_de(tab, dict(r))
            if n:
                out.add(n)
    return out


def listar_centros(con):
    centros.sincronizar(con)
    uso = {}
    for tab in TABELAS_CC:
        for r in con.execute(f"SELECT centro_custos AS n, COUNT(*) AS q FROM {tab} WHERE centro_custos IS NOT NULL "
                             "AND centro_custos<>'' GROUP BY centro_custos"):
            uso[r["n"]] = uso.get(r["n"], 0) + r["q"]
    reg = {r["nome"]: r for r in con.execute("SELECT nome, origem FROM centros_custo")}
    auto = _automaticos(con)
    nomes = sorted(set(reg) | set(uso), key=lambda x: x.lower())
    return [{"nome": n, "origem": (reg[n]["origem"] or "Manual") if n in reg else "Só nos lançamentos",
             "lancamentos": uso.get(n, 0), "do_projeto": n in auto} for n in nomes]


def _existe(con, nome):
    if con.execute("SELECT 1 FROM centros_custo WHERE nome=?", (nome,)).fetchone():
        return True
    return any(con.execute(f"SELECT 1 FROM {t} WHERE centro_custos=? LIMIT 1", (nome,)).fetchone() for t in TABELAS_CC)


def _mover(con, de, para):
    n = 0
    for t in TABELAS_CC:
        n += con.execute(f"UPDATE {t} SET centro_custos=? WHERE centro_custos=?", (para, de)).rowcount
    return n


def renomear_centro(con, nome, novo):
    nome, novo = _limpo(nome), _limpo(novo)
    if not novo:
        raise ValueError("Informe o nome novo.")
    if novo == nome:
        return {"nome": novo, "lancamentos": 0}
    with db.WRITE_LOCK:
        if not _existe(con, nome):
            raise ValueError("Centro de custo não encontrado.")
        if nome in _automaticos(con):
            raise ValueError("Este centro vem do cadastro do projeto: o nome muda junto com o ID ou o cliente do projeto.")
        if novo.lower() != nome.lower() and (con.execute("SELECT 1 FROM centros_custo WHERE lower(nome)=lower(?)", (novo,)).fetchone()
                                             or _existe(con, novo)):
            raise ValueError("Já existe um centro com esse nome. Para juntar os dois, use Excluir e mova os lançamentos para ele.")
        r = con.execute("SELECT origem, criado_em FROM centros_custo WHERE nome=?", (nome,)).fetchone()
        con.execute("DELETE FROM centros_custo WHERE nome=?", (nome,))
        con.execute("INSERT INTO centros_custo (nome, origem, criado_em) VALUES (?,?,?)",
                    (novo, (r["origem"] if r else None) or "Manual", (r["criado_em"] if r else None) or db.agora_txt()))
        n = _mover(con, nome, novo)
        trilha.registrar(con, "renomear centro de custo", "centros_custo", nome, {"nome": nome}, {"nome": novo, "lancamentos": n})
        con.commit()
    return {"nome": novo, "lancamentos": n}


def excluir_centro(con, nome, destino=None):
    nome, destino = _limpo(nome), _limpo(destino) or None
    with db.WRITE_LOCK:
        if not _existe(con, nome):
            raise ValueError("Centro de custo não encontrado.")
        if nome in _automaticos(con):
            raise ValueError("Este centro vem do cadastro de um projeto que ainda existe: ele voltaria sozinho. "
                             "Ele sai quando o projeto sair.")
        uso = sum(con.execute(f"SELECT COUNT(*) FROM {t} WHERE centro_custos=?", (nome,)).fetchone()[0] for t in TABELAS_CC)
        if uso and not destino:
            raise ValueError(f"Há {uso} lançamento(s) neste centro. Escolha para qual centro movê-los.")
        if destino and (destino == nome or not _existe(con, destino)):
            raise ValueError("Escolha outro centro de custo que já exista para receber os lançamentos.")
        n = _mover(con, nome, destino) if uso else 0
        con.execute("DELETE FROM centros_custo WHERE nome=?", (nome,))
        trilha.registrar(con, "excluir centro de custo", "centros_custo", nome, {"nome": nome, "lancamentos": uso},
                         {"movidos_para": destino, "lancamentos": n})
        con.commit()
    return {"movidos": n}


# ------------------------------------------------------------------ subcategorias
def _codigo_ok(con, codigo):
    if codigo in (None, ""):
        return None
    try:
        c = int(codigo)
    except (TypeError, ValueError):
        raise ValueError("Linha da DRE inválida.")
    if not con.execute("SELECT 1 FROM plano_contas WHERE codigo=?", (c,)).fetchone():
        raise ValueError("Linha da DRE inválida.")
    return c


def migrar(cur):
    """Uma vez: as categorias antigas que já tinham linha certa (CATEGORIA_CODIGO) ficam ligadas a ela."""
    if cur.execute("SELECT 1 FROM params WHERE chave='subcategorias_v1'").fetchone():
        return
    for nome, cod in CATEGORIA_CODIGO.items():
        cur.execute("UPDATE categorias SET codigo=? WHERE nome=? AND codigo IS NULL", (cod, nome))
    cur.execute("INSERT INTO params (chave, valor) VALUES ('subcategorias_v1', '1') ON CONFLICT DO NOTHING")


def listar_sub(con):
    uso = {}
    for r in con.execute("SELECT categoria AS n, COUNT(*) AS q FROM custos WHERE categoria IS NOT NULL GROUP BY categoria"):
        uso[r["n"]] = r["q"]
    return [{"nome": r["nome"], "codigo": r["codigo"], "lancamentos": uso.get(r["nome"], 0)}
            for r in con.execute("SELECT nome, codigo FROM categorias ORDER BY nome COLLATE NOCASE")]


def categoria_codigo(con):
    """Subcategoria -> linha da DRE (a da tabela vale sobre a lista fixa antiga)."""
    out = dict(CATEGORIA_CODIGO)
    for r in con.execute("SELECT nome, codigo FROM categorias WHERE codigo IS NOT NULL"):
        out[r["nome"]] = r["codigo"]
    return out


def criar_sub(con, nome, codigo):
    nome = _limpo(nome)
    if not nome:
        raise ValueError("Informe o nome da subcategoria.")
    cod = _codigo_ok(con, codigo)
    with db.WRITE_LOCK:
        if con.execute("SELECT 1 FROM categorias WHERE lower(nome)=lower(?)", (nome,)).fetchone():
            raise ValueError("Já existe uma subcategoria com esse nome.")
        if con.execute("SELECT 1 FROM plano_contas WHERE lower(nome)=lower(?)", (nome,)).fetchone():
            raise ValueError("Esse nome já é de uma linha da DRE. Use um nome diferente para a subcategoria.")
        con.execute("INSERT INTO categorias (nome, codigo) VALUES (?,?)", (nome, cod))
        trilha.registrar(con, "criar subcategoria", "categorias", nome, None, {"nome": nome, "codigo": cod})
        con.commit()


def editar_sub(con, nome, d):
    nome = _limpo(nome)
    novo = _limpo(d.get("nome")) or nome
    with db.WRITE_LOCK:
        r = con.execute("SELECT nome, codigo FROM categorias WHERE nome=?", (nome,)).fetchone()
        if not r:
            raise ValueError("Subcategoria não encontrada.")
        cod = _codigo_ok(con, d.get("codigo")) if "codigo" in d else r["codigo"]
        n = 0
        if novo != nome:
            if con.execute("SELECT 1 FROM categorias WHERE lower(nome)=lower(?) AND nome<>?", (novo, nome)).fetchone():
                raise ValueError("Já existe uma subcategoria com esse nome.")
            if con.execute("SELECT 1 FROM plano_contas WHERE lower(nome)=lower(?)", (novo,)).fetchone():
                raise ValueError("Esse nome já é de uma linha da DRE. Use um nome diferente para a subcategoria.")
            for t in ("custos", "lancamentos", "depara_extrato"):
                n += con.execute(f"UPDATE {t} SET categoria=? WHERE categoria=?", (novo, nome)).rowcount
        con.execute("UPDATE categorias SET nome=?, codigo=? WHERE nome=?", (novo, cod, nome))
        trilha.registrar(con, "editar subcategoria", "categorias", nome, {"nome": nome, "codigo": r["codigo"]},
                         {"nome": novo, "codigo": cod, "lancamentos": n})
        con.commit()
    return {"lancamentos": n}


def excluir_sub(con, nome):
    """Sai da lista; os lançamentos antigos guardam o nome e seguem na mesma linha da DRE (o codigo não muda)."""
    with db.WRITE_LOCK:
        r = con.execute("SELECT nome, codigo FROM categorias WHERE nome=?", (nome,)).fetchone()
        if not r:
            raise ValueError("Subcategoria não encontrada.")
        con.execute("DELETE FROM categorias WHERE nome=?", (nome,))
        trilha.registrar(con, "excluir subcategoria", "categorias", nome, {"nome": nome, "codigo": r["codigo"]}, None)
        con.commit()
