r"""Troca do banco do Lumeris: SQLite (dados/lumeris.db) -> PostgreSQL (Neon). Rode com a janela preta FECHADA.

O endereço do Neon (Connection string, com a senha) é lido da variável LUMERIS_PG_URL e nunca é mostrado na tela.
No PowerShell, na pasta do programa:

    $env:LUMERIS_PG_URL = "postgresql://usuario:senha@ep-xxxx.sa-east-1.aws.neon.tech/neondb?sslmode=require"

    python backend\migrar_para_postgres.py conferir   # 1. confere os dados do SQLite (só lê; nada muda)
    python backend\migrar_para_postgres.py testar     # 2. testa a conexão com o Neon (não grava nada)
    python backend\migrar_para_postgres.py copiar     # 3. backup local + copia TUDO para o Neon + confere linha a linha
    python backend\migrar_para_postgres.py ligar      # 4. o sistema passa a usar o Neon (endereço guardado cifrado)
    python backend\migrar_para_postgres.py desligar   #    volta para o SQLite (o arquivo dados/lumeris.db continua lá)

Depois de "ligar", abra o INICIAR.bat normalmente. O dados/lumeris.db não é apagado em nenhum momento.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(RAIZ / "backend"), str(RAIZ / "vendor")]

from lumeris import config, db, pg, pg_copia, segredo  # noqa: E402


def _url():
    url = os.environ.get("LUMERIS_PG_URL", "").strip()
    if not url:
        sys.exit("Defina antes a variável LUMERIS_PG_URL com a Connection string do Neon (veja o topo deste arquivo).")
    return url


def _arquivo_sqlite():
    return config.db_path()                      # o arquivo SQLite de sempre (dados/lumeris.db)


def conferir():
    arq = _arquivo_sqlite()
    print(f"Arquivo: {arq}")
    p = pg_copia.conferir_tipos(arq)
    vazios = [x for x in p if isinstance(x["valor"], str) and not x["valor"].strip()]
    graves = [x for x in p if x not in vazios]
    print(f"Valores que o PostgreSQL recusaria: {len(graves)}  |  textos vazios em coluna numérica (viram vazio/NULL): {len(vazios)}")
    for x in graves[:20]:
        print("   ", x)
    print("OK: pode copiar." if not graves else "Corrija os valores acima antes de copiar.")


def testar():
    con = pg.conectar(_url())
    v = con.execute("SELECT version()").fetchone()[0]
    s = con.execute("SELECT current_database(), current_schema()").fetchone()
    n = con.execute("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = current_schema()").fetchone()[0]
    con.close()
    print(f"Conectou. {v.split(',')[0]} | banco {s[0]} | schema {s[1]} | tabelas já existentes: {n}")


def copiar():
    arq = _arquivo_sqlite()
    sq = db.connect(arq)
    bkp = db.make_backup(sq, "antes_migrar_postgres")
    sq.close()
    print(f"Backup local: {bkp}")
    con = pg.conectar(_url())
    rel = pg_copia.copiar_sqlite_para_pg(arq, con)
    con.close()
    print(f"Conferência: {rel['tabelas']} tabelas, {rel['linhas']} linhas, diferenças: {len(rel['diferencas'])}")
    for d in rel["diferencas"][:20]:
        print("   ", d)
    print("OK: cópia idêntica. Próximo passo: ligar." if not rel["diferencas"] else "ATENÇÃO: há diferenças; NÃO ligue ainda.")


def _salvar_cfg(muda):
    cfg = json.loads(config.CONFIG_FILE.read_text(encoding="utf-8")) if config.CONFIG_FILE.exists() else {}
    muda(cfg)
    config.CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")


def ligar():
    url = _url()
    pg.conectar(url).close()                                  # só guarda se a conexão funcionar
    if not segredo.disponivel():
        sys.exit("A proteção do Windows não está disponível aqui: use a variável LUMERIS_PG_URL ao abrir o sistema.")

    def f(cfg):
        cfg["postgres_url_protegida"] = segredo.proteger(url)
        cfg.pop("postgres_url", None)
    _salvar_cfg(f)
    print("Ligado: ao abrir o INICIAR.bat o sistema usa o PostgreSQL (endereço guardado cifrado no configuracao.json).")


def desligar():
    _salvar_cfg(lambda cfg: [cfg.pop(k, None) for k in ("postgres_url_protegida", "postgres_url")])
    print("Desligado: ao abrir o INICIAR.bat o sistema volta a usar o SQLite (dados/lumeris.db).")


if __name__ == "__main__":
    acoes = {"conferir": conferir, "testar": testar, "copiar": copiar, "ligar": ligar, "desligar": desligar}
    if len(sys.argv) != 2 or sys.argv[1] not in acoes:
        sys.exit(__doc__)
    acoes[sys.argv[1]]()
