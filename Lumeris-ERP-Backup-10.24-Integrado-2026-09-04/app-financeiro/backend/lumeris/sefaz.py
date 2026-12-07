"""Ligação direta com a SEFAZ (sem intermediário), usando o certificado A1 de cada empresa.

1) Distribuição DF-e (Ambiente Nacional, NFeDistribuicaoDFe): baixa os documentos de interesse do CNPJ pela sequência
   NSU — resumos (resNFe), XML completos (procNFe) e eventos (cancelamento etc.). Regra da SEFAZ: sem documento novo
   (cStat 137) ou já no último NSU, só consultar de novo depois de 1 hora; desrespeitar = 656 (consumo indevido, bloqueio).
2) Manifestação do destinatário (RecepcaoEvento do Ambiente Nacional): ciência (210210), confirmação (210200),
   desconhecimento (210220) e operação não realizada (210240). A ciência libera o XML completo na próxima distribuição.
3) Status do serviço da SEFAZ-SP: teste de certificado e conexão (não gasta a cota da distribuição).

A comunicação (assinatura XMLDSig e mTLS) é feita pelo .NET do Windows em sefaz_cliente.ps1.
"""
from __future__ import annotations

import base64
import datetime as dt
import gzip
import json
import os
import re
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

from . import db, segredo
from .util import num

NS = "http://www.portalfiscal.inf.br/nfe"
URL = {
    "dist": {"producao": "https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx",
             "homologacao": "https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx"},
    "evento": {"producao": "https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx",
               "homologacao": "https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx"},
    "status_sp": {"producao": "https://nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx",
                  "homologacao": "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx"},
    # emissão de NF-e (modelo 55) na SEFAZ-SP
    "autorizacao": {"producao": "https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx",
                    "homologacao": "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx"},
    "ret_autorizacao": {"producao": "https://nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx",
                        "homologacao": "https://homologacao.nfe.fazenda.sp.gov.br/ws/nferetautorizacao4.asmx"},
    "consulta": {"producao": "https://nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx",
                 "homologacao": "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx"},
    "evento_sp": {"producao": "https://nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx",
                  "homologacao": "https://homologacao.nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx"},
    "inutilizacao": {"producao": "https://nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx",
                     "homologacao": "https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx"},
    # contingência SVC-AN (SEFAZ Virtual do Ambiente Nacional, a de SP): tpEmis = 6, só autorização/consulta/eventos
    "autorizacao_svc": {"producao": "https://www.svc.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx",
                        "homologacao": "https://hom.svc.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx"},
    "ret_autorizacao_svc": {"producao": "https://www.svc.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx",
                            "homologacao": "https://hom.svc.fazenda.gov.br/NFeRetAutorizacao4/NFeRetAutorizacao4.asmx"},
    "consulta_svc": {"producao": "https://www.svc.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx",
                     "homologacao": "https://hom.svc.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx"},
}
ACTION = {"dist": "http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse",
          "evento": "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento",
          "status_sp": "http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4/nfeStatusServicoNF",
          "autorizacao": "http://www.portalfiscal.inf.br/nfe/wsdl/NFeAutorizacao4/nfeAutorizacaoLote",
          "ret_autorizacao": "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRetAutorizacao4/nfeRetAutorizacaoLote",
          "consulta": "http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4/nfeConsultaNF",
          "evento_sp": "http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento",
          "inutilizacao": "http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4/nfeInutilizacaoNF"}
for _s in ("autorizacao", "ret_autorizacao", "consulta"):
    ACTION[_s + "_svc"] = ACTION[_s]
