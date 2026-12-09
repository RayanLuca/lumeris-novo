"""Caminhos e configurações da aplicação (tudo local, nada na internet)."""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent.parent
WEB_DIR = APP_DIR / "web"
CONFIG_FILE = APP_DIR / "configuracao.json"

DEFAULTS = {
    "porta": 8765,
    "porta_rede": None,         # HTTPS do acesso pela rede; None = porta + 1 (8766)
    "abrir_navegador": True,
    "caminho_banco": None,      # None = escolha automática (veja abaixo)
    "pasta_backup": None,       # None = <pasta do programa>/backups
    "backups_a_manter": 40,
    "pasta_xml_notas": None,    # XML/PDF oficiais das notas (ex.: pasta do Drive); None = <pasta de backup>/xml_fiscais
    "pasta_projetos": None,     # pasta dos projetos no Drive ("00- Fechados SP"): a entrega técnica escolhe a do projeto dentro dela
    "pasta_sistema_drive": None,  # cópia do sistema + último banco no Drive (espelho_drive.py); None = desligado
}


def _user_settings() -> dict:
    cfg = dict(DEFAULTS)
    if CONFIG_FILE.exists():
        try:
            cfg.update(json.loads(CONFIG_FILE.read_text(encoding="utf-8")))
        except Exception:
            pass
    return cfg


def local_data_dir() -> Path:
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = str(Path.home() / "Library" / "Application Support")
    else:
        base = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(base) / "LumerisFinanceiro"


def in_synced_folder(path: Path) -> bool:
    low = str(path).lower()
    return ("onedrive" in low or "dropbox" in low or "google drive" in low or ".shortcut-targets-by-id" in low
            or "meu drive" in low or "my drive" in low or "drives compartilhados" in low or "shared drives" in low)


def db_path() -> Path:
    env = os.environ.get("LUMERIS_DB")
    if env:
        return Path(env)
    cfg = _user_settings()
    if cfg["caminho_banco"]:
        return Path(cfg["caminho_banco"])
    # O banco SQLite NÃO deve ficar numa pasta sincronizada (OneDrive): a sincronização
    # no meio de uma gravação pode corromper o arquivo. Nesse caso o banco fica numa
    # pasta local e só as cópias de segurança vão para a pasta do programa (OneDrive).
    if in_synced_folder(APP_DIR):
        return local_data_dir() / "lumeris.db"
    return APP_DIR / "dados" / "lumeris.db"


def backup_dir() -> Path:
    env = os.environ.get("LUMERIS_BACKUP")
    if env:
        return Path(env)
    cfg = _user_settings()
    return Path(cfg["pasta_backup"]) if cfg["pasta_backup"] else APP_DIR / "backups"


def xml_notas_dirs() -> list[Path]:
    """Para onde vão as cópias dos XML das notas (17/11/2026): a pasta escolhida (Drive) quando está acessível e
    SEMPRE a pasta de backup local — se o Drive não estiver montado, nada se perde e ele recebe tudo na próxima vez."""
    out = [backup_dir() / "xml_fiscais"]
    p = _user_settings().get("pasta_xml_notas")
    if p and Path(p).is_dir() and not os.environ.get("LUMERIS_BACKUP"):     # testes/cópias isoladas nunca escrevem no Drive
        out.insert(0, Path(p))
    return out


def settings() -> dict:
    return _user_settings()


def modo_desenvolvimento() -> bool:
    """ERP único em construção (7/12/2026): "modo_desenvolvimento": true no configuracao.json abre o sistema SEM login,
    como administrador, só para quem usa este computador (o servidor ainda confere: pedido local e acesso pela rede
    desligado). Nunca vale com PostgreSQL configurado: no servidor/Neon o login é obrigatório."""
    return _user_settings().get("modo_desenvolvimento") is True and postgres_url() is None


def postgres_url() -> str | None:
    """Endereço do PostgreSQL (Neon), quando configurado; None = continua no SQLite (o padrão).
    Ordem: variável LUMERIS_PG_URL > "postgres_url_protegida" (cifrada com a proteção do Windows, como a senha do
    certificado A1) > "postgres_url" no configuracao.json. Se LUMERIS_DB estiver definido (testes e ferramentas que
    apontam para um arquivo SQLite), é SEMPRE SQLite: um teste nunca grava no banco de verdade por engano."""
    if os.environ.get("LUMERIS_DB"):
        return None
    if os.environ.get("LUMERIS_PG_URL"):
        return os.environ["LUMERIS_PG_URL"].strip() or None
    cfg = _user_settings()
    if cfg.get("postgres_url_protegida"):
        from . import segredo
        return segredo.abrir(cfg["postgres_url_protegida"]) or None
    return (cfg.get("postgres_url") or "").strip() or None
