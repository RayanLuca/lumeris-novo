"""Entrega técnica do projeto: o documento que o cliente recebe ao final da obra (17/11/2026; de volta em 19/11/2026,
agora no bloco Estoque e refeita com as correções da auditoria de segurança de 18/11/2026).

O responsável pela entrega preenche dentro do sistema (seções prontas com texto sugerido + fotos); o sistema junta
sozinho o resumo do sistema, os materiais utilizados (só item e quantidade — nunca preço/custo), as notas fiscais do
projeto (DANFE / DANFSe desenhados do XML; nota feita no site entra como imagem das páginas), o calendário sugerido de
manutenção e os contatos com QR Code do WhatsApp. O PDF final é guardado no sistema e copiado para a pasta do projeto no
Drive. Desenho do PDF: entrega_pdf.py.

Segurança (o que mudou em relação à primeira versão):
- C3: o PDF só lê imagens da pasta da própria entrega (dados/entregas/<tab>_<id>) com nome gerado pelo sistema
  (12 hexadecimais + .jpg). Nome de foto, assinatura ou página de nota vindo da tela é conferido ao salvar e ao montar.
- M4: a pasta do projeto no Drive é ESCOLHIDA por alguém (uma vez por projeto), nunca adivinhada pelo código; fica
  guardada relativa a "pasta_projetos" e é conferida (tem de estar dentro dela) a cada uso.
- C2: o operador vê só as FOTOS da pasta do projeto e a planilha de solicitação de materiais; contratos, comprovantes,
  propostas e planilhas de custo (PDF/planilhas em geral) são só do financeiro.
- M2: o contato do cliente impresso no documento só é alterado pelo financeiro.
- B2: nenhuma resposta leva caminho de disco; só o nome da pasta.
- M3: gerar o PDF (grava no Drive) é POST, não pode ser disparado por outro site."""
from __future__ import annotations

import base64
import datetime as dt
import json
import os
import re
import traceback
import uuid
from pathlib import Path

from . import config, db, trilha
from .util import num

TABS = {"instalacao": ("id_projeto", "data_conclusao"), "manutencao": ("id_projeto", "data_conclusao")}
EXT_FOTO = {".jpg", ".jpeg", ".png", ".webp"}
EXT_PDF = {".pdf"}
EXT_PLANILHA = {".xlsx", ".xlsm"}
NOME_FOTO = re.compile(r"[0-9a-f]{12}\.jpg")
MAX_ARQUIVOS = 400
MAX_ARQUIVO_BYTES = 25 * 1024 * 1024
HSP_SOROCABA = 4.7          # horas de sol pico médias (kWh/kWp/dia) — estimativa
PR = 0.80                   # rendimento do sistema (perdas) — estimativa

SECOES_PADRAO = [
    ("padrao", "Padrão de entrada",
     "O padrão de entrada da unidade consumidora foi adequado conforme os requisitos técnicos e as normas vigentes da "
     "concessionária, garantindo a conformidade para a conexão do sistema de geração."),
    ("quadro", "Quadro elétrico e proteções",
     "O quadro elétrico do sistema fotovoltaico protege, controla e distribui a energia gerada, garantindo a segurança e o "
     "funcionamento adequado da instalação. Ele foi instalado em local de fácil acesso, facilitando a operação, a inspeção "
     "e a manutenção."),
    ("inversor", "Inversor",
     "O inversor converte a corrente contínua gerada pelos módulos fotovoltaicos em corrente alternada, permitindo o uso "
     "da energia na instalação elétrica com segurança e eficiência."),
    ("paineis", "Painéis fotovoltaicos",
     "Os módulos fotovoltaicos foram fixados com estrutura adequada ao telhado, com a orientação e a inclinação que "
     "aproveitam melhor a luz do sol ao longo do ano."),
    ("monitoramento", "Aplicativo de monitoramento",
     "O desempenho e a geração de energia podem ser acompanhados em tempo real pelo aplicativo do fabricante, no "
     "celular. Os dados da geração ficam guardados na nuvem."),
    ("identificacao", "Identificação da geração",
     "Foi feita a sinalização de autogeração de energia no padrão de entrada, conforme a concessionária, indicando a "
     "existência de um sistema de geração distribuída e contribuindo para a segurança de quem opera e faz manutenção."),
    ("fatura", "Como ler a sua fatura",
     "Na fatura da concessionária aparecem a energia injetada na rede pelo seu sistema e o saldo de créditos acumulado. "
     "Os créditos são usados automaticamente para abater o consumo nos meses seguintes."),
]

CONCLUSAO_PADRAO = ("Sistema instalado, testado e operando, com os dados da geração sendo enviados para a nuvem pelo "
                    "aplicativo informado.")
