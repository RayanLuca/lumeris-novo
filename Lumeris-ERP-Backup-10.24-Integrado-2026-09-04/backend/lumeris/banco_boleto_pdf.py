"""PDF do boleto Itaú com Pix (7/12/2026): recibo do pagador em cima, ficha de compensação embaixo (padrão FEBRABAN),
código de barras Intercalado 2 de 5 e QR Code Pix com o copia e cola. Os números (linha digitável, código de barras,
Pix) são os que o Itaú devolveu ao registrar o boleto: o sistema só desenha."""
from __future__ import annotations

import json

from . import qrcode_mini
from .danfe import A4
from .pdfdoc import PaginaRica, montar

_I25 = {"0": "00110", "1": "10001", "2": "01001", "3": "11000", "4": "00101",
        "5": "10100", "6": "01100", "7": "00011", "8": "10010", "9": "01010"}


def larguras_i25(codigo: str) -> str:
    """Barras e espaços alternados (1 = fino, 3 = largo) do Intercalado 2 de 5: início 0000, pares de dígitos, fim 100."""
    if len(codigo) % 2 or not codigo.isdigit():
        raise ValueError("Código de barras inválido.")
    out = "1111"
    for k in range(0, len(codigo), 2):
        a, b = _I25[codigo[k]], _I25[codigo[k + 1]]
        out += "".join(("3" if a[i] == "1" else "1") + ("3" if b[i] == "1" else "1") for i in range(5))
    return out + "311"


def _brl(v) -> str:
    s = f"{float(v or 0):,.2f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def _data(iso) -> str:
    s = str(iso or "")[:10]
    return f"{s[8:10]}/{s[5:7]}/{s[:4]}" if len(s) == 10 else ""


def _doc(d) -> str:
    d = "".join(ch for ch in str(d or "") if ch.isdigit())
    if len(d) == 14:
        return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}"
    if len(d) == 11:
        return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}"
    return d


def _linha_fmt(ld) -> str:
    d = "".join(ch for ch in str(ld or "") if ch.isdigit())
    if len(d) != 47:
        return str(ld or "")
    return f"{d[:5]}.{d[5:10]} {d[10:15]}.{d[15:21]} {d[21:26]}.{d[26:32]} {d[32]} {d[33:]}"