ENVELOPE = {
    "dist": '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>'
            '<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg>@@DOC@@</nfeDadosMsg>'
            '</nfeDistDFeInteresse></soap12:Body></soap12:Envelope>',
    "evento": '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>'
              '<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4">@@DOC@@</nfeDadosMsg></soap12:Body></soap12:Envelope>',
    "status_sp": '<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>'
                 '<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4">@@DOC@@</nfeDadosMsg></soap12:Body></soap12:Envelope>',
}
for _s, _w in (("autorizacao", "NFeAutorizacao4"), ("ret_autorizacao", "NFeRetAutorizacao4"), ("consulta", "NFeConsultaProtocolo4"),
               ("evento_sp", "NFeRecepcaoEvento4"), ("inutilizacao", "NFeInutilizacao4"), ("autorizacao_svc", "NFeAutorizacao4"),
               ("ret_autorizacao_svc", "NFeRetAutorizacao4"), ("consulta_svc", "NFeConsultaProtocolo4")):
    ENVELOPE[_s] = ('<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>'
                    f'<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/{_w}">@@DOC@@</nfeDadosMsg></soap12:Body></soap12:Envelope>')
EVENTOS = {"ciencia": ("210210", "Ciencia da Operacao"), "confirmada": ("210200", "Confirmacao da Operacao"),
           "desconhecida": ("210220", "Desconhecimento da Operacao"), "nao_realizada": ("210240", "Operacao nao Realizada")}
UF_SP = "35"
ESPERA = dt.timedelta(hours=1)
SCRIPT = Path(__file__).with_name("sefaz_cliente.ps1")


def _agora():
    return dt.datetime.now()


def _tp_amb(ambiente):
    return "1" if ambiente == "producao" else "2"


# ------------------------------------------------------------------ comunicação
def _shell():
    return shutil.which("pwsh") or shutil.which("powershell") or "powershell"


def chamar(cert_arquivo, senha, servico, ambiente, documento, assinar=None, executar=None, alg=None, devolver_assinado=False):
    """Envia o documento à SEFAZ (assinando a tag pedida) e devolve o XML da resposta. `executar` permite simular nos testes.
    devolver_assinado=True devolve (resposta, documento assinado) — o assinado é o que vai no XML final da nota."""
    url, action, envelope = URL[servico][ambiente], ACTION[servico], ENVELOPE[servico]
    if executar:
        resp = executar(servico, ambiente, documento, assinar)
        return (resp, documento) if devolver_assinado else resp
    with tempfile.TemporaryDirectory() as tmp:
        fd, fe, fs = Path(tmp, "doc.xml"), Path(tmp, "env.xml"), Path(tmp, "assinado.xml")
        fd.write_text(documento, encoding="utf-8")
        fe.write_text(envelope, encoding="utf-8")
        corpo = _rodar({"LUM_PFX": cert_arquivo, "LUM_PFX_SENHA": senha, "LUM_DOC": str(fd), "LUM_ENVELOPE": str(fe),
                        "LUM_ASSINAR": assinar or "", "LUM_URL": url, "LUM_ACTION": action, "LUM_ALG": alg or "",
                        "LUM_SAIDA_DOC": str(fs) if devolver_assinado else ""}, "A SEFAZ")
        assinado = fs.read_text(encoding="utf-8") if devolver_assinado and fs.exists() else documento
    return (corpo, assinado) if devolver_assinado else corpo


def assinar_documento(cert_arquivo, senha, documento, tag, alg=None):
    """Só assina (sem enviar): devolve o XML com a assinatura na tag pedida."""
    with tempfile.TemporaryDirectory() as tmp:
        fd = Path(tmp, "doc.xml")
        fd.write_text(documento, encoding="utf-8")
        return _rodar({"LUM_PFX": cert_arquivo, "LUM_PFX_SENHA": senha, "LUM_DOC": str(fd), "LUM_ASSINAR": tag, "LUM_URL": "",
                       "LUM_ALG": alg or ""}, "A assinatura")