RECOMENDACOES_PADRAO = [
    "Fazer a limpeza dos módulos e a manutenção preventiva a cada 6 meses.",
    "Acompanhar a geração pelo aplicativo e nos chamar se notar queda ou alerta.",
    "Não abrir o quadro elétrico nem mexer nas conexões: fale com a nossa equipe.",
]
GARANTIAS_PADRAO = [        # sugestão: o responsável confere com a ficha de cada fabricante
    {"item": "Módulos fotovoltaicos (produto)", "prazo": "12 anos", "serie": ""},
    {"item": "Módulos fotovoltaicos (desempenho)", "prazo": "25 anos", "serie": ""},
    {"item": "Inversor", "prazo": "10 anos", "serie": ""},
    {"item": "Estrutura de fixação", "prazo": "10 anos", "serie": ""},
    {"item": "Instalação (mão de obra)", "prazo": "1 ano", "serie": ""},
]
CHECKLIST_MANUTENCAO = ["Limpeza dos módulos fotovoltaicos", "Inspeção de conectores, cabos e fixações",
                        "Reaperto de bornes e verificação do quadro de proteção", "Conferência do inversor e do monitoramento",
                        "Comparação da geração com o esperado"]


def _financeiro(papel):
    return papel in ("admin", "master", "financeiro")      # "financeiro": login de funcionário com Contas a pagar


# ------------------------------------------------------------------ projeto
def projeto(con, tab, ref) -> dict:
    if tab not in TABS:
        raise ValueError("Entrega técnica só para projetos de instalação ou manutenção.")
    r = con.execute(f"SELECT * FROM {tab} WHERE id=?", (int(ref),)).fetchone()
    if not r:
        raise ValueError("Projeto não encontrado.")
    r = dict(r)
    codigo, k_conc = TABS[tab]
    return {"tab": tab, "ref": int(ref), "codigo": str(r.get(codigo) or "").strip(), "cliente": (r.get("cliente") or "").strip(),
            "empresa": (r.get("empresa") or "LUMERIS").upper(), "conclusao": r.get(k_conc) or r.get("data") or r.get("inicio"),
            "modulos": r.get("modulos")}


def _codigo_num(codigo):
    """'LEV 0133-10-26' -> '0133-10-26' (o pedaço que costuma estar no nome da pasta do Drive)."""
    m = re.search(r"\d{2,4}-\d{2}-\d{2,4}", codigo or "")
    return m.group(0) if m else ""


# ------------------------------------------------------------------ pasta do projeto no Drive (escolhida, não adivinhada)
def _base() -> Path | None:
    """Pasta dos projetos no Drive (configuracao.json "pasta_projetos"). Testes e cópias isoladas nunca usam o Drive."""
    if os.environ.get("LUMERIS_PASTA_PROJETOS"):
        b = Path(os.environ["LUMERIS_PASTA_PROJETOS"])
    elif os.environ.get("LUMERIS_BACKUP") or os.environ.get("LUMERIS_DB"):
        return None
    else:
        b = config.settings().get("pasta_projetos")
        b = Path(b) if b else None
    return b if b and b.is_dir() else None


def _dentro(base: Path, alvo: Path) -> bool:
    try:
        alvo.resolve().relative_to(base.resolve())
        return True
    except ValueError:
        return False


def pasta_projeto(rel: str | None) -> Path | None:
    """A pasta guardada (relativa à base), só se ainda existir e estiver DENTRO da base."""
    base = _base()
    if not base or not rel:
        return None
    p = (base / rel)
    return p if p.is_dir() and _dentro(base, p) and p.resolve() != base.resolve() else None


def sugestoes_pastas(con, tab, ref, busca="", papel="admin") -> list:
    """Pastas que podem ser deste projeto, para alguém ESCOLHER: as que têm o código no nome (nível 1 e 2 da base).
    O financeiro também pode procurar por qualquer texto (cliente, cidade…)."""
    base = _base()
    if not base:
        return []
    cod = _codigo_num(projeto(con, tab, ref)["codigo"])
    termo = (busca or "").strip().lower() if _financeiro(papel) else ""
    out = []
    for d1 in sorted(base.iterdir()):
        if not d1.is_dir():
            continue
        cands = [d1]
        try:
            cands += [d for d in sorted(d1.iterdir()) if d.is_dir()]
        except OSError:
            pass
        for d in cands:
            nome = d.name
            if (cod and cod in nome) or (termo and len(termo) >= 3 and termo in nome.lower()):
                out.append({"pasta": str(d.relative_to(base)).replace("\\", "/"), "nome": nome,
                            "grupo": d1.name if d != d1 else ""})
            if len(out) >= 30:
                return out
    return out


