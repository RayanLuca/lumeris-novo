"""QR Code (ISO/IEC 18004) sem biblioteca externa — modo byte, correção de erro nível M, versões 1 a 10 (até ~213
caracteres; um link do WhatsApp usa a versão 2 ou 3). Segue o algoritmo de referência de Project Nayuki (MIT).
gerar(texto) -> matriz (lista de listas de bool, True = módulo escuro), sem a margem branca."""
from __future__ import annotations

_ECC_POR_BLOCO_M = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]
_BLOCOS_M = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]
_ECL_M = 0                       # bits do nível M no formato


def _modulos_dados(ver):
    r = (16 * ver + 128) * ver + 64
    if ver >= 2:
        na = ver // 7 + 2
        r -= (25 * na - 10) * na - 55
        if ver >= 7:
            r -= 36
    return r


def _cw_dados(ver):
    return _modulos_dados(ver) // 8 - _ECC_POR_BLOCO_M[ver] * _BLOCOS_M[ver]


def _mul(x, y):
    z = 0
    for i in reversed(range(8)):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        z ^= ((y >> i) & 1) * x
    return z


def _rs_divisor(grau):
    r = [0] * (grau - 1) + [1]
    raiz = 1
    for _ in range(grau):
        for j in range(grau):
            r[j] = _mul(r[j], raiz)
            if j + 1 < grau:
                r[j] ^= r[j + 1]
        raiz = _mul(raiz, 0x02)
    return r


def _rs_resto(dados, div):
    r = [0] * len(div)
    for b in dados:
        f = b ^ r.pop(0)
        r.append(0)
        for i, c in enumerate(div):
            r[i] ^= _mul(c, f)
    return r


def _alinhamentos(ver):
    if ver == 1:
        return []
    na = ver // 7 + 2
    passo = (ver * 4 + na * 2 + 1) // (na * 2 - 2) * 2
    lado = ver * 4 + 17
    r, pos = [], lado - 7
    for _ in range(na - 1):
        r.insert(0, pos)
        pos -= passo
    return [6] + r