def chamar_rest(cert_arquivo, senha, metodo, url, corpo_json=None, cabecalhos=None, form=False, tls_sistema=False):
    """API REST com o certificado (mTLS). Devolve (código HTTP, corpo). `form`: corpo já em x-www-form-urlencoded
    (token OAuth dos bancos); `cabecalhos`: dict (Authorization, x-conta-corrente…)."""
    with tempfile.TemporaryDirectory() as tmp:
        fc, fh = Path(tmp, "corpo.json"), Path(tmp, "cab.json")
        fc.write_text(corpo_json or "", encoding="utf-8")
        env = {"LUM_PFX": cert_arquivo, "LUM_PFX_SENHA": senha, "LUM_MODO": "rest", "LUM_METODO": metodo, "LUM_URL": url,
               "LUM_CORPO": str(fc), "LUM_FORM": "1" if form else "", "LUM_CABECALHOS": "", "LUM_TLS": "sistema" if tls_sistema else ""}
        if cabecalhos:
            fh.write_text(json.dumps(cabecalhos), encoding="utf-8")
            env["LUM_CABECALHOS"] = str(fh)
        texto = _rodar(env, "O servidor", com_codigo=True)
    return texto


def pem_para_pfx(crt_pem: bytes, key_pem: bytes, destino, senha) -> dict:
    """Certificado em PEM (.crt + .key, como o Banco Inter entrega) -> .pfx protegido por `senha` em `destino`.
    Devolve {titular, valido_ate}."""
    with tempfile.TemporaryDirectory() as tmp:
        fc, fk = Path(tmp, "c.crt"), Path(tmp, "c.key")
        fc.write_bytes(crt_pem)
        fk.write_bytes(key_pem)
        saida = _rodar({"LUM_MODO": "pem2pfx", "LUM_CRT": str(fc), "LUM_KEY": str(fk), "LUM_PFX_SENHA": senha,
                        "LUM_SAIDA_DOC": str(destino), "LUM_PFX": ""}, "A conversão do certificado")
    try:
        return json.loads(saida)
    except ValueError:
        return {}


def gerar_csr(assunto: str, destino_chave) -> str:
    """Chave RSA 2048 nova gravada em `destino_chave` (PEM) e o pedido de certificado (CSR, PEM) para `assunto`
    (ex.: 'CN=<client_id>, OU=EMPRESA, L=Sorocaba, S=SP, C=BR'). Usado no certificado dinâmico do Itaú."""
    saida = _rodar({"LUM_MODO": "csr", "LUM_ASSUNTO": assunto, "LUM_SAIDA_DOC": str(destino_chave), "LUM_PFX": "",
                    "LUM_PFX_SENHA": ""}, "A geração do certificado")
    if "BEGIN CERTIFICATE REQUEST" not in saida:
        raise ValueError("Não consegui gerar o pedido de certificado neste computador.")
    return saida