def escolher_pasta(con, tab, ref, rel, papel="admin"):
    """Guarda a pasta escolhida. O operador só pode escolher entre as sugeridas pelo código do projeto."""
    if rel in (None, ""):
        _gravar_campo(con, tab, ref, "pasta", None)
        return obter(con, tab, ref, papel)
    p = pasta_projeto(rel)
    if not p:
        raise ValueError("Pasta não encontrada dentro da pasta de projetos do Drive.")
    if not _financeiro(papel) and rel not in {x["pasta"] for x in sugestoes_pastas(con, tab, ref, papel=papel)}:
        raise ValueError("Escolha uma das pastas sugeridas para este projeto.")
    _gravar_campo(con, tab, ref, "pasta", str(p.relative_to(_base())).replace("\\", "/"))
    try:                                       # vídeos do app de campo que esperavam a pasta (2/12/2026)
        from . import campo_app
        campo_app.mover_videos(con, tab, ref)
    except Exception:
        traceback.print_exc()                  # a pasta fica escolhida; o vídeo continua no sistema e a tela avisa
    return obter(con, tab, ref, papel)


def _gravar_campo(con, tab, ref, campo, valor):
    projeto(con, tab, ref)
    r = con.execute("SELECT dados FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", (tab, int(ref))).fetchone()
    dados = json.loads(r["dados"]) if r and r["dados"] else {}
    dados[campo] = valor
    agora = dt.datetime.now().isoformat(timespec="seconds")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, atualizado_em) VALUES (?,?,?,?) "
                    "ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
                    (tab, int(ref), json.dumps(dados, ensure_ascii=False), agora))
        con.commit()


def _permitido(rel: str, papel: str) -> bool:
    ext = Path(rel).suffix.lower()
    if ext in EXT_FOTO:
        return True
    if not _financeiro(papel):           # operador: nada de contratos, comprovantes ou planilhas de custo
        return ext in EXT_PLANILHA and "solicita" in Path(rel).name.lower()
    return ext in EXT_PDF or ext in EXT_PLANILHA


def arquivos_pasta(pasta: Path | None, papel="admin") -> dict:
    """Fotos (e, para o financeiro, PDFs e planilhas) da pasta do projeto, em caminhos relativos."""
    out = {"fotos": [], "pdfs": [], "planilhas": []}
    if not pasta:
        return out
    n = 0
    for f in sorted(pasta.rglob("*")):
        if n >= MAX_ARQUIVOS:
            break
        if not f.is_file() or f.name.startswith(".") or not _dentro(pasta, f):
            continue
        rel = str(f.relative_to(pasta)).replace("\\", "/")
        if not _permitido(rel, papel):
            continue
        ext = f.suffix.lower()
        out["fotos" if ext in EXT_FOTO else "pdfs" if ext in EXT_PDF else "planilhas"].append(rel)
        n += 1
    return out


def arquivo_da_pasta(con, tab, ref, rel, papel="admin") -> Path:
    """Arquivo da pasta escolhida do projeto, só se estiver DENTRO dela e for de um tipo liberado para o papel."""
    pasta = pasta_projeto(_dados(con, tab, ref).get("pasta"))
    if not pasta:
        raise ValueError("Escolha a pasta do projeto no Drive primeiro.")
    rel = str(rel or "").replace("\\", "/")
    if not rel or rel.startswith("/") or ".." in Path(rel).parts or not _permitido(rel, papel):
        raise ValueError("Arquivo não permitido.")
    f = pasta / rel
    if not f.is_file() or not _dentro(pasta, f):
        raise ValueError("Arquivo não encontrado na pasta do projeto.")
    if f.stat().st_size > MAX_ARQUIVO_BYTES:
        raise ValueError("Arquivo grande demais.")
    return f


# ------------------------------------------------------------------ lista (também do operador)
def lista_projetos(con) -> list:
    """SÓ código, cliente, empresa, conclusão e situação da entrega — nenhum valor, custo, margem ou situação financeira."""
    feitas = {(r["vinc_tab"], r["vinc_ref"]): dict(r) for r in con.execute("SELECT vinc_tab, vinc_ref, gerado_em, atualizado_em FROM entregas_tecnicas")}
    out = []
    for tab, (k_cod, k_conc) in TABS.items():
        cols = "id, " + k_cod + ", cliente, empresa, " + k_conc + (", status_projeto" if tab == "instalacao" else "")
        for r in con.execute(f"SELECT {cols} FROM {tab} ORDER BY id DESC"):
            r = dict(r)
            e = feitas.get((tab, r["id"]), {})
            out.append({"tab": tab, "id": r["id"], "tipo": "Instalação" if tab == "instalacao" else "Manutenção",
                        "codigo": str(r.get(k_cod) or "").strip(), "cliente": (r.get("cliente") or "").strip(),
                        "empresa": (r.get("empresa") or "").upper(), "conclusao": r.get(k_conc),
                        "obra": (r.get("status_projeto") or ("CONCLUÍDA" if r.get(k_conc) else "EM ANDAMENTO")) if tab == "instalacao"
                        else ("CONCLUÍDA" if r.get(k_conc) else "EM ANDAMENTO"),
                        "entrega": "gerada" if e.get("gerado_em") else ("em preenchimento" if e else ""), "gerado_em": e.get("gerado_em")})
    return out


