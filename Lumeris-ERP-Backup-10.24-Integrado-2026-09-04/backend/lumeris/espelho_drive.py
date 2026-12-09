"""Cópia do sistema no Drive (18/11/2026): se o notebook quebrar, a pasta do Drive tem tudo para continuar de onde parou.

configuracao.json "pasta_sistema_drive" = pasta do Drive (restrita ao dono e ao adm). Lá fica <pasta>/lumeris-financeiro
com a mesma arrumação da pasta do notebook:
- o programa (backend, web, vendor, tests, frontend sem node_modules, INICIAR.bat, COMPILAR.bat, configuracao.json),
  atualizado ao abrir o sistema (espelho: o que saiu do notebook sai do Drive também);
- dados/lumeris.db = o último backup do banco (a cada backup automático, de 15 em 15 minutos) e backups/ com os
  mesmos backups da pasta local (os últimos "backups_a_manter");
- dados/fiscal/emitidas, recebidas e xsd (XML das notas e esquemas oficiais).
NUNCA vão para o Drive: certificados A1 (dados/fiscal/certificados), chave do HTTPS (dados/rede), senhas do acesso pela
rede (acesso_senhas.json) e qualquer .pfx/.pem/.key/.p12. Os segredos guardados no banco são cifrados pelo Windows
deste computador: noutro computador não abrem (lá se instala o certificado e as senhas de novo).
Testes e cópias isoladas (LUMERIS_BACKUP definido) nunca escrevem no Drive. Drive fora do ar: tenta na próxima vez."""
from __future__ import annotations

import os
import shutil
import threading
from pathlib import Path

from . import config

NOME = "lumeris-financeiro"
ARQUIVOS = ("INICIAR.bat", "COMPILAR.bat", "configuracao.json", "frontend/index.html", "frontend/package.json",
            "frontend/package-lock.json", "frontend/vite.config.js")
PASTAS = ("backend", "web", "vendor", "tests", "frontend/src", "frontend/public", "dados/fiscal/xsd", "dados/rh")
PASTAS_SO_ACRESCENTA = ("dados/fiscal/emitidas", "dados/fiscal/recebidas")       # nota fiscal nunca se apaga
PROIBIDOS_EXT = {".pfx", ".p12", ".pem", ".key", ".crt", ".cer"}
PROIBIDOS_NOME = {"acesso_senhas.json"}
PROIBIDAS_PASTAS = {"__pycache__", "node_modules", "certificados", "rede", ".git"}
_trava = threading.Lock()


def pasta() -> Path | None:
    """Pasta do Drive configurada e acessível; None = desligado (sem configuração, Drive fora do ar ou teste)."""
    if os.environ.get("LUMERIS_BACKUP") or os.environ.get("LUMERIS_DB"):
        return None
    p = config.settings().get("pasta_sistema_drive")
    if not p or not Path(p).is_dir():
        return None
    return Path(p) / NOME


def _pode(rel: Path) -> bool:
    return (rel.suffix.lower() not in PROIBIDOS_EXT and rel.name.lower() not in PROIBIDOS_NOME
            and not any(parte.lower() in PROIBIDAS_PASTAS for parte in rel.parts))


def _copiar(orig: Path, dest: Path) -> bool:
    """Copia só se mudou (tamanho ou data). Grava num temporário e troca: quem abrir no meio nunca vê arquivo pela metade."""
    st = orig.stat()
    if dest.exists():
        d = dest.stat()
        if d.st_size == st.st_size and int(d.st_mtime) >= int(st.st_mtime):
            return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".copiando")
    shutil.copy2(orig, tmp)
    os.replace(tmp, dest)
    return True


def _arvore(raiz: Path):
    for f in raiz.rglob("*"):
        if f.is_file():
            rel = f.relative_to(raiz)
            if _pode(rel):
                yield rel


def espelhar_programa() -> dict:
    """Atualiza o programa no Drive. Devolve {"copiados": n, "apagados": n} ou {"desligado": True}."""
    destino = pasta()
    if destino is None:
        return {"desligado": True}
    app = config.APP_DIR
    n_cop = n_apg = 0
    with _trava:
        for rel in ARQUIVOS:
            f = app / rel
            if f.is_file() and _pode(Path(rel)):
                n_cop += _copiar(f, destino / rel)
        for sub in PASTAS + PASTAS_SO_ACRESCENTA:
            orig = app / sub
            if not orig.is_dir():
                continue
            no_notebook = set()
            for rel in _arvore(orig):
                no_notebook.add(rel)
                n_cop += _copiar(orig / rel, destino / sub / rel)
            if sub in PASTAS and (destino / sub).is_dir():          # espelho: o que saiu do notebook sai do Drive
                for f in list((destino / sub).rglob("*")):
                    if f.is_file() and f.relative_to(destino / sub) not in no_notebook:
                        f.unlink()
                        n_apg += 1
    return {"copiados": n_cop, "apagados": n_apg}


def copiar_backup(arquivo: Path) -> bool:
    """Depois de cada backup do banco: vira dados/lumeris.db no Drive e entra em backups/ (mesma quantidade da local)."""
    destino = pasta()
    if destino is None or not arquivo.is_file():
        return False
    with _trava:
        _copiar(arquivo, destino / "backups" / arquivo.name)
        dest_db = destino / "dados" / "lumeris.db"
        dest_db.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest_db.with_name("lumeris.db.copiando")
        shutil.copy2(arquivo, tmp)
        os.replace(tmp, dest_db)
        keep = int(config.settings().get("backups_a_manter", 40))
        antigos = sorted((destino / "backups").glob("lumeris_*.db"))
        for old in antigos[:-keep] if keep > 0 else []:
            try:
                old.unlink()
            except OSError:
                pass
    return True


def iniciar(atraso=20):
    """Ao abrir o sistema: atualiza o programa no Drive em segundo plano (não atrasa a abertura)."""
    def rodar():
        try:
            r = espelhar_programa()
            if not r.get("desligado"):
                print(f"  Cópia no Drive atualizada ({r['copiados']} arquivo(s) novo(s), {r['apagados']} removido(s)).", flush=True)
        except OSError as e:
            print(f"  Aviso: não consegui atualizar a cópia do sistema no Drive ({e}). Tento de novo na próxima abertura.", flush=True)
    t = threading.Timer(atraso, rodar)
    t.daemon = True
    t.start()
    return t
