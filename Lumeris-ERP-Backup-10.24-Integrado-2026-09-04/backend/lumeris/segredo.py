"""Guarda segredos (senha do certificado A1, tokens de API) cifrados pelo Windows (DPAPI, do usuário logado).
O texto cifrado só abre neste computador e neste usuário do Windows; no banco nunca fica a senha em texto."""
from __future__ import annotations

import base64
import ctypes
import os
import sys


class _Blob(ctypes.Structure):
    _fields_ = [("cbData", ctypes.c_uint32), ("pbData", ctypes.POINTER(ctypes.c_char))]


def disponivel() -> bool:
    return sys.platform == "win32"


def _blob(b: bytes):
    buf = ctypes.create_string_buffer(b, len(b))
    return _Blob(len(b), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), buf


def proteger(texto: str) -> str:
    if not texto:
        return ""
    if not disponivel():
        raise ValueError("Guardar senhas cifradas só funciona no Windows.")
    entrada, _buf = _blob(texto.encode("utf-8"))
    saida = _Blob()
    if not ctypes.windll.crypt32.CryptProtectData(ctypes.byref(entrada), "Lumeris", None, None, None, 0, ctypes.byref(saida)):
        raise ValueError("O Windows não conseguiu cifrar o segredo.")
    try:
        return base64.b64encode(ctypes.string_at(saida.pbData, saida.cbData)).decode("ascii")
    finally:
        ctypes.windll.kernel32.LocalFree(saida.pbData)


def abrir(cifrado: str) -> str:
    if not cifrado:
        return ""
    if not disponivel():
        raise ValueError("Segredo cifrado no Windows: abra no mesmo computador.")
    dados = base64.b64decode(cifrado)
    entrada, _buf = _blob(dados)
    saida = _Blob()
    if not ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(entrada), None, None, None, None, 0, ctypes.byref(saida)):
        raise ValueError("Não foi possível abrir o segredo (foi cifrado em outro computador ou usuário).")
    try:
        return ctypes.string_at(saida.pbData, saida.cbData).decode("utf-8")
    finally:
        ctypes.windll.kernel32.LocalFree(saida.pbData)


def ler_certificado(caminho: str, senha: str) -> dict:
    """Abre o .pfx com a senha (recurso nativo do Windows) e devolve titular, CNPJ e validade.
    A senha vai por variável de ambiente do processo filho, não pela linha de comando."""
    import json
    import subprocess
    if not disponivel():
        raise ValueError("A leitura do certificado usa o Windows.")
    script = ("$ErrorActionPreference='Stop';"
              "$c=New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($env:LUM_PFX,$env:LUM_PFX_SENHA,'EphemeralKeySet');"
              "@{titular=$c.Subject; emissor=$c.Issuer; valido_de=$c.NotBefore.ToString('yyyy-MM-dd');"
              "valido_ate=$c.NotAfter.ToString('yyyy-MM-dd'); serie=$c.SerialNumber; tem_chave=$c.HasPrivateKey} | ConvertTo-Json -Compress")
    env = {**os.environ, "LUM_PFX": caminho, "LUM_PFX_SENHA": senha}
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], capture_output=True, text=True,
                       env=env, timeout=40, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode != 0 or not r.stdout.strip():
        erro = (r.stderr or "").lower()
        if "senha" in erro or "password" in erro or "network password" in erro:
            raise ValueError("Senha do certificado incorreta.")
        raise ValueError("Não consegui abrir o certificado. Confira se é o arquivo .pfx (A1) e a senha.")
    return json.loads(r.stdout.strip().splitlines()[-1])