# ------------------------------------------------------------------ dados salvos
def _dir(tab, ref) -> Path:
    if tab not in TABS:
        raise ValueError("Projeto inválido.")
    p = config.db_path().parent / "entregas" / f"{tab}_{int(ref)}"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _padrao(p) -> dict:
    return {"resumo": {"placas": "", "potencia_modulo": "", "modulo": "", "inversor": "", "geracao_mensal": "", "tarifa": 0.95},
            "secoes": [{"chave": k, "titulo": t, "texto": tx, "fotos": [], "extra": {}} for k, t, tx in SECOES_PADRAO],
            "materiais_extra": [], "materiais_ocultos": [], "nfs_anexas": [], "nfs_ocultas": [],
            "conclusao": CONCLUSAO_PADRAO, "recomendacoes": list(RECOMENDACOES_PADRAO),
            "data": (p.get("conclusao") or dt.date.today().isoformat())[:10], "engenheiro": "", "crea": "", "assinatura": "",
            "manutencao_meses": 6, "pasta": None, "aceite": None, "garantias": [dict(g) for g in GARANTIAS_PADRAO]}


def _dados(con, tab, ref) -> dict:
    p = projeto(con, tab, ref)
    r = con.execute("SELECT dados FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", (tab, int(ref))).fetchone()
    return {**_padrao(p), **(json.loads(r["dados"]) if r and r["dados"] else {})}


def obter(con, tab, ref, papel="admin") -> dict:
    """Tudo o que a tela precisa: o que foi salvo (ou o padrão) + o que o sistema junta sozinho. Sem caminhos de disco."""
    p = projeto(con, tab, ref)
    r = con.execute("SELECT gerado_em FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", (tab, int(ref))).fetchone()
    dados = _dados(con, tab, ref)
    pasta = pasta_projeto(dados.get("pasta"))
    return {"projeto": p, "dados": dados, "gerado_em": r["gerado_em"] if r else None, "tem_pdf": bool(_pdf_local(tab, ref)),
            "tem_ppt": bool(_pdf_local(tab, ref, "pptx")), "materiais_estoque": materiais_estoque(con, tab, ref), "notas": notas_projeto(con, tab, ref),
            "pasta": pasta.name if pasta else None, "drive": bool(_base()), "arquivos": arquivos_pasta(pasta, papel),
            "contato": contato(con, p["empresa"]), "pode_contato": _financeiro(papel),
            "estimativa": {"hsp": HSP_SOROCABA, "pr": PR}, "checklist": CHECKLIST_MANUTENCAO,
            "carregado_em": db.agora_txt(), "campo": _campo(con, tab, ref)}


def _campo(con, tab, ref) -> dict:
    """Resumo do app de campo para a tela da entrega: quantos arquivos vieram, vídeos e o aviso de concluída."""
    try:
        vids = [dict(r) for r in con.execute("SELECT arquivo, destino, pessoa, tirado_em FROM campo_recebidos WHERE tab=? AND ref=? "
                                             "AND tipo='video' ORDER BY recebido_em", (tab, int(ref)))]
        fotos = con.execute("SELECT COUNT(*) FROM campo_recebidos WHERE tab=? AND ref=? AND tipo='foto'", (tab, int(ref))).fetchone()[0]
        av = con.execute("SELECT pessoa, obs, em FROM campo_avisos WHERE tab=? AND ref=? ORDER BY em DESC LIMIT 1", (tab, int(ref))).fetchone()
    except Exception:
        return {}
    return {"fotos": fotos, "videos": vids, "aviso": dict(av) if av else None}


def _txt(v, n=4000):
    return str(v or "")[:n]


