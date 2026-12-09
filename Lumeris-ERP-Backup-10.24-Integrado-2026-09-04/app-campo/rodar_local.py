"""Roda o app de campo neste computador: python rodar_local.py [porta] [--rede | --funnel]
--rede:   o celular na mesma rede Wi-Fi também abre (http, pelo endereço que aparece na tela).
--funnel: publica o app na internet pelo Tailscale Funnel (https://<computador>.<rede>.ts.net), para usar na rua.
          O app continua escutando só neste computador; o Funnel entrega a ele o que chega pelo link.
          O cookie de sessão passa a exigir HTTPS e o computador não entra em suspensão enquanto a janela estiver aberta.
          Fechar a janela desliga o app e o link.
No servidor de verdade quem roda é o painel (passenger_wsgi.py), atrás do HTTPS."""
import json
import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path
from socketserver import ThreadingMixIn
from wsgiref import simple_server
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

simple_server.ServerHandler.server_software = "campo"     # auditoria 02/12/2026 (B2): cabeçalho Server sem a versão do Python

from campo import application


class Servidor(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class Quieto(WSGIRequestHandler):
    server_version = "campo"           # auditoria 02/12/2026 (B2): sem a versão do Python no cabeçalho Server
    sys_version = ""

    def log_message(self, *a):
        pass


def ip_da_rede():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))          # não envia nada; só descobre a placa de rede usada
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return None


def tailscale():
    exe = shutil.which("tailscale")
    padrao = Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Tailscale" / "tailscale.exe"
    return exe or (str(padrao) if padrao.exists() else None)


def link_funnel(exe):
    """Endereço público deste computador no Tailscale (o nome muda se o computador for renomeado no painel)."""
    r = subprocess.run([exe, "status", "--json"], capture_output=True, text=True, encoding="utf-8", timeout=20)
    nome = (json.loads(r.stdout or "{}").get("Self") or {}).get("DNSName", "").rstrip(".")
    return f"https://{nome}" if nome else None


def nao_suspender():
    """Impede a suspensão automática enquanto este processo estiver vivo (fechar a tampa segue a regra do Windows)."""
    if os.name == "nt":
        import ctypes
        ES_CONTINUOUS, ES_SYSTEM_REQUIRED = 0x80000000, 0x00000001
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)


def ligar_funnel(porta):
    exe = tailscale()
    if not exe:
        sys.exit("Tailscale não encontrado neste computador.")
    os.environ["CAMPO_HTTPS"] = "1"
    link = link_funnel(exe)
    # Em primeiro plano: o link vive enquanto esta janela estiver aberta. Se o Funnel ainda não estiver liberado
    # no painel do Tailscale, o próprio comando mostra aqui o endereço para liberar.
    proc = subprocess.Popen([exe, "funnel", str(porta)])
    if link:
        Path(__file__).with_name("LINK DO APP.txt").write_text(link + "\n", encoding="utf-8")
    return link, proc


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    rede = "--rede" in sys.argv
    funnel = "--funnel" in sys.argv
    porta = int(args[0]) if args else 8790
    proc = None
    if funnel:
        link, proc = ligar_funnel(porta)
        nao_suspender()
        print(f"Link do app (celular, 4G ou Wi-Fi): {link or 'veja o endereço que o Tailscale mostrar abaixo'}")
        print('O link também fica no arquivo "LINK DO APP.txt" desta pasta.')
        print("O computador não entra em suspensão enquanto esta janela estiver aberta.")
        if link and "--sem-navegador" not in sys.argv:
            import webbrowser
            webbrowser.open(link)
    else:
        print(f"App de campo neste computador: http://127.0.0.1:{porta}")
        if rede and ip_da_rede():
            print(f"No celular (mesma rede Wi-Fi):  http://{ip_da_rede()}:{porta}")
    print("Para desligar, feche esta janela.")
    print()
    try:
        make_server("0.0.0.0" if rede and not funnel else "127.0.0.1", porta, application,
                    server_class=Servidor, handler_class=Quieto).serve_forever()
    finally:
        if proc:
            proc.terminate()
