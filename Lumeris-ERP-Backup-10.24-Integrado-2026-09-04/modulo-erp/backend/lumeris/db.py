"""Banco de dados: criação das tabelas, dados iniciais e backup.
SQLite por padrão (dados/lumeris.db). Com o endereço do PostgreSQL configurado (config.postgres_url), connect() devolve
a conexão da camada pg.py, que entende o mesmo SQL; veja PONTOS_POSTGRES.md.

Organização (desde 16/11/2026), sempre usada como db.<nome> pelo resto do sistema:
  db.py (este)      trava de gravação, erros, hora local, transação exclusiva, conexão, parâmetros e backup
  db_esquema.py     listas fixas e o esquema de todas as tabelas (SCHEMA) — só dados
  db_migracoes.py   init_db, colunas novas, migrações de uma vez só e índices contra registro em dobro"""
from __future__ import annotations

import datetime as dt
import contextlib
import sqlite3
import threading
from pathlib import Path

from . import config
# listas fixas e esquema das tabelas: ficam em db_esquema.py; continuam disponíveis como db.<nome>
from .db_esquema import (  # noqa: F401
    CATEGORIAS_CONTA_AZUL, CONTAS_FIN_PADRAO, DIRECAO_KPI, EXTRATO_CONFIG_PADRAO, INDICADORES_GERAIS, INDICADORES_MENSAIS,
    PARAMS_PADRAO, PLANO, SCHEMA)

WRITE_LOCK = threading.RLock()

# Erros do banco em uso, com um nome só. O resto do sistema usa db.IntegrityError (registro duplicado / índice único),
# db.OperationalError e db.Error, nunca sqlite3.* direto: na troca para o PostgreSQL só estes nomes mudam.
IntegrityError = sqlite3.IntegrityError
OperationalError = sqlite3.OperationalError
Error = sqlite3.Error


def agora_txt() -> str:
    """Data e hora local no mesmo formato do datetime('now','localtime') do SQLite ("2026-11-16 14:05:09"). Calculada no
    Python para o SQL não depender de função de data de um banco específico."""
    return dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")


@contextlib.contextmanager
def transacao_imediata(con):
    """Ler, decidir e gravar como uma coisa só: BEGIN IMMEDIATE reserva o banco para gravação desde a primeira leitura
    (é o "SELECT ... FOR UPDATE" do SQLite), então outra requisição igual espera e já lê o resultado desta.
    A trava interna (WRITE_LOCK) é pega antes só para manter a mesma ordem de travas do resto do sistema."""
    with WRITE_LOCK:
        if con.in_transaction:
            con.commit()
        con.execute("BEGIN IMMEDIATE")
        try:
            yield con
        except BaseException:
            con.rollback()
            raise
        else:
            con.commit()


def eh_postgres(con) -> bool:
    """A conexão é do PostgreSQL (camada pg.py) e não do SQLite."""
    return type(con).__module__.endswith(".pg")