def _limpar(d: dict) -> dict:
    """Só o que a tela pode mandar, com nomes de foto conferidos (nada de caminho) e textos de tamanho razoável."""
    def foto_ok(nome):
        return nome if isinstance(nome, str) and NOME_FOTO.fullmatch(nome) else None
    r = d.get("resumo") or {}
    out = {"resumo": {k: _txt(r.get(k), 200) for k in ("placas", "potencia_modulo", "modulo", "inversor", "geracao_mensal", "tarifa")}}
    secoes = []
    for s in (d.get("secoes") or [])[:30]:
        fotos = [{"arquivo": foto_ok(f.get("arquivo")), "legenda": _txt(f.get("legenda"), 160)} for f in (s.get("fotos") or [])[:40]]
        ex = s.get("extra") or {}
        secoes.append({"chave": _txt(s.get("chave"), 30), "titulo": _txt(s.get("titulo"), 120), "texto": _txt(s.get("texto")),
                       "oculta": bool(s.get("oculta")), "fotos": [f for f in fotos if f["arquivo"]],
                       "extra": {k: _txt(ex.get(k), 200) for k in ("app", "acesso") if ex.get(k)}})
    out["secoes"] = secoes
    out["materiais_extra"] = [{"nome": _txt(m.get("nome"), 200), "qtd": num(m.get("qtd")), "un": _txt(m.get("un"), 12)}
                              for m in (d.get("materiais_extra") or [])[:300]]
    out["materiais_ocultos"] = [_txt(x, 20) for x in (d.get("materiais_ocultos") or [])[:500]]
    out["nfs_ocultas"] = [_txt(x, 20) for x in (d.get("nfs_ocultas") or [])[:200]]
    out["nfs_anexas"] = [{"titulo": _txt(a.get("titulo"), 120), "paginas": [x for x in (a.get("paginas") or [])[:10] if foto_ok(x)]}
                         for a in (d.get("nfs_anexas") or [])[:20]]
    out["conclusao"] = _txt(d.get("conclusao"))
    out["recomendacoes"] = [_txt(x, 400) for x in (d.get("recomendacoes") or [])[:10]]
    out["data"] = _txt(d.get("data"), 10)
    out["engenheiro"], out["crea"] = _txt(d.get("engenheiro"), 120), _txt(d.get("crea"), 40)
    out["assinatura"] = foto_ok(d.get("assinatura")) or ""
    out["manutencao_meses"] = int(num(d.get("manutencao_meses")) or 6)
    out["garantias"] = [{"item": _txt(g.get("item"), 120), "prazo": _txt(g.get("prazo"), 40), "serie": _txt(g.get("serie"), 400)}
                        for g in (d.get("garantias") or [])[:20] if str(g.get("item") or "").strip()]
    return out


def salvar(con, tab, ref, dados: dict, papel="admin", carregado_em=None):
    atual = _dados(con, tab, ref)
    novo = {**_limpar(dados or {}), "pasta": atual.get("pasta"),        # a pasta só muda por escolher_pasta
            "aceite": atual.get("aceite")}                               # o aceite só vem do app de campo
    # app de campo (2/12/2026): foto que chegou do campo depois que a tela abriu não pode sumir no salvar automático
    # (a tela ainda não a conhece). As que a tela já mostrava seguem a tela (podem ter sido tiradas de propósito).
    if carregado_em:
        from . import campo_app
        ja = {f["arquivo"] for s in novo["secoes"] for f in s["fotos"]}
        for f in campo_app.fotos_novas_desde(con, tab, ref, str(carregado_em)[:19]):
            if f["arquivo"] in ja:
                continue
            s = next((x for x in novo["secoes"] if x["chave"] == f["secao"]), None)
            if s is None:
                s = next((x for x in atual.get("secoes") or [] if x.get("chave") == f["secao"]), None)
                s = {**(s or {"chave": f["secao"], "titulo": f["secao"], "texto": "", "extra": {}}), "fotos": []}
                novo["secoes"].append(s)
            s["fotos"].append({"arquivo": f["arquivo"], "legenda": ""})
    agora = dt.datetime.now().isoformat(timespec="seconds")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, atualizado_em) VALUES (?,?,?,?) "
                    "ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET dados=excluded.dados, atualizado_em=excluded.atualizado_em",
                    (tab, int(ref), json.dumps(novo, ensure_ascii=False), agora))
        con.commit()
    return obter(con, tab, ref, papel)


def guardar_foto(con, tab, ref, b64: str) -> str:
    """Foto já convertida em JPEG pelo navegador (rotação certa e tamanho leve). Devolve o nome do arquivo."""
    projeto(con, tab, ref)
    dados = base64.b64decode((b64 or "").split(",", 1)[-1])
    if dados[:3] != b"\xff\xd8\xff":
        raise ValueError("A foto precisa chegar em JPEG.")
    if len(dados) > 12 * 1024 * 1024:
        raise ValueError("Foto grande demais.")
    nome = f"{uuid.uuid4().hex[:12]}.jpg"
    (_dir(tab, ref) / nome).write_bytes(dados)
    return nome


