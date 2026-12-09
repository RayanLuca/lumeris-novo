"""Código de 6 números do app autenticador (TOTP, RFC 6238) para o segundo fator do administrador (27/11/2026).

Funciona com Google Authenticator, Microsoft Authenticator e parecidos: o app e o servidor guardam o mesmo segredo e calculam
o código pela hora (passos de 30 segundos). Aceita o passo atual e um antes/depois (relógio do celular um pouco fora) e nunca
aceita o mesmo passo duas vezes (quem viu o código na tela não consegue reaproveitá-lo).
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

PASSO = 30
DIGITOS = 6


def novo_segredo() -> str:
    """160 bits sorteados pelo gerador seguro, em base32 (o formato que os apps leem)."""
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def _chave(segredo: str) -> bytes:
    s = "".join(str(segredo or "").split()).upper()
    return base64.b32decode(s + "=" * (-len(s) % 8))


def codigo(segredo: str, passo: int, digitos: int = DIGITOS) -> str:
    h = hmac.new(_chave(segredo), struct.pack(">Q", int(passo)), hashlib.sha1).digest()
    o = h[-1] & 0x0F
    n = (struct.unpack(">I", h[o:o + 4])[0] & 0x7FFFFFFF) % (10 ** digitos)
    return str(n).zfill(digitos)


def passo_atual(agora: float | None = None) -> int:
    return int((time.time() if agora is None else agora) // PASSO)


def conferir(segredo: str, digitado, ultimo_passo: int | None = None, agora: float | None = None, janela: int = 1) -> int | None:
    """Devolve o passo aceito (guardar para não aceitar de novo) ou None."""
    c = "".join(ch for ch in str(digitado or "") if ch.isdigit())
    if len(c) != DIGITOS:
        return None
    atual = passo_atual(agora)
    aceito = None
    for p in range(atual - janela, atual + janela + 1):
        if ultimo_passo is not None and p <= int(ultimo_passo):
            continue
        if hmac.compare_digest(codigo(segredo, p), c):
            aceito = p                      # não para no primeiro: tempo de resposta igual para acerto e erro
    return aceito


def uri(segredo: str, conta: str, emissor: str = "Lumeris") -> str:
    """Endereço que vai no QR Code para o app cadastrar a conta."""
    return (f"otpauth://totp/{quote(emissor)}:{quote(conta)}?secret={segredo}&issuer={quote(emissor)}"
            f"&algorithm=SHA1&digits={DIGITOS}&period={PASSO}")
