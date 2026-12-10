"""Lumeris Financeiro – ponto de entrada. Execute com INICIAR.bat."""
import sys
import threading
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# bibliotecas embutidas (funciona sem internet e sem instalar nada além do Python)
sys.path.insert(0, str(ROOT / "vendor"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

LOG_MAX = 5 * 1024 * 1024


def _registro_em_arquivo():
    """Sem janela (servidor: pythonw pelo Agendador de Tarefas, 27/11/2026), as mensagens da janela preta vão para
    dados/logs/lumeris.log (o anterior fica em lumeris.1.log ao passar de 5 MB). Com janela, nada muda."""
    if sys.stdout is not None and sys.stderr is not None:
        return None
    try:
        from lumeris import config as _cfg
        pasta = _cfg.db_path().parent / "logs"
        pasta.mkdir(parents=True, exist_ok=True)
        arq = pasta / "lumeris.log"
        if arq.exists() and arq.stat().st_size > LOG_MAX:
            arq.replace(pasta / "lumeris.1.log")
        f = open(arq, "a", encoding="utf-8", errors="replace", buffering=1)
        sys.stdout = sys.stderr = f
        return arq
    except Exception:
        return None


for _f in (sys.stdout, sys.stderr):
    try:
        _f.reconfigure(errors="replace")
    except Exception:
        pass
_LOG = _registro_em_arquivo()

if sys.version_info < (3, 9):
    print("É preciso Python 3.9 ou mais novo. Baixe em https://www.python.org/downloads/")
    sys.exit(1)

from lumeris import config, db, server  # noqa: E402


def ja_rodando(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/ping", timeout=1.5) as r:
            return b"lumeris-financeiro" in r.read()
    except Exception:
        return False


def _refazer_entregas(atraso=30):
    """PDFs de entrega técnica gerados num visual anterior são refeitos no atual, em segundo plano (30/11/2026)."""
    import time
    time.sleep(atraso)                        # deixa o sistema abrir antes
    try:
        from lumeris import entrega_tecnica
        con = db.connect()
        try:
            n = entrega_tecnica.refazer_design_antigo(con)
        finally:
            con.close()
        if n:
            print(f"  Entregas técnicas refeitas no visual novo: {n}.")
    except Exception as e:
        print(f"  Entregas técnicas antigas não foram refeitas agora: {e}")


def _quieto(fn):
    """Tarefa de fundo que não pode derrubar o sistema (ex.: subir a calculadora oficial da Receita)."""
    try:
        r = fn()
        if r == "iniciada":
            print("  Calculadora oficial da Receita (IBS/CBS) iniciada em segundo plano.")
    except Exception as e:
        print(f"  Calculadora oficial da Receita não iniciou: {e}")


def _esperar_enter(msg="Pressione Enter para sair..."):
    try:
        input(msg)
    except (EOFError, RuntimeError, OSError):      # sem janela (servidor): não há teclado para esperar
        pass


def main():
    import datetime as _dt
    if _LOG:
        print(f"\n===== {_dt.datetime.now():%d/%m/%Y %H:%M:%S} · Lumeris iniciando (sem janela) =====")
    cfg = config.settings()
    if config.in_synced_folder(config.APP_DIR) and not cfg.get("caminho_banco"):
        # a cópia do Drive (espelho_drive) é para guardar, não para rodar: o Drive sincronizando o banco no meio de uma
        # gravação corrompe o arquivo, e dois computadores abertos ao mesmo tempo emitiriam notas em dobro
        print("Esta é a CÓPIA do sistema que fica no Drive. Para usar:")
        print("  1. copie a pasta 'lumeris-financeiro' inteira do Drive para este computador (ex.: Área de Trabalho);")
        print("  2. abra o INICIAR.bat da pasta copiada.")
        print("Use em UM computador por vez.")
        _esperar_enter()
        return
    port = int(cfg["porta"])
    url = f"http://localhost:{port}"
    if ja_rodando(port):
        print("O Lumeris Financeiro já está aberto. Abrindo o navegador...")
        if not _LOG:
            webbrowser.open(url)
        return
    con = db.connect()
    db.init_db(con)
    try:
        db.make_backup(con, "inicio")
    except Exception as e:
        print("Aviso: não foi possível criar a cópia de segurança:", e)
    con.close()

    try:
        httpd = server.make_server(port)
    except OSError:
        print(f"A porta {port} está ocupada por outro programa. Edite 'configuracao.json' e mude o valor de \"porta\".")
        _esperar_enter()
        return

    rede, rede_meta, rede_erro = None, None, None
    try:
        rede, rede_meta = server.make_server_rede()
    except Exception as e:                    # sem HTTPS não há acesso pela rede (nunca HTTP aberto no Wi-Fi)
        rede_erro = str(e)
    if rede:
        threading.Thread(target=rede.serve_forever, daemon=True).start()

    stop = threading.Event()
    server.start_backup_thread(stop)
    server.start_mes_thread(stop)             # virada do mês: abre Custos fixos / variáveis com o modelo
    from lumeris import banco_api             # extrato e saldo pela API do banco: 7h e de hora em hora (8h–18h), dia útil
    banco_api.iniciar_rotina(stop)
    server.start_fiscal_thread(stop)          # notas recebidas: consulta a SEFAZ sozinho (respeitando a regra de 1 hora)
    from lumeris import campo_app             # app de campo da entrega técnica: busca fotos/vídeos a cada 5 min (se ligado)
    campo_app.start_thread(stop)
    from lumeris import espelho_drive         # cópia do programa no Drive (o banco vai a cada backup)
    espelho_drive.iniciar()
    from lumeris import fiscal_tabelas        # calculadora oficial da Receita (conferente do IBS/CBS), se instalada
    threading.Thread(target=lambda: _quieto(fiscal_tabelas.iniciar), daemon=True).start()
    threading.Thread(target=_refazer_entregas, daemon=True).start()   # entregas antigas no visual novo (uma vez)
    print("=" * 62)
    print("  ERP LUMERIS ENGENHARIA está rodando")
    print(f"  Endereço: {url}")
    if config.modo_desenvolvimento():
        print("  MODO DESENVOLVIMENTO: administrador entra só com usuário e senha (sem o código do celular).")
        print("  Para entregar, rode LIGAR_SEGURANCA.bat")
    if server.EM_REDE["ativo"]:
        from lumeris import acesso
        for ip in acesso.ips_locais():
            print(f"  Pela rede (Wi-Fi, com senha): https://{ip}:{server.porta_rede()}")
        print("  Na 1ª vez o navegador do aparelho avisa sobre o certificado: confira a digital e continue.")
        print(f"  Digital do certificado: {rede_meta['digital'][:47]}…")
    elif rede_erro:
        print(f"  ATENÇÃO: acesso pela rede DESLIGADO (o HTTPS não subiu): {rede_erro}")
    print(f"  Banco de dados: {config.db_path()}")
    print(f"  Cópias de segurança: {config.backup_dir()}")
    print("  NÃO feche esta janela enquanto estiver usando o sistema.")
    print("  Para encerrar: feche esta janela (ou pressione Ctrl+C).")
    print("=" * 62)
    if cfg.get("abrir_navegador", True) and not _LOG:      # sem janela (servidor): ninguém olhando a tela
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        httpd.server_close()
        if rede:
            rede.shutdown()
            rede.server_close()
        try:
            con = db.connect()
            db.make_backup(con, "saida")
            con.close()
        except Exception:
            pass
        print("Encerrado. Até logo!")


if __name__ == "__main__":
    main()