def caminho_foto(tab, ref, nome) -> Path:
    """Única forma de chegar a uma imagem da entrega: nome gerado pelo sistema, dentro da pasta da própria entrega."""
    if not isinstance(nome, str) or not NOME_FOTO.fullmatch(nome):
        raise ValueError("Foto inválida.")
    f = _dir(tab, ref) / nome
    if not f.is_file():
        raise ValueError("Foto não encontrada.")
    return f


# ------------------------------------------------------------------ o que o sistema junta sozinho
def materiais_estoque(con, tab, ref) -> list:
    """Itens que saíram do estoque para o projeto (soma por item). Só nome e quantidade."""
    rows = con.execute("SELECT i.id, i.nome, SUM(s.qtd) q FROM estoque_saidas s JOIN estoque_itens i ON i.id=s.item_id "
                       "WHERE s.vinc_tab=? AND s.vinc_ref=? GROUP BY i.id, i.nome ORDER BY i.nome", (tab, int(ref))).fetchall()
    return [{"item_id": r["id"], "nome": r["nome"], "qtd": round(num(r["q"]), 3), "un": ""} for r in rows if num(r["q"]) > 0]


def notas_projeto(con, tab, ref) -> list:
    """Notas emitidas do projeto (sem caminhos; o PDF lê o XML pelo id no servidor)."""
    rows = con.execute("SELECT id, empresa, tipo, numero, xml_path FROM fiscal_notas "
                       "WHERE vinc_tab=? AND vinc_ref=? AND status IN ('autorizada','emitida_fora') ORDER BY id", (tab, int(ref))).fetchall()
    return [{"id": r["id"], "tipo": r["tipo"], "tem_xml": bool(r["xml_path"]) and Path(r["xml_path"]).exists(),
             "rotulo": f"{'NF-e' if r['tipo'] == 'NFE' else 'NFS-e'} nº {r['numero']} · {(r['empresa'] or '').title()}"} for r in rows]


def contato(con, emp) -> dict:
    from .fiscal_cadastros import empresa_cfg
    cfg = empresa_cfg(con, emp)
    prm = db.get_params(con)
    # contato para o CLIENTE: próprio da entrega técnica (o e-mail do cadastro fiscal costuma ser o do contador)
    return {"empresa": emp, "nome": (cfg.get("fantasia") or cfg.get("razao") or emp.title()),
            "telefone": prm.get(f"entrega_telefone_{emp}") or cfg.get("telefone") or "",
            "email": prm.get(f"entrega_email_{emp}") or "", "whatsapp": prm.get(f"entrega_whatsapp_{emp}") or "",
            "site": prm.get(f"entrega_site_{emp}") or "", "instagram": prm.get(f"entrega_instagram_{emp}") or ""}


CAMPOS_CONTATO = ("telefone", "email", "whatsapp", "site", "instagram")


def salvar_contato(con, emp, d, papel="admin"):
    if not _financeiro(papel):
        raise PermissionError("O contato impresso para o cliente só é alterado pelo financeiro.")
    from .fiscal_regras import EMPRESAS
    emp = (emp or "").upper()
    if emp not in EMPRESAS:
        raise ValueError("Empresa inválida.")
    db.set_params(con, {f"entrega_{k}_{emp}": _txt(d.get(k), 120).strip() for k in CAMPOS_CONTATO if k in d})
    return contato(con, emp)


# ------------------------------------------------------------------ planilha "Solicitação de materiais" da pasta
def ler_planilha_materiais(caminho: Path) -> dict:
    """Itens com quantidade > 0 (Material + modelo, quantidade, unidade) e, do cabeçalho, placas/potência/inversor.
    Só item e quantidade saem daqui — nenhum valor da planilha."""
    from openpyxl import load_workbook
    wb = load_workbook(str(caminho), data_only=True, read_only=True)
    itens, resumo = [], {}
    for ws in wb.worksheets:
        cab = None
        for row in ws.iter_rows(values_only=True):
            cel = [("" if v is None else str(v).strip()) for v in row]
            txt = " ".join(cel).upper()
            m = re.search(r"PLACAS?\s*:\s*(\d{3})", txt)
            if m:
                resumo["potencia_modulo"] = int(m.group(1))
            m = re.search(r"QN?TD\s*:\s*(\d+)", txt)
            if m and "PLACA" in txt:
                resumo["placas"] = int(m.group(1))
            m = re.search(r"INVERSOR\s*:\s*([^|]+?)(?:\s{2,}|POT|$)", " ".join(c for c in cel if c))
            if m and "INVERSOR" in txt and not resumo.get("inversor"):
                resumo["inversor"] = m.group(1).strip(" -")
            if cab is None:
                low = [c.lower() for c in cel]
                if "material" in low and any(c.startswith("quantidade") for c in low):
                    cab = {"nome": low.index("material"), "qtd": next(i for i, c in enumerate(low) if c.startswith("quantidade")),
                           "modelo": low.index("modelo") if "modelo" in low else None}
                continue
            nome = cel[cab["nome"]] if cab["nome"] < len(cel) else ""
            if not nome or nome.lower().startswith("total"):
                continue
            q = num(row[cab["qtd"]] if cab["qtd"] < len(row) else 0)
            if q <= 0:
                continue
            modelo = cel[cab["modelo"]] if cab["modelo"] is not None and cab["modelo"] < len(cel) else ""
            un = cel[cab["qtd"] + 1] if cab["qtd"] + 1 < len(cel) else ""
            itens.append({"nome": " ".join(x for x in (nome, modelo) if x).strip()[:200], "qtd": q, "un": un[:12]})
        if itens:
            break
    return {"itens": itens[:300], "resumo": resumo}