def gerar(con, bid) -> bytes:
    from . import banco_itau
    b = banco_itau.boleto(con, bid)
    cfg = banco_itau.cobranca(con, b["conta_id"])
    conta = con.execute("SELECT empresa FROM contas_fin WHERE id=?", (b["conta_id"],)).fetchone()
    raw = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", (conta["empresa"] if conta else "",)).fetchone()
    emp = json.loads(raw["dados"]) if raw and raw["dados"] else {}
    benef = f'{emp.get("razao") or (conta["empresa"] if conta else "")} - CNPJ {_doc(emp.get("cnpj"))}'
    ag_cc = f'{cfg["agencia"]} / {cfg["conta"]}'
    pag = b["pagador"] or {}
    nosso = f'{cfg["carteira"]}/{b["nosso_numero"]}'
    ld = _linha_fmt(b.get("linha_digitavel"))

    p = PaginaRica(tamanho=A4)
    X, W = 30, A4[0] - 60

    def campo(x, y, w, h, rot, val, negrito=False, alinhar="e", tam=9):
        p.ret(x, y, w, h, linha=0.5)
        p.texto(x + 3, y + 7, rot, 5.5)
        p.texto(x + w - 3 if alinhar == "d" else x + 3, y + h - 4, val, tam, negrito, alinhar, maxw=w - 6)

    def cabecalho(y, titulo_dir):
        p.texto(X, y + 16, "Itaú", 16, True)
        p.linha(X + 52, y + 2, X + 52, y + 22, 1.2)
        p.texto(X + 58, y + 17, "341-7", 13, True)
        p.linha(X + 104, y + 2, X + 104, y + 22, 1.2)
        p.texto(X + W, y + 16, titulo_dir, 9 if titulo_dir == "Recibo do Pagador" else 10.5, True, "d")
        p.linha(X, y + 24, X + W, y + 24, 1.0)

    # ---------------- recibo do pagador
    y = 30
    cabecalho(y, "Recibo do Pagador")
    y += 26
    campo(X, y, W * 0.6, 24, "Beneficiário", benef)
    campo(X + W * 0.6, y, W * 0.2, 24, "Agência / Código do Beneficiário", ag_cc)
    campo(X + W * 0.8, y, W * 0.2, 24, "Vencimento", _data(b["vencimento"]), True, "d")
    y += 24
    campo(X, y, W * 0.6, 24, "Pagador", f'{pag.get("nome", "")} - {_doc(pag.get("doc"))}')
    campo(X + W * 0.6, y, W * 0.2, 24, "Nosso Número", nosso)
    campo(X + W * 0.8, y, W * 0.2, 24, "Valor do Documento", _brl(b["valor"]), True, "d")
    y += 24
    campo(X, y, W, 24, "Referente a", b.get("descricao") or "")
    y += 30
    p.texto(X + W, y, "Autenticação mecânica", 6, alinhar="d")

    # ---------------- Pix
    y += 14
    if b.get("pix_emv"):
        try:
            matriz = qrcode_mini.gerar(b["pix_emv"])
            p.qr(X, y, 92, matriz)
            esq = X + 104
        except Exception:                               # noqa: BLE001 — texto grande demais p/ o QR simples: fica o copia e cola
            esq = X
        p.texto(esq, y + 12, "Pague com Pix: aponte a câmera do app do banco para o QR Code", 9, True)
        p.texto(esq, y + 26, "ou use o Pix Copia e Cola abaixo. O pagamento por Pix quita este boleto.", 7.5)
        emv, linha_y = b["pix_emv"], y + 42
        while emv and linha_y < y + 92:
            corte = 82
            p.texto(esq, linha_y, emv[:corte], 6.5)
            emv, linha_y = emv[corte:], linha_y + 9
        y += 100
    # linha de corte
    for k in range(int(W // 6)):
        p.linha(X + k * 6, y, X + k * 6 + 3, y, 0.4)
    p.texto(X + W, y - 3, "Corte na linha pontilhada", 5.5, alinhar="d")

    # ---------------- ficha de compensação
    y += 14
    cabecalho(y, ld or "Linha digitável indisponível")
    y += 26
    col = W * 0.74
    campo(X, y, col, 24, "Local de pagamento", "Pagável em qualquer banco ou por Pix até o vencimento")
    campo(X + col, y, W - col, 24, "Vencimento", _data(b["vencimento"]), True, "d")
    y += 24
    campo(X, y, col, 24, "Beneficiário", benef)
    campo(X + col, y, W - col, 24, "Agência / Código do Beneficiário", ag_cc, alinhar="d")
    y += 24
    w5 = col / 5
    campo(X, y, w5, 24, "Data do documento", _data(b["emissao"]), tam=8)
    campo(X + w5, y, w5, 24, "Nº do documento", f'{b["origem"][:3].upper()}{b["ref"]}-{b["n"]}', tam=8)
    campo(X + 2 * w5, y, w5, 24, "Espécie doc.", "DS" if cfg["especie"] == "08" else ("DM" if cfg["especie"] == "01" else "DV"), tam=8)
    campo(X + 3 * w5, y, w5, 24, "Aceite", "N", tam=8)
    campo(X + 4 * w5, y, w5, 24, "Data processamento", _data(b["emissao"]), tam=8)
    campo(X + col, y, W - col, 24, "Nosso Número", nosso, alinhar="d")
    y += 24
    campo(X, y, w5, 24, "Uso do banco", "", tam=8)
    campo(X + w5, y, w5, 24, "Carteira", cfg["carteira"], tam=8)
    campo(X + 2 * w5, y, w5, 24, "Espécie", "R$", tam=8)
    campo(X + 3 * w5, y, w5, 24, "Quantidade", "", tam=8)
    campo(X + 4 * w5, y, w5, 24, "Valor", "", tam=8)
    campo(X + col, y, W - col, 24, "(=) Valor do Documento", _brl(b["valor"]), True, "d")
    y += 24
    instr = []
    if cfg.get("multa_pct"):
        instr.append(f'Após o vencimento, multa de {str(cfg["multa_pct"]).replace(".", ",")}%.')
    if cfg.get("juros_mes_pct"):
        instr.append(f'Juros de {str(cfg["juros_mes_pct"]).replace(".", ",")}% ao mês após o vencimento.')
    instr.append("Não receber valor diferente do documento.")
    p.ret(X, y, col, 72, linha=0.5)
    p.texto(X + 3, y + 7, "Instruções (texto de responsabilidade do beneficiário)", 5.5)
    for k, t in enumerate(instr):
        p.texto(X + 3, y + 20 + k * 11, t, 8, maxw=col - 6)
    for k, rot in enumerate(("(-) Desconto / Abatimento", "(+) Mora / Multa", "(=) Valor Cobrado")):
        campo(X + col, y + k * 24, W - col, 24, rot, "")
    y += 72
    p.ret(X, y, W, 40, linha=0.5)
    p.texto(X + 3, y + 7, "Pagador", 5.5)
    p.texto(X + 40, y + 9, f'{pag.get("nome", "")} - {_doc(pag.get("doc"))}', 8.5, True, maxw=W - 50)
    p.texto(X + 40, y + 20, f'{pag.get("logradouro", "")} - {pag.get("bairro", "")}', 8, maxw=W - 50)
    cep = pag.get("cep") or ""
    p.texto(X + 40, y + 31, f'{cep[:5]}-{cep[5:]} - {pag.get("cidade", "")} - {pag.get("uf", "")}', 8)
    y += 40
    p.texto(X + W, y + 9, "Ficha de Compensação - Autenticação mecânica", 6, alinhar="d")
    if b.get("codigo_barras") and len(str(b["codigo_barras"])) == 44:
        p.barras(X, y + 14, 36, larguras_i25(str(b["codigo_barras"])), 0.72)
    return montar([p], titulo=f'Boleto {b["nosso_numero"]}')
