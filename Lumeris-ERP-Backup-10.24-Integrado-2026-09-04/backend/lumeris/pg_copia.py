"""Cópia de dados entre o SQLite e o PostgreSQL (Neon), para a troca de banco e para o backup quando o sistema já
estiver no PostgreSQL. Usa a camada pg.py; nada aqui roda enquanto o sistema estiver no SQLite, exceto conferir_tipos(),
que só LÊ o arquivo SQLite.

  conferir_tipos(arquivo)                 o que o SQLite aceitou mas o PostgreSQL vai recusar (ex.: texto em coluna numérica)
  copiar_sqlite_para_pg(arquivo, con)     migração: estrutura atual + todos os dados, numa transação só, e confere linha a linha
  exportar_para_sqlite(con, destino)      backup: o PostgreSQL inteiro vira um arquivo .db igual aos de hoje
  restaurar_de_sqlite(arquivo, con)       restaurar um backup .db no PostgreSQL (mesma rotina da migração)
"""
from __future__ import annotations

import math
import sqlite3
from pathlib import Path

LOTE = 200                                       # linhas por INSERT na cópia (poucas idas e voltas até o Neon)


def _abrir_leitura(arquivo) -> sqlite3.Connection:
    con = sqlite3.connect(f"file:{Path(arquivo).as_posix()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def _tabelas_sqlite(sq) -> list[str]:
    return [r[0] for r in sq.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]


def _colunas_sqlite(sq, t) -> list[tuple[str, str]]:
    return [(r[1], (r[2] or "").upper()) for r in sq.execute(f'PRAGMA table_info("{t}")')]


def _eh_numero(v) -> bool:
    if isinstance(v, (int, float)):
        return True
    try:
        float(str(v).strip())
        return True
    except ValueError:
        return False


# ------------------------------------------------------------------ conferência antes da migração (só leitura)
def conferir_tipos(arquivo) -> list[dict]:
    """Valores que o SQLite guardou mas o PostgreSQL recusaria na coluna declarada (INTEGER/REAL com texto que não é
    número, inteiro com casas decimais). Lista tudo; não altera nada."""
    sq = _abrir_leitura(arquivo)
    problemas = []
    try:
        for t in _tabelas_sqlite(sq):
            for col, tipo in _colunas_sqlite(sq, t):
                if "INT" not in tipo and "REAL" not in tipo:
                    continue
                for r in sq.execute(f'SELECT rowid, "{col}" FROM "{t}" WHERE "{col}" IS NOT NULL AND typeof("{col}") NOT IN (\'integer\', \'real\')'):
                    v = r[1]
                    ok = _eh_numero(v) and ("INT" not in tipo or float(str(v)).is_integer())
                    if not ok or (isinstance(v, str) and v.strip() == ""):
                        problemas.append({"tabela": t, "coluna": col, "tipo": tipo, "linha": r[0], "valor": v})
                if "INT" in tipo:
                    for r in sq.execute(f'SELECT rowid, "{col}" FROM "{t}" WHERE typeof("{col}")=\'real\''):
                        if not float(r[1]).is_integer():
                            problemas.append({"tabela": t, "coluna": col, "tipo": tipo, "linha": r[0], "valor": r[1]})
    finally:
        sq.close()
    return problemas


# ------------------------------------------------------------------ SQLite -> PostgreSQL
def _colunas_pg(con, t) -> list[str]:
    return [r[1] for r in con.execute(f"PRAGMA table_info({t})")]


def _tipo_coluna(con, t, col):
    for r in con.execute(f"PRAGMA table_info({t})"):
        if r[1] == col:
            return r[2]
    return None


def _valor_para_pg(v, tipo_pg):
    """Ajusta o que o SQLite aceita e o PostgreSQL não: texto vazio em coluna numérica vira NULL; 3.0 em inteiro vira 3."""
    if v is None:
        return None
    if tipo_pg in ("bigint", "integer", "smallint"):
        if isinstance(v, str) and v.strip() == "":
            return None
        if isinstance(v, float) and v.is_integer():
            return int(v)
    if tipo_pg in ("double precision", "real", "numeric") and isinstance(v, str) and v.strip() == "":
        return None
    return v


def copiar_sqlite_para_pg(arquivo, con, log=print) -> dict:
    """Leva TODOS os dados do arquivo SQLite para o PostgreSQL da conexão `con` (camada pg.py).
    1) cria/atualiza a estrutura com o mesmo db.init_db do sistema (tabelas, índices, colunas novas);
    2) tabelas ou colunas que só existem no arquivo (versões antigas) são criadas no PostgreSQL, para nada se perder;
    3) apaga o conteúdo das tabelas do PostgreSQL e copia tudo numa transação só (se algo falhar, nada muda lá);
    4) acerta a numeração dos ids e confere tabela por tabela, linha por linha.
    Devolve o relatório da conferência. O arquivo SQLite só é lido."""
    from . import db
    problemas = conferir_tipos(arquivo)
    graves = [p for p in problemas if not (isinstance(p["valor"], str) and p["valor"].strip() == "")]
    if graves:
        raise ValueError(f"{len(graves)} valor(es) no SQLite não cabem no tipo da coluna (ex.: {graves[0]}). "
                         "Corrija antes de migrar (pg_copia.conferir_tipos lista todos).")
    log("1/4 estrutura (db.init_db no PostgreSQL)…")
    db.init_db(con)
    sq = _abrir_leitura(arquivo)
    try:
        tabelas = _tabelas_sqlite(sq)
        log("2/4 tabelas e colunas que só existem no arquivo…")
        for t in tabelas:
            if not _colunas_pg(con, t):
                ddl = sq.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (t,)).fetchone()[0]
                con.execute(ddl)
                log(f"   tabela criada: {t}")
            existentes = set(_colunas_pg(con, t))
            for col, tipo in _colunas_sqlite(sq, t):
                if col not in existentes:
                    con.execute(f"ALTER TABLE {t} ADD COLUMN {col} {tipo or 'TEXT'}")
                    log(f"   coluna criada: {t}.{col}")
        con.commit()
        log("3/4 copiando os dados (uma transação só)…")
        con.execute("BEGIN IMMEDIATE")               # trava de gravação: ninguém grava no meio da cópia
        con.execute("TRUNCATE " + ", ".join(tabelas) + " RESTART IDENTITY")
        raw = con._raw.cursor()
        for t in tabelas:
            cols = [c for c, _ in _colunas_sqlite(sq, t)]
            tipos = {c: _tipo_coluna(con, t, c) for c in cols}
            linhas = sq.execute(f'SELECT {", ".join(chr(34) + c + chr(34) for c in cols)} FROM "{t}" ORDER BY rowid').fetchall()
            for i in range(0, len(linhas), LOTE):
                lote = linhas[i:i + LOTE]
                ph = "(" + ",".join("?" * len(cols)) + ")"
                params = [_valor_para_pg(v, tipos[c]) for r in lote for c, v in zip(cols, r)]
                raw.execute(f"INSERT INTO {t} ({', '.join(cols)}) VALUES " + ",".join([ph] * len(lote)), params)
            log(f"   {t}: {len(linhas)} linha(s)")
        for t in tabelas:
            if "id" in _colunas_pg(con, t):
                raw.execute(f"SELECT setval(pg_get_serial_sequence('{t}', 'id'), COALESCE((SELECT MAX(id) FROM {t}), 0) + 1, false)")
        con.commit()
        log("4/4 conferindo linha por linha…")
        return conferir_copia(sq, con, tabelas)
    except BaseException:
        con.rollback()
        raise
    finally:
        sq.close()