def resumo_calculado(r: dict) -> dict:
    placas, pot = num(r.get("placas")), num(r.get("potencia_modulo"))
    kwp = round(placas * pot / 1000, 2) if placas and pot else 0
    ger = num(r.get("geracao_mensal")) or (round(kwp * HSP_SOROCABA * 30 * PR) if kwp else 0)
    tar = num(r.get("tarifa"))
    return {"kwp": kwp, "geracao_mensal": ger, "economia_mensal": round(ger * tar, 2) if tar else 0,
            "economia_anual": round(ger * tar * 12, 2) if tar else 0}


# ------------------------------------------------------------------ gerar o PDF
def _nome_pdf(p) -> str:
    return re.sub(r'[\\/:*?"<>|]', "-", f"Entrega Técnica Completa {p['codigo']} {p['cliente']}".strip())[:150] + ".pdf"


def _pdf_local(tab, ref, ext="pdf") -> Path | None:
    d = config.db_path().parent / "entregas" / f"{tab}_{int(ref)}"
    if not d.is_dir():
        return None
    fs = sorted(d.glob(f"Entrega Técnica Completa*.{ext}"), key=lambda f: f.stat().st_mtime, reverse=True)
    return fs[0] if fs else None


def gerar(con, tab, ref, papel="admin") -> tuple[bytes, str, bool]:
    """Monta o PDF, guarda no sistema e copia para a pasta escolhida do projeto no Drive. (pdf, nome, foi para o Drive)."""
    from . import entrega_pdf
    tudo = obter(con, tab, ref, papel)
    tudo["notas_xml"] = {r["id"]: r["xml_path"] for r in con.execute(
        "SELECT id, xml_path FROM fiscal_notas WHERE vinc_tab=? AND vinc_ref=?", (tab, int(ref)))}
    fotos = lambda nome: caminho_foto(tab, ref, nome)      # noqa: E731
    pdf = entrega_pdf.montar(con, tudo, fotos)
    ppt = entrega_pdf.montar(con, tudo, fotos, "pptx")       # 30/11/2026: o mesmo relatório em PowerPoint, para ajustes
    p = tudo["projeto"]
    nome = _nome_pdf(p)
    nome_ppt = nome[:-4] + ".pptx"
    (_dir(tab, ref) / nome).write_bytes(pdf)
    (_dir(tab, ref) / nome_ppt).write_bytes(ppt)
    no_drive = False
    pasta = pasta_projeto(tudo["dados"].get("pasta"))
    if pasta:
        try:
            (pasta / nome).write_bytes(pdf)
            (pasta / nome_ppt).write_bytes(ppt)
            no_drive = True
        except OSError:
            no_drive = False
    agora = dt.datetime.now().isoformat(timespec="seconds")
    with db.WRITE_LOCK:
        con.execute("INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, pdf_path, gerado_em, atualizado_em, design) "
                    "VALUES (?,?,?,?,?,?,?) ON CONFLICT(vinc_tab, vinc_ref) DO UPDATE SET pdf_path=excluded.pdf_path, "
                    "gerado_em=excluded.gerado_em, design=excluded.design",
                    (tab, int(ref), json.dumps(tudo["dados"], ensure_ascii=False), "drive" if no_drive else "sistema", agora, agora,
                     entrega_pdf.DESIGN))
        con.commit()
    return pdf, nome, no_drive