def _rodar(variaveis, quem, com_codigo=False):
    env = {**os.environ, **variaveis}
    try:
        r = subprocess.run([_shell(), "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", str(SCRIPT)],
                           capture_output=True, env=env, timeout=150, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        raise ValueError(f"{quem} não respondeu a tempo. Tente de novo em alguns minutos.")
    saida = r.stdout.decode("utf-8", errors="replace").strip()
    if r.returncode != 0 or not saida.startswith("HTTP"):
        erro = (r.stderr.decode("utf-8", errors="replace") + saida).lower()
        if "password" in erro or "senha" in erro:
            raise ValueError("Senha do certificado incorreta: envie o certificado de novo.")
        onde = "a SEFAZ" if quem == "A SEFAZ" else "o servidor"
        if "ssl" in erro or "tls" in erro or "certificate" in erro or "handshake" in erro:
            raise ValueError(f"{'A SEFAZ' if onde == 'a SEFAZ' else 'O servidor'} recusou a conexão com o certificado "
                             "(verifique se é o certificado certo e se está válido).")
        if "name" in erro and "resolved" in erro or "host" in erro:
            raise ValueError(f"Sem acesso à internet ou ao servidor ({onde}).")
        raise ValueError(f"Falha na comunicação com {onde}: " + (r.stderr.decode("utf-8", errors="replace").strip()[-300:] or saida[-300:]))
    linha, _, corpo = saida.partition("\n")
    codigo = int(linha.split()[1] or 0)
    if com_codigo:
        return codigo, corpo.strip()
    if codigo >= 500 and "<" not in corpo:
        raise ValueError(f"{quem} está fora do ar ou instável (HTTP {codigo}). Tente mais tarde.")
    return corpo.strip()


def _sem_ns(texto):
    from .nfe import xml_seguro
    txt = texto.decode("utf-8", "ignore") if isinstance(texto, (bytes, bytearray)) else (texto or "")
    inicio = txt.lstrip()[:200].lower()
    if inicio.startswith("<!doctype html") or inicio.startswith("<html"):       # página de erro do servidor (ex.: HTTP 503)
        titulo = re.search(r"<title>(.*?)</title>", txt, re.S | re.I)
        raise ValueError(f"A SEFAZ não respondeu com XML ({(titulo.group(1).strip() if titulo else 'página de erro')}): "
                         "o serviço dela parece fora do ar. Nada foi autorizado; tente de novo mais tarde.")
    raiz = xml_seguro(texto)
    for el in raiz.iter():
        el.tag = el.tag.split("}")[-1]
    return raiz


def _credenciais(con, emp):
    from . import fiscal
    cfg = fiscal.empresa_cfg(con, emp)
    r = con.execute("SELECT arquivo, senha_cifrada, valido_ate FROM fiscal_certificados WHERE empresa=?", (emp,)).fetchone()
    if not r or not r["arquivo"] or not Path(r["arquivo"]).exists():
        raise ValueError(f"Envie o certificado A1 da {emp.title()} (Configuração fiscal › Certificado A1).")
    if r["valido_ate"] and r["valido_ate"] < dt.date.today().isoformat():
        raise ValueError(f"O certificado A1 da {emp.title()} está vencido.")
    cnpj = re.sub(r"\D", "", cfg.get("cnpj") or "")
    if len(cnpj) != 14:
        raise ValueError(f"Cadastre o CNPJ da {emp.title()} em Configuração fiscal › Dados fiscais.")
    return cfg, cnpj, r["arquivo"], segredo.abrir(r["senha_cifrada"])


def _ambiente(con, emp):
    """Ambiente do recebimento: o da integração "Recebimento de notas" (produção = notas reais; a consulta não emite nada)."""
    from . import fiscal
    i = next((x for x in fiscal.integracoes(con) if x["empresa"] == emp and x["servico"] == "recebimento"), None)
    return (i or {}).get("ambiente") or "homologacao"


# ------------------------------------------------------------------ teste de conexão
def testar(con, emp, executar=None):
    """Status do serviço de NF-e da SEFAZ-SP com o certificado: prova certificado + senha + conexão."""
    from . import fiscal
    cfg, cnpj, arq, senha = _credenciais(con, emp)
    amb = _ambiente(con, emp)
    doc = f'<consStatServ xmlns="{NS}" versao="4.00"><tpAmb>{_tp_amb(amb)}</tpAmb><cUF>{UF_SP}</cUF><xServ>STATUS</xServ></consStatServ>'
    r = _sem_ns(chamar(arq, senha, "status_sp", amb, doc, executar=executar))
    ret = next(r.iter("retConsStatServ"), None)
    if ret is None:
        raise ValueError("Resposta inesperada da SEFAZ-SP.")
    cstat, mot = ret.findtext("cStat"), ret.findtext("xMotivo")
    fiscal.evento(con, None, None, "teste_sefaz", f"{emp}: {cstat} {mot} ({amb})")
    return {"ok": cstat == "107", "cStat": cstat, "motivo": mot, "ambiente": amb}


def status_geral(con, executar=None) -> dict:
    """Botão "Testar SEFAZ": consulta o status do serviço de NF-e da SEFAZ-SP nas duas empresas e nos dois ambientes
    (homologação = teste, produção = vale de verdade), ao mesmo tempo. Prova certificado + senha + conexão de cada
    empresa e mostra se o ambiente da SEFAZ está no ar. Não emite nada."""
    import time
    from concurrent.futures import ThreadPoolExecutor
    from . import fiscal
    alvos = []
    for emp in fiscal.EMPRESAS:
        try:
            cred = _credenciais(con, emp)
        except ValueError as e:
            cred = e
        for amb in ("homologacao", "producao"):
            alvos.append((emp, amb, cred))

    def um(alvo):
        emp, amb, cred = alvo
        t0 = time.monotonic()
        base = {"empresa": emp, "ambiente": amb}
        if isinstance(cred, Exception):
            return {**base, "ok": False, "situacao": "certificado", "motivo": str(cred), "ms": 0}
        _, _, arq, senha = cred
        doc = f'<consStatServ xmlns="{NS}" versao="4.00"><tpAmb>{_tp_amb(amb)}</tpAmb><cUF>{UF_SP}</cUF><xServ>STATUS</xServ></consStatServ>'
        try:
            r = _sem_ns(chamar(arq, senha, "status_sp", amb, doc, executar=executar))
            ret = next(r.iter("retConsStatServ"), None)
            if ret is None:
                raise ValueError("Resposta inesperada da SEFAZ-SP.")
            cstat = ret.findtext("cStat")
            return {**base, "ok": cstat == "107", "situacao": "no_ar" if cstat == "107" else "instavel", "cStat": cstat,
                    "motivo": ret.findtext("xMotivo"), "tempo_medio": ret.findtext("tMed"), "ms": int((time.monotonic() - t0) * 1000)}
        except Exception as e:  # noqa: BLE001 — cada célula mostra o próprio erro; uma falha não derruba as outras
            txt = str(e)
            fora = "não respondeu com XML" in txt or "503" in txt
            m = re.search(r"\(([^)]*)\)", txt)
            motivo = f"Serviço da SEFAZ indisponível ({m.group(1) if m else 'sem resposta'}). Teste de novo mais tarde." if fora else txt
            return {**base, "ok": False, "situacao": "fora_do_ar" if fora else "erro", "motivo": motivo, "ms": int((time.monotonic() - t0) * 1000)}

    with ThreadPoolExecutor(max_workers=4) as ex:
        res = list(ex.map(um, alvos))
    for r in res:
        fiscal.evento(con, None, None, "teste_sefaz", f'{r["empresa"]} ({r["ambiente"]}): {r.get("cStat") or ""} {r["motivo"]}'[:300])
    return {"quando": _agora().isoformat(timespec="seconds"), "resultados": res}


# ------------------------------------------------------------------ distribuição DF-e
def _tabela(con):
    con.execute("CREATE TABLE IF NOT EXISTS fiscal_dist (empresa TEXT PRIMARY KEY, ult_nsu TEXT, max_nsu TEXT, proxima TEXT, "
                "cstat TEXT, motivo TEXT, novas INTEGER, atualizado TEXT, em_uso_ate TEXT)")
    if "em_uso_ate" not in {r[1] for r in con.execute("PRAGMA table_info(fiscal_dist)")}:
        with db.WRITE_LOCK:
            con.execute("ALTER TABLE fiscal_dist ADD COLUMN em_uso_ate TEXT")     # reserva da consulta (uma por vez)
            con.commit()


def _reservar(con, emp, minutos=30):
    """Só uma consulta à SEFAZ por empresa por vez (a rotina de fundo e o botão podem coincidir): reserva atômica no banco."""
    _tabela(con)
    agora = _agora()
    with db.WRITE_LOCK:
        con.execute("INSERT INTO fiscal_dist (empresa, ult_nsu) VALUES (?, '0') ON CONFLICT DO NOTHING", (emp,))
        n = con.execute("UPDATE fiscal_dist SET em_uso_ate=? WHERE empresa=? AND (em_uso_ate IS NULL OR em_uso_ate < ?)",
                        ((agora + dt.timedelta(minutes=minutos)).strftime("%Y-%m-%d %H:%M:%S"), emp, agora.strftime("%Y-%m-%d %H:%M:%S"))).rowcount
        con.commit()
    return n == 1


def _liberar(con, emp):
    with db.WRITE_LOCK:
        con.execute("UPDATE fiscal_dist SET em_uso_ate=NULL WHERE empresa=?", (emp,))
        con.commit()


def estado(con, emp):
    _tabela(con)
    r = con.execute("SELECT * FROM fiscal_dist WHERE empresa=?", (emp,)).fetchone()
    return dict(r) if r else {"empresa": emp, "ult_nsu": "0", "max_nsu": None, "proxima": None, "cstat": None, "motivo": None, "novas": 0, "atualizado": None}


def _gravar_estado(con, emp, **k):
    e = {**estado(con, emp), **k, "atualizado": _agora().strftime("%Y-%m-%d %H:%M:%S")}
    with db.WRITE_LOCK:
        con.execute("INSERT INTO fiscal_dist (empresa, ult_nsu, max_nsu, proxima, cstat, motivo, novas, atualizado) VALUES (?,?,?,?,?,?,?,?) "
                    "ON CONFLICT(empresa) DO UPDATE SET ult_nsu=excluded.ult_nsu, "
                    "max_nsu=excluded.max_nsu, proxima=excluded.proxima, cstat=excluded.cstat, motivo=excluded.motivo, "
                    "novas=excluded.novas, atualizado=excluded.atualizado",
                    (emp, e["ult_nsu"], e["max_nsu"], e["proxima"], e["cstat"], e["motivo"], e["novas"], e["atualizado"]))
        con.commit()
    return e


def _abrir_doczip(texto_b64):
    return gzip.decompress(base64.b64decode(texto_b64)).decode("utf-8")


def _guardar_resumo(con, emp, x):
    """resNFe: nota existe e está contra o CNPJ, mas ainda sem o XML completo (precisa de ciência)."""
    from . import fiscal
    ch = re.sub(r"\D", "", x.findtext("chNFe") or "")
    if not ch or con.execute("SELECT 1 FROM fiscal_recebidas WHERE chave=?", (ch,)).fetchone():
        return None
    sit = {"1": "resumo", "2": "denegada", "3": "cancelada"}.get(x.findtext("cSitNFe") or "1", "resumo")
    with db.WRITE_LOCK:
        rid = con.execute("INSERT INTO fiscal_recebidas (empresa, tipo, chave, numero, serie, emissao, emitente, emitente_cnpj, valor, situacao, "
                          "manifestacao, origem, dados, criado_em) VALUES (?, 'NFE', ?,?,?,?,?,?,?,?, 'pendente', 'sefaz', '{}', ?)",
                          (emp, ch, str(int(ch[25:34])), str(int(ch[22:25])), (x.findtext("dhEmi") or "")[:10],
                           x.findtext("xNome"), x.findtext("CNPJ") or x.findtext("CPF"), num(x.findtext("vNF")), sit,
                           _agora().strftime("%Y-%m-%d %H:%M:%S"))).lastrowid
        con.commit()
    fiscal.evento(con, None, rid, "sefaz", "Resumo recebido da SEFAZ (aguardando ciência para baixar o XML).")
    from .estoque_fornecedores import sincronizar
    sincronizar(con)                     # fornecedor novo entra no cadastro na hora (4/12/2026)
    return rid


def _guardar_evento(con, x):
    """Eventos da nota (resEvento / procEventoNFe): cancelamento pelo emitente marca a nota como cancelada."""
    from . import fiscal
    ch = re.sub(r"\D", "", x.findtext(".//chNFe") or "")
    tp = x.findtext(".//tpEvento")
    if not ch:
        return
    r = con.execute("SELECT id FROM fiscal_recebidas WHERE chave=?", (ch,)).fetchone()
    if r and tp in ("110111", "110112"):
        with db.WRITE_LOCK:
            con.execute("UPDATE fiscal_recebidas SET situacao='cancelada' WHERE id=?", (r["id"],))
            con.commit()
        fiscal.evento(con, None, r["id"], "cancelada", "O emitente cancelou esta nota (evento recebido da SEFAZ).")


def distribuir(con, emp, executar=None, forcar=False, max_lotes=10):
    """Consulta a SEFAZ a partir do último NSU guardado e grava tudo o que chegou. Respeita a espera de 1 hora."""
    _credenciais(con, emp)                     # confere certificado/cadastro antes de reservar
    if not _reservar(con, emp):
        return {"novas": 0, "mensagem": "Já há uma consulta à SEFAZ em andamento para esta empresa. Aguarde ela terminar."}
    try:
        return _distribuir(con, emp, executar, forcar, max_lotes)
    finally:
        _liberar(con, emp)


def _distribuir(con, emp, executar, forcar, max_lotes):
    from . import fiscal
    cfg, cnpj, arq, senha = _credenciais(con, emp)
    amb = _ambiente(con, emp)
    est = estado(con, emp)
    if est.get("proxima") and not forcar and est["proxima"] > _agora().strftime("%Y-%m-%d %H:%M:%S"):
        return {"novas": 0, "aguardar_ate": est["proxima"], "mensagem": f"A SEFAZ só permite nova consulta às {est['proxima'][11:16]} (regra de 1 hora)."}
    ult = est.get("ult_nsu") or "0"
    novas, xmls, resumos, ciencias = 0, 0, [], 0
    cstat = motivo = maxnsu = None
    for _ in range(max_lotes):
        doc = (f'<distDFeInt xmlns="{NS}" versao="1.01"><tpAmb>{_tp_amb(amb)}</tpAmb><cUFAutor>{UF_SP}</cUFAutor><CNPJ>{cnpj}</CNPJ>'
               f'<distNSU><ultNSU>{int(ult):015d}</ultNSU></distNSU></distDFeInt>')
        r = _sem_ns(chamar(arq, senha, "dist", amb, doc, executar=executar))
        ret = next(r.iter("retDistDFeInt"), None)
        if ret is None:
            raise ValueError("Resposta inesperada da SEFAZ na distribuição.")
        cstat, motivo = ret.findtext("cStat"), ret.findtext("xMotivo")
        if cstat == "656":                       # consumo indevido: bloqueado por 1 hora
            break
        if cstat not in ("137", "138"):
            raise ValueError(f"SEFAZ: {cstat} – {motivo}")
        ult, maxnsu = ret.findtext("ultNSU") or ult, ret.findtext("maxNSU") or maxnsu
        for dz in ret.iter("docZip"):
            esquema = dz.get("schema") or ""
            texto = _abrir_doczip(dz.text or "")
            x = _sem_ns(texto)
            if esquema.startswith("resNFe"):
                rid = _guardar_resumo(con, emp, x)
                if rid:
                    novas += 1
                    resumos.append(rid)
            elif esquema.startswith("procNFe"):
                res = fiscal.salvar_xml_recebido(con, texto, "sefaz", emp)
                if res.get("id") and not res.get("atualizada"):
                    novas += 1
                xmls += 1
            elif esquema.startswith(("resEvento", "procEvento")):
                _guardar_evento(con, x)
        _gravar_estado(con, emp, ult_nsu=ult, max_nsu=maxnsu, cstat=cstat, motivo=motivo, novas=novas)
        if cstat == "137" or (maxnsu and int(ult) >= int(maxnsu)):
            break
    espera = (cstat in ("137", "656")) or (maxnsu and int(ult) >= int(maxnsu))
    prox = (_agora() + ESPERA).strftime("%Y-%m-%d %H:%M:%S") if espera else None
    _gravar_estado(con, emp, ult_nsu=ult, max_nsu=maxnsu, cstat=cstat, motivo=motivo, novas=novas, proxima=prox)
    if fiscal.ciencia_automatica(con, emp):
        for rid in resumos:
            try:
                manifestar(con, rid, "ciencia", executar=executar)
                ciencias += 1
            except ValueError as e:
                fiscal.evento(con, None, rid, "erro", f"Ciência automática não registrada: {e}")
    fiscal.evento(con, None, None, "distribuicao", f"{emp}: {novas} novas, {xmls} XML completos, {ciencias} ciências · {cstat} {motivo} · NSU {ult}/{maxnsu}")
    msg = f"{novas} nota(s) nova(s), {xmls} XML completo(s)" + (f", ciência registrada em {ciencias}" if ciencias else "") + "."
    if cstat == "656":
        msg = "A SEFAZ bloqueou a consulta por 1 hora (consumo indevido). O sistema tenta de novo sozinho depois."
    return {"novas": novas, "xmls": xmls, "ciencias": ciencias, "cStat": cstat, "motivo": motivo, "ult_nsu": ult, "max_nsu": maxnsu,
            "aguardar_ate": prox, "mensagem": msg}


# ------------------------------------------------------------------ manifestação do destinatário
def manifestar(con, rid, tipo, justificativa=None, executar=None):
    from . import fiscal
    r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", (rid,)).fetchone()
    if not r:
        raise ValueError("Nota não encontrada.")
    emp = r["empresa"] or "ILUMINAR"
    cfg, cnpj, arq, senha = _credenciais(con, emp)
    amb = _ambiente(con, emp)
    tp, desc = EVENTOS[tipo]
    ch = r["chave"]
    agora = _agora().astimezone().replace(microsecond=0).isoformat()
    just = f"<xJust>{_esc((justificativa or '').strip()[:255])}</xJust>" if tipo == "nao_realizada" else ""
    doc = (f'<envEvento xmlns="{NS}" versao="1.00"><idLote>{int(_agora().timestamp())}</idLote><evento versao="1.00">'
           f'<infEvento Id="ID{tp}{ch}01"><cOrgao>91</cOrgao><tpAmb>{_tp_amb(amb)}</tpAmb><CNPJ>{cnpj}</CNPJ><chNFe>{ch}</chNFe>'
           f'<dhEvento>{agora}</dhEvento><tpEvento>{tp}</tpEvento><nSeqEvento>1</nSeqEvento><verEvento>1.00</verEvento>'
           f'<detEvento versao="1.00"><descEvento>{desc}</descEvento>{just}</detEvento></infEvento></evento></envEvento>')
    resp = _sem_ns(chamar(arq, senha, "evento", amb, doc, assinar="infEvento", executar=executar))
    ret = next(resp.iter("retEvento"), None)
    lote = next(resp.iter("retEnvEvento"), None)
    cstat = (ret.findtext(".//cStat") if ret is not None else None) or (lote.findtext("cStat") if lote is not None else None)
    mot = (ret.findtext(".//xMotivo") if ret is not None else None) or (lote.findtext("xMotivo") if lote is not None else "")
    if cstat not in ("135", "136", "573"):          # 573 = já havia esse evento (ex.: outro sistema já deu ciência)
        raise ValueError(f"SEFAZ recusou a manifestação: {cstat} – {mot}")
    with db.WRITE_LOCK:
        con.execute("UPDATE fiscal_recebidas SET manifestacao=? WHERE id=?", (tipo, rid))
        con.commit()
    fiscal.evento(con, None, rid, "manifestacao", f"{desc}: {cstat} {mot}")
    return {"cStat": cstat, "motivo": mot}


def _esc(t):
    return t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


class Adaptador:
    """Provedor 'sefaz' no bloco Fiscal (recebimento e, depois, emissão de NF-e)."""
    def __init__(self, con, empresa, integracao):
        self.con, self.empresa, self.cfg = con, empresa, integracao

    def distribuir(self, _):
        return distribuir(self.con, self.empresa)

    def manifestar(self, d):
        r = self.con.execute("SELECT id FROM fiscal_recebidas WHERE chave=?", (d["chave"],)).fetchone()
        return manifestar(self.con, r["id"], d["tipo"], d.get("justificativa"))

    def emitir(self, nota):
        from . import nfe_emissao
        return nfe_emissao.emitir(self.con, nota)

    def consultar(self, nota):
        from . import nfe_emissao
        return nfe_emissao.consultar(self.con, nota)

    def recuperar(self, nota):
        from . import nfe_emissao
        return nfe_emissao.recuperar(self.con, nota)

    def cancelar(self, nota):
        from . import nfe_emissao
        return nfe_emissao.cancelar(self.con, nota, nota.get("motivo") or "")