def _normal(v):
    """Forma comparável de um valor: 3.0 e 3 são iguais; números com casas, com 9 casas."""
    if isinstance(v, float):
        if math.isnan(v):
            return "nan"
        return int(v) if v.is_integer() else round(v, 9)
    return v


def conferir_copia(sq, con, tabelas) -> dict:
    """Mesmo número de linhas e mesmo conteúdo (linha a linha, na ordem do id/rowid) em cada tabela."""
    rel = {"tabelas": 0, "linhas": 0, "diferencas": []}
    for t in tabelas:
        cols = [c for c, _ in _colunas_sqlite(sq, t)]
        ordem = "id" if "id" in cols else ", ".join(cols)
        a = [tuple(_normal(_valor_para_pg(v, None)) for v in r) for r in sq.execute(
            f'SELECT {", ".join(chr(34) + c + chr(34) for c in cols)} FROM "{t}" ORDER BY {ordem}')]
        b = [tuple(_normal(v) for v in r) for r in con.execute(f"SELECT {', '.join(cols)} FROM {t} ORDER BY {ordem}")]
        rel["tabelas"] += 1
        rel["linhas"] += len(a)
        if len(a) != len(b):
            rel["diferencas"].append({"tabela": t, "sqlite": len(a), "postgres": len(b)})
            continue
        for x, y in zip(a, b):
            if [str(v) if v is not None else None for v in x] != [str(v) if v is not None else None for v in y]:
                rel["diferencas"].append({"tabela": t, "sqlite": x, "postgres": y})
                break
    return rel


def restaurar_de_sqlite(arquivo, con, log=print) -> dict:
    """Restaurar um backup .db quando o sistema está no PostgreSQL: a mesma rotina da migração."""
    return copiar_sqlite_para_pg(arquivo, con, log=log)


# ------------------------------------------------------------------ PostgreSQL -> arquivo SQLite (backup)
def exportar_para_sqlite(con, destino) -> Path:
    """Gera um arquivo .db (SQLite) com todo o conteúdo do PostgreSQL: o backup continua sendo um arquivo, igual ao de
    hoje, e pode ser aberto, copiado ou restaurado do mesmo jeito."""
    from . import db
    destino = Path(destino)
    tmp = destino.with_suffix(".parcial")
    tmp.unlink(missing_ok=True)
    sq = db.connect(tmp)                         # caminho explícito: sempre SQLite
    try:
        db.init_db(sq)                           # mesma estrutura que o sistema cria
        tabelas_pg = [r[0] for r in con.execute(
            "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1")]
        sq.execute("PRAGMA foreign_keys=OFF")
        for t in tabelas_pg:
            cols_pg = _colunas_pg(con, t)
            cols_sq = [r[1] for r in sq.execute(f'PRAGMA table_info("{t}")')]
            if not cols_sq:
                sq.execute(f'CREATE TABLE "{t}" ({", ".join(chr(34) + c + chr(34) for c in cols_pg)})')
                cols_sq = cols_pg
            cols = [c for c in cols_pg if c in cols_sq]
            sq.execute(f'DELETE FROM "{t}"')
            linhas = con.execute(f"SELECT {', '.join(cols)} FROM {t}").fetchall()
            if linhas:
                sq.executemany(f'INSERT INTO "{t}" ({", ".join(cols)}) VALUES ({",".join("?" * len(cols))})', [tuple(r) for r in linhas])
        sq.commit()
    finally:
        sq.close()
    tmp.replace(destino)
    return destino