def connect(path: Path | str | None = None) -> sqlite3.Connection:
    url = None if path else config.postgres_url()
    if url:                                    # PostgreSQL (Neon) só quando configurado; o padrão é o SQLite abaixo
        from . import pg
        return pg.conectar(url)
    p = Path(path) if path else config.db_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(str(p), timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA journal_mode=DELETE")  # arquivo único, sem arquivos auxiliares
    return con


# ---------------------------------------------------------------- parâmetros
def eh_simples(regime) -> bool:
    """Empresa do Simples Nacional (o texto do regime em Parâmetros › Empresas começa com "Simples")."""
    return str(regime or "").strip().lower().startswith("simples")


def get_params(con: sqlite3.Connection) -> dict:
    raw = {r["chave"]: r["valor"] for r in con.execute("SELECT chave, valor FROM params")}
    num = ["margem_minima", "custo_interno_modulo", "estoque_inicial", "valor_modulo_terceirizado",
           "wp_modulo", "iss_aliquota", "colaboradores", "saldo_inicial_caixa", "comissao_aliquota",
           "saldo_inicial_iluminar", "saldo_inicial_lumeris", "inadimplencia_dias", "pdd_dias"]
    out = dict(raw)
    for k in num:
        try:
            out[k] = float(raw.get(k, 0) or 0)
        except ValueError:
            out[k] = 0.0
    for k in ("ano", "mes_fechamento", "tolerancia_dias"):
        try:
            out[k] = int(float(raw.get(k, 0) or 0))
        except ValueError:
            out[k] = 0
    # imposto sobre a venda de cada projeto, pelo regime da empresa:
    #   Simples Nacional -> alíquota do DAS (sem PIS/COFINS e sem ISS à parte); demais -> PIS/COFINS na mesma regra da DRE
    planilha = raw.get("pis_cofins_modo", "planilha") == "planilha"
    out["_pis"], out["_simples"] = {}, []
    try:
        for e in con.execute("SELECT * FROM empresas"):
            if eh_simples(e["regime"]):
                out["_simples"].append(e["nome"])
                # 19/11/2026: uma alíquota só para o DAS — a efetiva informada na Configuração fiscal (a do contador, que
                # vai na NFS-e); sem ela, a de Parâmetros › Empresas
                efetiva = 0.0
                try:
                    import json as _json
                    r = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", (e["nome"],)).fetchone()
                    efetiva = float((_json.loads(r["dados"] or "{}") if r else {}).get("nfse_p_tot_trib_sn") or 0) / 100
                except (Error, ValueError, TypeError):
                    efetiva = 0.0
                out["_pis"][e["nome"]] = efetiva or float(e["aliq_simples"] or 0)
            else:
                out["_pis"][e["nome"]] = (float(e["aliq_pis_cofins"] or 0) or 0.0925) if (planilha or e["estimar_pis_cofins"]) else 0.0
    except (Error, IndexError):
        pass
    # impostos reais de cada projeto, das notas emitidas ligadas a ele (19/11/2026): cadastro, DRE do projeto e DRE geral
    # usam a mesma fonte. Guarda contra recursão (o módulo fiscal também lê parâmetros).
    if not _LENDO_NOTAS:
        _LENDO_NOTAS.append(1)
        try:
            from . import fiscal
            out["_notas"] = fiscal.impostos_por_projeto(con)
        except (Error, ImportError, ValueError, KeyError, TypeError):
            out["_notas"] = {}
        finally:
            _LENDO_NOTAS.clear()
    # 2/12/2026: regras comerciais com vigência (comissão por vendedor; Comercial › Configurações)
    from . import comercial_regras
    out["_regras_com"] = comercial_regras.carregar(con)
    return out


_LENDO_NOTAS: list = []


def get_dados_mensais(con, ano):
    """{indicador: {empresa: [12 valores ou None]}} — estoque usa a chave GERAL; os demais ILUMINAR/LUMERIS."""
    out = {}
    for k, _, _ in INDICADORES_MENSAIS:
        out[k] = {"GERAL": [None] * 12} if k in INDICADORES_GERAIS else {"ILUMINAR": [None] * 12, "LUMERIS": [None] * 12}
    for r in con.execute("SELECT mes, indicador, empresa, valor FROM dados_mensais WHERE ano=?", (int(ano),)):
        if r["indicador"] in out and r["empresa"] in out[r["indicador"]] and 1 <= r["mes"] <= 12:
            out[r["indicador"]][r["empresa"]][r["mes"] - 1] = r["valor"]
    from . import estoque                      # Requisição do mês vem do módulo Estoque quando ele tem dados
    for (a, m), v in estoque.requisicao_por_mes(con).items():
        if a == int(ano) and "estoque_saidas" in out:
            out["estoque_saidas"]["GERAL"][m - 1] = v
    return out


def set_dados_mensais(con, ano, dados):
    """dados: {indicador: {empresa: [12 valores]}} — célula vazia/None apaga o valor."""
    ok = {k for k, _, _ in INDICADORES_MENSAIS}
    with WRITE_LOCK:
        for ind, por_emp in (dados or {}).items():
            if ind not in ok:
                continue
            validas = ("GERAL",) if ind in INDICADORES_GERAIS else ("ILUMINAR", "LUMERIS")
            for emp, vals in (por_emp or {}).items():
                if emp not in validas:
                    continue
                for m, v in enumerate((vals or [])[:12], start=1):
                    try:
                        v = None if v in (None, "") else float(v)
                    except (TypeError, ValueError):
                        v = None
                    if v is not None and not (v == v and abs(v) != float("inf")):     # "inf"/"nan" não são números (M1)
                        v = None
                    if v is None:
                        con.execute("DELETE FROM dados_mensais WHERE ano=? AND mes=? AND indicador=? AND empresa=?",
                                    (int(ano), m, ind, emp))
                    else:
                        con.execute("INSERT INTO dados_mensais (ano, mes, indicador, empresa, valor) VALUES (?,?,?,?,?) ON CONFLICT(ano,mes,indicador,empresa) "
                                    "DO UPDATE SET valor=excluded.valor", (int(ano), m, ind, emp, v))
        con.commit()


def set_params(con: sqlite3.Connection, values: dict) -> None:
    with WRITE_LOCK:
        for k, v in values.items():
            if str(k).startswith("_"):          # calculado em get_params, não é gravado
                continue
            con.execute("INSERT INTO params (chave, valor) VALUES (?,?) "
                        "ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor", (k, str(v)))
        con.commit()


# ---------------------------------------------------------------- backup
def make_backup(con: sqlite3.Connection, motivo: str = "auto") -> Path:
    folder = config.backup_dir()
    folder.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
    dest = folder / f"lumeris_{stamp}_{motivo}.db"
    if eh_postgres(con):                      # no PostgreSQL o backup continua sendo um arquivo .db igual ao de hoje
        from . import pg_copia
        with WRITE_LOCK:
            con.commit()
            pg_copia.exportar_para_sqlite(con, dest)
    else:
        out = sqlite3.connect(str(dest))
        try:
            with WRITE_LOCK:
                con.backup(out)
        finally:
            out.close()
    try:
        espelhar_xml_fiscais(folder)
    except OSError:                           # o backup do banco vale mesmo se a cópia dos XML falhar
        pass
    try:
        from . import espelho_drive           # cópia do banco no Drive (18/11/2026): notebook quebrado não perde nada
        espelho_drive.copiar_backup(dest)
    except OSError:                           # Drive fora do ar: vai no próximo backup
        pass
    keep =int(config.settings().get("backups_a_manter", 40))
    files = sorted(folder.glob("lumeris_*.db"))
    for old in files[:-keep] if keep > 0 else []:
        try:
            old.unlink()
        except OSError:
            pass
    return dest


PASTAS_FISCAIS_BACKUP = ("emitidas", "recebidas")      # nunca "certificados" (A1 da empresa) nem "xsd"


def espelhar_xml_fiscais(folder: Path | None = None) -> int:
    """Cópia dos arquivos oficiais das notas (XML/PDF emitidos e recebidos), 17/11/2026: na pasta de backup
    (xml_fiscais/) e na pasta escolhida em configuracao.json "pasta_xml_notas" (Drive), em emitidas/<empresa> e
    recebidas/<empresa>. Só copia o que é novo ou mudou e nunca apaga: nota fiscal tem de ser guardada por 5 anos.
    Devolve quantos arquivos copiou (somando os destinos)."""
    import shutil
    base = config.db_path().parent / "fiscal"
    destinos = [folder / "xml_fiscais"] if folder else []
    destinos += [d for d in config.xml_notas_dirs() if d not in destinos]
    n = 0
    for raiz in destinos:
        for sub in PASTAS_FISCAIS_BACKUP:
            orig = base / sub
            if not orig.is_dir():
                continue
            for f in orig.rglob("*"):
                if not f.is_file():
                    continue
                dest = raiz / sub / f.relative_to(orig)
                st = f.stat()
                try:
                    if dest.exists() and dest.stat().st_size == st.st_size and int(dest.stat().st_mtime) >= int(st.st_mtime):
                        continue
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(f, dest)
                    n += 1
                except OSError:          # Drive fora do ar no meio da cópia: tenta de novo no próximo backup
                    break
    return n


def list_backups() -> list[dict]:
    folder = config.backup_dir()
    if not folder.exists():
        return []
    out = []
    for f in sorted(folder.glob("lumeris_*.db"), reverse=True):
        out.append({"arquivo": f.name, "tamanho": f.stat().st_size,
                    "data": dt.datetime.fromtimestamp(f.stat().st_mtime).isoformat(timespec="seconds")})
    return out


# criação e migrações: ficam em db_migracoes.py e continuam disponíveis como db.<nome>. Importado no FIM de propósito:
# o db_migracoes usa a trava, o erro e o backup definidos acima (INDICES_PENDENTES é a mesma lista de lá).
from .db_migracoes import (  # noqa: E402,F401
    INDICES_PENDENTES, INDICES_UNICOS, _indices_unicos, _migrar_colunas, _migrar_v2, init_db, migrar_forma_pagamento)