def reabrir(con, tab, ref, motivo, papel="admin") -> dict:
    """Desfaz a entrega gerada (2/12/2026): volta a "não gerada" com textos, fotos e aceite mantidos; o PDF e o PPT saem do
    sistema e da pasta do projeto no Drive (para não circular versão errada); o projeto volta ao app de campo.
    Só financeiro/admin/master, com motivo, e fica na trilha."""
    if not _financeiro(papel):
        raise PermissionError("Só o financeiro, o administrador ou um master desfaz uma entrega técnica.")
    motivo = str(motivo or "").strip()[:300]
    if len(motivo) < 5:
        raise ValueError("Escreva o motivo para desfazer a entrega.")
    projeto(con, tab, ref)
    r = con.execute("SELECT gerado_em, pdf_path FROM entregas_tecnicas WHERE vinc_tab=? AND vinc_ref=?", (tab, int(ref))).fetchone()
    if not r or not r["gerado_em"]:
        raise ValueError("Esta entrega ainda não foi gerada.")
    # só os arquivos que o próprio sistema gerou (mesmo nome do local), nunca outros da pasta do projeto
    locais = [f for ext in ("pdf", "pptx") for f in _dir(tab, ref).glob(f"Entrega Técnica Completa*.{ext}")]
    nomes = {f.name for f in locais} | {_nome_pdf(projeto(con, tab, ref)), _nome_pdf(projeto(con, tab, ref))[:-4] + ".pptx"}
    apagados = []
    pasta = pasta_projeto(_dados(con, tab, ref).get("pasta"))
    for f in locais + ([pasta / n for n in nomes] if pasta else []):
        try:
            if f.is_file():
                f.unlink()
                apagados.append(("drive/" if pasta and f.parent == pasta else "") + f.name)
        except OSError:
            pass                                   # arquivo aberto no Drive: a entrega reabre mesmo assim; a tela avisa
    no_drive = [n for n in nomes if pasta and (pasta / n).is_file()]
    with db.WRITE_LOCK:
        con.execute("UPDATE entregas_tecnicas SET gerado_em=NULL, pdf_path=NULL, atualizado_em=? WHERE vinc_tab=? AND vinc_ref=?",
                    (dt.datetime.now().isoformat(timespec="seconds"), tab, int(ref)))
        trilha.registrar(con, "desfazer_entrega", "entregas_tecnicas", f"{tab}:{int(ref)}",
                         {"gerado_em": r["gerado_em"]}, {"gerado_em": None, "motivo": motivo, "arquivos_apagados": apagados})
        con.commit()
    try:                                           # o projeto volta ao app de campo já na próxima busca (na hora)
        from . import campo_app
        campo_app._ACORDAR.set()
    except Exception:
        pass
    return {**obter(con, tab, ref, papel), "nao_apagados": no_drive}


def refazer_design_antigo(con) -> int:
    """Entregas já geradas num visual anterior são refeitas no atual, uma vez (30/11/2026): mesmo conteúdo, fotos e datas;
    o PDF novo substitui o do sistema e a cópia na pasta do projeto no Drive. A data "gerado em" original é mantida.
    Uma que falhar (projeto apagado, pasta fora do ar) fica para a próxima abertura."""
    from . import entrega_pdf
    feitas = 0
    linhas = con.execute("SELECT vinc_tab, vinc_ref, gerado_em FROM entregas_tecnicas WHERE gerado_em IS NOT NULL "
                         "AND COALESCE(design, 1) < ?", (entrega_pdf.DESIGN,)).fetchall()
    for r in linhas:
        try:
            gerar(con, r["vinc_tab"], r["vinc_ref"])
        except Exception as e:                      # noqa: BLE001 — uma entrega com problema não segura as outras
            print(f"Entrega técnica {r['vinc_tab']} {r['vinc_ref']}: não refeita no visual novo ({e})")
            continue
        with db.WRITE_LOCK:
            con.execute("UPDATE entregas_tecnicas SET gerado_em=? WHERE vinc_tab=? AND vinc_ref=?",
                        (r["gerado_em"], r["vinc_tab"], r["vinc_ref"]))
            con.commit()
        feitas += 1
    return feitas


def pdf_salvo(con, tab, ref) -> tuple[bytes, str]:
    projeto(con, tab, ref)
    f = _pdf_local(tab, ref)
    if not f:
        raise ValueError("A entrega ainda não foi gerada.")
    return f.read_bytes(), f.name


def ppt_salvo(con, tab, ref) -> tuple[bytes, str]:
    """O PowerPoint da última geração (para ajustes; não volta para o sistema: um novo "Gerar" refaz os dois)."""
    projeto(con, tab, ref)
    f = _pdf_local(tab, ref, "pptx")
    if not f:
        raise ValueError("Gere a entrega de novo para ter a versão em PowerPoint.")
    return f.read_bytes(), f.name