def gerar(texto: str):
    dados = texto.encode("utf-8")
    ver = next((v for v in range(1, 11) if 4 + (8 if v < 10 else 16) + len(dados) * 8 <= _cw_dados(v) * 8), None)
    if ver is None:
        raise ValueError("Texto grande demais para o QR Code.")
    # ---- bits de dados
    bits = []

    def poe(val, n):
        bits.extend((val >> i) & 1 for i in reversed(range(n)))
    poe(0b0100, 4)
    poe(len(dados), 8 if ver < 10 else 16)
    for b in dados:
        poe(b, 8)
    cap = _cw_dados(ver) * 8
    poe(0, min(4, cap - len(bits)))
    poe(0, (8 - len(bits) % 8) % 8)
    pad = 0xEC
    while len(bits) < cap:
        poe(pad, 8)
        pad ^= 0xEC ^ 0x11
    cws = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    # ---- blocos + correção de erro, intercalados
    nb, ecl = _BLOCOS_M[ver], _ECC_POR_BLOCO_M[ver]
    brutos = _modulos_dados(ver) // 8
    curtos, tam_curto = nb - brutos % nb, brutos // nb
    div, blocos, k = _rs_divisor(ecl), [], 0
    for i in range(nb):
        d = cws[k:k + tam_curto - ecl + (0 if i < curtos else 1)]
        k += len(d)
        e = _rs_resto(d, div)
        if i < curtos:
            d = d + [0]
        blocos.append(d + e)
    final = []
    for i in range(len(blocos[0])):
        for j, b in enumerate(blocos):
            if i != tam_curto - ecl or j >= curtos:
                final.append(b[i])
    # ---- matriz: padrões fixos
    n = ver * 4 + 17
    mod = [[False] * n for _ in range(n)]
    fixo = [[False] * n for _ in range(n)]

    def fx(x, y, v):
        mod[y][x], fixo[y][x] = bool(v), True
    for i in range(n):
        fx(6, i, i % 2 == 0)
        fx(i, 6, i % 2 == 0)
    for cx, cy in ((3, 3), (n - 4, 3), (3, n - 4)):
        for dy in range(-4, 5):
            for dx in range(-4, 5):
                x, y = cx + dx, cy + dy
                if 0 <= x < n and 0 <= y < n:
                    dist = max(abs(dx), abs(dy))
                    fx(x, y, dist not in (2, 4))
    al = _alinhamentos(ver)
    for i, a in enumerate(al):
        for j, b in enumerate(al):
            if (i == 0 and j == 0) or (i == 0 and j == len(al) - 1) or (i == len(al) - 1 and j == 0):
                continue
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    fx(a + dx, b + dy, max(abs(dx), abs(dy)) != 1)

    def formato(mascara):
        d = _ECL_M << 3 | mascara
        r = d
        for _ in range(10):
            r = (r << 1) ^ ((r >> 9) * 0x537)
        b = (d << 10 | r) ^ 0x5412
        bit = lambda i: (b >> i) & 1            # noqa: E731
        for i in range(6):
            fx(8, i, bit(i))
        fx(8, 7, bit(6))
        fx(8, 8, bit(7))
        fx(7, 8, bit(8))
        for i in range(9, 15):
            fx(14 - i, 8, bit(i))
        for i in range(8):
            fx(n - 1 - i, 8, bit(i))
        for i in range(8, 15):
            fx(8, n - 15 + i, bit(i))
        fx(8, n - 8, 1)
    formato(0)                                  # reserva as posições do formato
    if ver >= 7:
        r = ver
        for _ in range(12):
            r = (r << 1) ^ ((r >> 11) * 0x1F25)
        b = ver << 12 | r
        for i in range(18):
            v = (b >> i) & 1
            a, c = n - 11 + i % 3, i // 3
            fx(a, c, v)
            fx(c, a, v)
    # ---- dados em zigue-zague
    i, direita = 0, n - 1
    while direita >= 1:
        if direita == 6:
            direita = 5
        for vert in range(n):
            for j in range(2):
                x = direita - j
                subindo = ((direita + 1) & 2) == 0
                y = n - 1 - vert if subindo else vert
                if not fixo[y][x] and i < len(final) * 8:
                    mod[y][x] = bool((final[i >> 3] >> (7 - (i & 7))) & 1)
                    i += 1
        direita -= 2
    # ---- máscara (escolhe a de menor penalidade)
    mascaras = [lambda x, y: (x + y) % 2 == 0, lambda x, y: y % 2 == 0, lambda x, y: x % 3 == 0,
                lambda x, y: (x + y) % 3 == 0, lambda x, y: (x // 3 + y // 2) % 2 == 0,
                lambda x, y: x * y % 2 + x * y % 3 == 0, lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0,
                lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0]
    base = [linha[:] for linha in mod]
    melhor, escolha = None, None
    for mk, f in enumerate(mascaras):
        for y in range(n):
            for x in range(n):
                mod[y][x] = base[y][x] ^ (not fixo[y][x] and f(x, y))
        formato(mk)
        p = _penalidade(mod)
        if melhor is None or p < melhor:
            melhor, escolha = p, ([linha[:] for linha in mod])
    return escolha


def _penalidade(m):
    n, p = len(m), 0
    for linhas in (m, [list(c) for c in zip(*m)]):
        for lin in linhas:
            corrida = 1
            for k in range(1, n):
                if lin[k] == lin[k - 1]:
                    corrida += 1
                else:
                    p += corrida - 2 if corrida >= 5 else 0
                    corrida = 1
            p += corrida - 2 if corrida >= 5 else 0
            s = "".join("1" if v else "0" for v in lin)
            p += 40 * (s.count("10111010000") + s.count("00001011101"))
    for y in range(n - 1):
        for x in range(n - 1):
            if m[y][x] == m[y][x + 1] == m[y + 1][x] == m[y + 1][x + 1]:
                p += 3
    escuros = sum(map(sum, m))
    p += (abs(escuros * 20 - n * n * 10) // (n * n)) * 10
    return p
