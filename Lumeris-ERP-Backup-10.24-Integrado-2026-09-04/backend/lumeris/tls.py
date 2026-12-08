"""HTTPS para o acesso pela rede (Wi-Fi): certificado próprio deste computador, gerado na primeira vez.

O certificado é criado pelo Windows (PowerShell/.NET, sem instalar nada) para "localhost" e os IPs da rede, vale ~2 anos
e é refeito sozinho se o IP do computador mudar ou se estiver perto de vencer. Como não é de uma autoridade, o navegador
de cada aparelho avisa na primeira vez: a pessoa confere a "digital" (SHA-256) mostrada aqui e na janela preta e continua.
Mesmo assim, tudo o que passa pelo Wi-Fi (senha, cookie, dados) vai cifrado.
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import json
import shutil
import ssl
import subprocess
import sys
from pathlib import Path

from . import config

DIAS_RENOVAR = 30

_PS = r"""
$ErrorActionPreference='Stop'
$X='System.Security.Cryptography.X509Certificates'
$rsa=[System.Security.Cryptography.RSA]::Create(2048)
$req=New-Object "$X.CertificateRequest"('CN=Lumeris Financeiro (rede local)',$rsa,[System.Security.Cryptography.HashAlgorithmName]::SHA256,[System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
$san=New-Object "$X.SubjectAlternativeNameBuilder"
$san.AddDnsName('localhost')
foreach($ip in ($env:LUM_IPS -split ',')){ if($ip){ $san.AddIpAddress([System.Net.IPAddress]::Parse($ip)) } }
$req.CertificateExtensions.Add($san.Build())
$req.CertificateExtensions.Add((New-Object "$X.X509BasicConstraintsExtension"($false,$false,0,$true)))
# sem Key Usage: num certificado que assina a si mesmo, KU sem "keyCertSign" faz o OpenSSL não reconhecê-lo como emissor
$oids=New-Object System.Security.Cryptography.OidCollection
[void]$oids.Add((New-Object System.Security.Cryptography.Oid('1.3.6.1.5.5.7.3.1')))
$req.CertificateExtensions.Add((New-Object "$X.X509EnhancedKeyUsageExtension"($oids,$false)))
$ski=New-Object "$X.X509SubjectKeyIdentifierExtension"($req.PublicKey,$false)
$req.CertificateExtensions.Add($ski)
$aki=('System.Security.Cryptography.X509Certificates.X509AuthorityKeyIdentifierExtension' -as [type])
if($aki){ $req.CertificateExtensions.Add($aki::CreateFromSubjectKeyIdentifier($ski)) }
$c=$req.CreateSelfSigned([DateTimeOffset]::Now.AddDays(-1),[DateTimeOffset]::Now.AddDays(800))
$p=$rsa.ExportParameters($true)
function B($x){ [Convert]::ToBase64String($x) }
@{cert=(B $c.RawData); n=(B $p.Modulus); e=(B $p.Exponent); d=(B $p.D); p=(B $p.P); q=(B $p.Q); dp=(B $p.DP); dq=(B $p.DQ); qi=(B $p.InverseQ); ate=$c.NotAfter.ToString('yyyy-MM-dd')} | ConvertTo-Json -Compress
"""


def pasta() -> Path:
    p = config.db_path().parent / "rede"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _len(n: int) -> bytes:
    if n < 128:
        return bytes([n])
    b = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(b)]) + b


def _int(b: bytes) -> bytes:
    b = b.lstrip(b"\0") or b"\0"
    if b[0] & 0x80:
        b = b"\0" + b
    return b"\x02" + _len(len(b)) + b


def _pem(rotulo: str, der: bytes) -> str:
    t = base64.b64encode(der).decode("ascii")
    return f"-----BEGIN {rotulo}-----\n" + "\n".join(t[i:i + 64] for i in range(0, len(t), 64)) + f"\n-----END {rotulo}-----\n"


def _chave_pkcs1(k: dict) -> bytes:
    """RSAPrivateKey (PKCS#1) em DER a partir dos parâmetros exportados pelo .NET."""
    corpo = _int(b"\0") + b"".join(_int(base64.b64decode(k[c])) for c in ("n", "e", "d", "p", "q", "dp", "dq", "qi"))
    return b"\x30" + _len(len(corpo)) + corpo


def _shell():
    return shutil.which("pwsh") or shutil.which("powershell") or "powershell"


def gerar(ips) -> dict:
    if sys.platform != "win32":
        raise RuntimeError("O certificado do acesso pela rede é gerado pelo Windows.")
    env = {**__import__("os").environ, "LUM_IPS": ",".join(ips)}
    r = subprocess.run([_shell(), "-NoProfile", "-NonInteractive", "-Command", _PS], capture_output=True, text=True, env=env,
                       timeout=90, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if r.returncode != 0:
        raise RuntimeError("Não foi possível gerar o certificado do acesso pela rede: " + (r.stderr or r.stdout).strip()[:300])
    k = json.loads(r.stdout.strip().splitlines()[-1])
    der = base64.b64decode(k["cert"])
    d = pasta()
    (d / "chave.pem").write_text(_pem("RSA PRIVATE KEY", _chave_pkcs1(k)), encoding="ascii")
    (d / "certificado.pem").write_text(_pem("CERTIFICATE", der), encoding="ascii")
    meta = {"ips": sorted(ips), "ate": k["ate"], "digital": digital_de(der), "gerado": dt.date.today().isoformat()}
    (d / "certificado.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return meta


def digital_de(der: bytes) -> str:
    h = hashlib.sha256(der).hexdigest().upper()
    return ":".join(h[i:i + 2] for i in range(0, len(h), 2))


def estado() -> dict | None:
    f = pasta() / "certificado.json"
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else None
    except ValueError:
        return None


def garantir(ips) -> dict:
    """Usa o certificado atual se ele cobre os IPs de agora e não está perto de vencer; senão, gera outro."""
    m, d = estado(), pasta()
    ok = (m and (d / "certificado.pem").exists() and (d / "chave.pem").exists() and set(ips) <= set(m.get("ips") or [])
          and dt.date.fromisoformat(m["ate"]) - dt.date.today() > dt.timedelta(days=DIAS_RENOVAR))
    return m if ok else gerar(ips)


def contexto() -> ssl.SSLContext:
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    d = pasta()
    ctx.load_cert_chain(str(d / "certificado.pem"), str(d / "chave.pem"))
    return ctx
