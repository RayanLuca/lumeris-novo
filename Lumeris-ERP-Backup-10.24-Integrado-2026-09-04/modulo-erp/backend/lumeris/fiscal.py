"""Bloco Fiscal: emissão de NFS-e (municipal de Sorocaba ou Padrão Nacional) e NF-e de produto (SEFAZ), recebimento de
notas contra os CNPJs, certificados A1 e integrações (APIs, webhooks).

Estado atual: tudo pronto para ligar as APIs. Sem integração ativa, a nota é preparada e validada aqui e emitida no site
(prefeitura / Emissor Nacional / emissor da NF-e); depois é registrada como "emitida fora", o que marca o projeto com NF.
As integrações entram por PROVEDORES (adaptadores): cada um declara o que precisa (certificado A1 ou token) e implementa
emitir / consultar / cancelar / distribuir. Os que ainda não foram ligados respondem "pronto para vincular".

Organização (desde 16/11/2026), sempre usada como fiscal.<nome> pelo resto do sistema:
  fiscal_regras.py      regras e tabelas fixas, sem banco (situações, operações da NF-e, CNPJ/CPF, cálculo dos valores)
  fiscal_cadastros.py   cadastros e SQL deles (empresa, modelos, produtos, certificado, integrações, tomadores, eventos)
  fiscal_provedores.py  adaptadores dos provedores e webhook
  fiscal_recebidas.py   notas recebidas (XML, manifestação, contas a pagar, distribuição)
  fiscal_produtos.py    produtos da NF-e: regras fiscais por NCM / exceção do produto, sugestões das compras, planilha
  fiscal.py (este)      notas emitidas (validar, salvar, emitir, registrar, cancelar), ligação com estoque e projetos,
                        painel e opções; registra os adaptadores da SEFAZ e da NFS-e Nacional no fim do arquivo
"""
from __future__ import annotations

import base64
import datetime as dt
import re
from pathlib import Path

from . import db
from . import fiscal_produtos as _fprod          # produtos da NF-e e regras fiscais por NCM (17/11/2026)
from . import fiscal_regras as _fregras
from .util import norm_empresa, num, parse_date
# regras e tabelas fixas (sem banco): ficam em fiscal_regras.py; continuam disponíveis como fiscal.<nome>
from .fiscal_regras import (  # noqa: F401
    ABERTAS, CADASTRO_NOTAS, CADASTRO_REV, CAMPOS_EMPRESA, CATEGORIAS_VENDA, CENTRO_VENDA, EMITIDAS, EMPRESAS, FINALIDADES,
    MANIFESTACOES, MODELO_NFE_LUMERIS, MODELOS_INICIAIS, OPERACOES_NFE, PADRAO_EMPRESA, PROVEDORES, SERVICOS, STATUS,
    TEXTO_ISENCAO_PR, TEXTO_ISENCAO_SP, TEXTO_SIMPLES, _agora, _cat, _fiscal_produto, _jl, _js, _v, aliquotas_ibs_cbs, calcular,
    cnpj_ok, cpf_ok, doc_ok, operacao_da_nota, operacoes_nfe, pendencias_empresa, so_digitos)
# cadastros e acesso aos dados: ficam em fiscal_cadastros.py; continuam disponíveis como fiscal.<nome>
from .fiscal_cadastros import (  # noqa: F401
    _dir, _guardar_tomador, _integracao, cliente_do_projeto, _lembrar_produtos, _semear_modelos, certificado, empresa_cfg, evento, excluir_modelo,
    integracoes, modelos, produtos_venda, remover_certificado, salvar_certificado, salvar_empresa, salvar_integracao,
    salvar_modelo, salvar_produto_fiscal, tomadores)
# provedores (adaptadores) e webhook: ficam em fiscal_provedores.py; ADAPTADORES é o mesmo dicionário de lá
from .fiscal_provedores import ADAPTADORES, ASSINATURAS, _Adaptador, adaptador, registrar_webhook  # noqa: F401
# notas recebidas: ficam em fiscal_recebidas.py; continuam disponíveis como fiscal.<nome>
from .fiscal_recebidas import (  # noqa: F401
    _tem_tabela, ciencia_automatica, creditos_ibs_cbs, distribuir, enviar_estoque, fila_estoque, gerar_contas, importar_lote, importar_xml, manifestar, recebidas,
    marcar_credito, pdf_recebida, salvar_xml_recebido, xml_recebida)
# apuração do IBS/CBS, simulador por projeto e agenda da reforma: ficam em fiscal_reforma.py (19/11/2026)
from .fiscal_reforma import agenda_reforma, apuracao_ibs_cbs, salvar_apuracao, simular_projeto  # noqa: F401,E402


class NaoEncontrado(ValueError):
    """Registro que não existe (o servidor responde 404). É um ValueError: quem já tratava ValueError continua igual."""


def _centro_venda(con, emp):
    """Centro da venda sem projeto, um por empresa: o custo vai para a DRE (15 · CMV – Estoque) da empresa que vendeu."""
    nome = CENTRO_VENDA if emp == "ILUMINAR" else f"{CENTRO_VENDA} – {emp.title()}"
    r = con.execute("SELECT id FROM estoque_centros WHERE nome=?", (nome,)).fetchone()
    if r:
        return r["id"]
    with db.WRITE_LOCK:
        cid = con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", (nome, 15, emp)).lastrowid
        con.commit()
    return cid


def _baixar_estoque(con, n, numero, data):
    """Saída no estoque dos produtos da NF-e: para o projeto da nota ou, sem projeto, para o centro de vendas."""
    from . import estoque
    alvo = f'{n["vinc_tab"]}:{n["vinc_ref"]}' if n.get("vinc_tab") in estoque.PROJ_TABS and n.get("vinc_ref") else f'centro:{_centro_venda(con, n["empresa"])}'
    ids = []
    for i in n.get("itens") or []:
        if str(i.get("item_id") or "").isdigit() and num(i.get("qtd")) > 0:
            ids.append(estoque.salvar_saida(con, {"item_id": int(i["item_id"]), "qtd": i["qtd"], "data": data.isoformat(), "destino": alvo,
                                                  "destino_texto": f'Venda NF-e {numero} · {(n.get("tomador") or {}).get("nome") or ""}'.strip(),
                                                  "obs": f"NF-e {numero}", "quem": "Fiscal"}))
    if ids:
        with db.WRITE_LOCK:
            con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", (_js({**(n.get("servico") or {}), "saidas_estoque": ids}), n["id"]))
            con.commit()
        evento(con, n["id"], None, "estoque", f"Baixa no estoque: {len(ids)} produto(s).")
    return ids


def validar(con, nota) -> dict:
    """Confere a nota antes de emitir: erros impedem; avisos só alertam."""
    erros, avisos = [], []
    emp = norm_empresa(nota.get("empresa"), "ILUMINAR")
    cfg = empresa_cfg(con, emp)
    tipo = nota.get("tipo")
    serv = "nfe" if tipo == "NFE" else "nfse"
    for f in pendencias_empresa(cfg, serv):
        erros.append(f"Configuração fiscal da {emp.title()}: falta {f}.")
    t = nota.get("tomador") or {}
    doc = so_digitos(t.get("cpf_cnpj"))
    if not (t.get("nome") or "").strip():
        erros.append("Tomador/destinatário: informe o nome.")
    if not doc:
        erros.append("Tomador/destinatário: informe o CPF ou CNPJ.")
    elif not doc_ok(doc):
        erros.append("Tomador/destinatário: CPF/CNPJ inválido (confira os dígitos).")
    if t.get("email") and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", t["email"]):
        avisos.append("E-mail do tomador parece inválido: a nota não chegará por e-mail.")
    precisa_end = tipo == "NFE" or len(doc) == 14
    if precisa_end:
        for k, rot in (("logradouro", "endereço"), ("numero", "número"), ("bairro", "bairro"), ("cep", "CEP"),
                       ("cod_municipio", "código IBGE do município"), ("uf", "UF")):
            if not str(t.get(k) or "").strip():
                (erros if tipo == "NFE" else avisos).append(f"Tomador: falta {rot}.")
    if t.get("cep") and len(so_digitos(t["cep"])) != 8:
        erros.append("Tomador: CEP deve ter 8 dígitos.")
    if t.get("cod_municipio") and len(so_digitos(t["cod_municipio"])) != 7:
        erros.append("Tomador: código IBGE do município deve ter 7 dígitos.")
    v = calcular(nota, cfg)
    _avisos_reforma(cfg, v, avisos, erros)
    if tipo == "NFE":
        itens = nota.get("itens") or []
        if not itens:
            erros.append("Inclua pelo menos um produto.")
        simples = cfg.get("crt") == "1"
        mesma_uf = (t.get("uf") or cfg.get("uf") or "").upper() == (cfg.get("uf") or "").upper()
        op = operacao_da_nota(nota, cfg)
        if op["ref"] and len(so_digitos((nota.get("servico") or {}).get("ref_chave"))) != 44:
            erros.append(f'{op["nome"]}: informe a chave de acesso (44 dígitos) da nota referenciada.')
        if t.get("ind_ie") == "1" and not str(t.get("ie") or "").strip():
            erros.append("Destinatário contribuinte de ICMS: informe a inscrição estadual.")
        if not mesma_uf and str(t.get("ind_ie") or "9") == "9" and op["tp"] == 1 and not simples:
            uf = (t.get("uf") or "").upper()
            du = _fregras.difal_uf(cfg, uf)
            if not du["confirmada"]:
                erros.append(f"Venda a consumidor final de {uf}: há DIFAL do ICMS para {uf} (EC 87/2015). Confirme a alíquota interna "
                             f"de {uf} (sugestão {du['interna']:g}% + FCP {du['fcp']:g}%) em Configuração fiscal › NF-e › DIFAL.")
            elif v.get("difal") or v.get("difal_fcp"):
                brl = lambda x: f"R$ {num(x):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")     # noqa: E731
                avisos.append(f"DIFAL para {uf}: ICMS {brl(v.get('difal'))} + FCP {brl(v.get('difal_fcp'))} — pague a GNRE "
                              "(a mercadoria deve circular com a guia paga, salvo inscrição no estado de destino).")
        elif simples and not mesma_uf and str(t.get("ind_ie") or "9") == "9" and op["tp"] == 1:
            avisos.append(f"Simples Nacional vendendo a consumidor de {(t.get('uf') or '').upper()}: confira com a contabilidade o "
                          "DIFAL do destino (o sistema não calcula para o Simples).")
        for n, i in enumerate(itens, 1):
            p = f"Produto {n}"
            if not (i.get("descricao") or "").strip():
                erros.append(f"{p}: informe a descrição.")
            if len(so_digitos(i.get("ncm"))) != 8:
                erros.append(f"{p}: NCM deve ter 8 dígitos.")
            cf = so_digitos(i.get("cfop"))
            if len(cf) != 4:
                erros.append(f"{p}: CFOP deve ter 4 dígitos.")
            elif op["tp"] == 1 and cf[0] in "123":
                erros.append(f"{p}: CFOP {cf} é de entrada, mas a operação {op['nome']} é de saída.")
            elif op["tp"] == 0 and cf[0] in "567":
                erros.append(f"{p}: CFOP {cf} é de saída, mas a operação {op['nome']} é de entrada.")
            elif cf[0] in "1256" and (cf[0] in "15") != mesma_uf:
                erros.append(f"{p}: CFOP {cf} é de operação {'dentro' if cf[0] in '15' else 'fora'} do estado, mas o destino é {'o mesmo' if mesma_uf else 'outro'} estado.")
            cst = so_digitos(i.get("cst"))
            if simples and len(cst) != 3:
                erros.append(f"{p}: empresa do Simples usa CSOSN (3 dígitos, ex.: 102).")
            if cst in ("60", "500") and str(t.get("ind_ie") or "9") != "9":
                _, st_orig = _fprod.com_st_retido(con, i)
                if st_orig is None:
                    avisos.append(f"{p}: ICMS-ST retido vai zerado — a nota de compra deste produto não informa o ST retido.")
            if simples and cst == "101" and str(t.get("ind_ie") or "9") == "9":
                avisos.append(f"{p}: cliente não contribuinte do ICMS — sai como CSOSN 102, sem crédito (a SEFAZ não aceita 101 nesse caso).")
            elif simples and cst == "101" and num(i.get("p_cred_sn")) <= 0 and num(cfg.get("nfe_p_cred_sn")) <= 0:
                erros.append(f"{p}: CSOSN 101 precisa do % de crédito do Simples — preencha em Configuração fiscal > NF-e da {emp.title()}.")
            if not simples and len(cst) != 2:
                erros.append(f"{p}: empresa do regime normal usa CST do ICMS (2 dígitos, ex.: 00).")
            if num(i.get("qtd")) <= 0 or num(i.get("v_unit")) <= 0:
                erros.append(f"{p}: quantidade e valor unitário devem ser maiores que zero.")
            # ICMS para outro estado: alíquota interestadual (12% / 7% / 4% importado), não a interna da regra
            if not simples and cst in _fprod.CST_COM_ALIQ and not mesma_uf and op["tp"] == 1:
                esperada = _fprod.aliq_icms_operacao(18, cfg.get("uf"), t.get("uf"), i.get("origem"))
                if abs(num(i.get("aliq_icms")) - esperada) > 0.001:
                    erros.append(f"{p}: venda de {(cfg.get('uf') or 'SP').upper()} para {(t.get('uf') or '').upper()} usa ICMS de "
                                 f"{esperada:g}% (alíquota interestadual{', mercadoria importada' if esperada == 4 else ''}), não "
                                 f"{num(i.get('aliq_icms')):g}%.")
            # produto do estoque: só vende com a regra fiscal completa (cadastro em Configuração fiscal › Produtos)
            rr = _fprod.regra_do_item(con, i.get("item_id"), emp, cfg)
            if rr and rr["pendencias"]:
                erros.append(f"{p} ({(i.get('descricao') or '').strip()[:40]}): sem regra fiscal completa da {emp.title()} — falta "
                             f"{', '.join(rr['pendencias'])}. Complete no cadastro do produto.")
            elif rr:
                rv = rr["valores"]
                dif = [ROT for k, ROT in (("ncm", "NCM"), ("cst", "CST/CSOSN"), ("cest", "CEST"))
                       if so_digitos(rv.get(k)) and so_digitos(i.get(k)) != so_digitos(rv.get(k))]
                if dif:
                    avisos.append(f"{p}: {', '.join(dif)} desta nota diferente do cadastro do produto. Confira.")
            if so_digitos(i.get("ncm")).startswith("854143") and cst not in ("40", "41", "300", "400"):
                avisos.append(f"{p}: módulo fotovoltaico (NCM 8541.43) costuma ter isenção de ICMS (Conv. ICMS 101/97). Confira o CST com a contabilidade.")
        parc = (nota.get("servico") or {}).get("parcelas") or []
        if parc:
            if any(not parse_date(x.get("vencimento")) or num(x.get("valor")) <= 0 for x in parc):
                erros.append("Parcelas: informe o vencimento e o valor de cada uma.")
            elif abs(v["parcelas"] - v["total"]) > 0.009:
                erros.append(f"Parcelas somam R$ {v['parcelas']:.2f}, diferente do total da nota (R$ {v['total']:.2f}).")
    else:
        s = nota.get("servico") or {}
        if not (s.get("descricao") or "").strip():
            erros.append("Descreva o serviço prestado.")
        if num(s.get("valor")) <= 0:
            erros.append("Informe o valor do serviço.")
        if cfg.get("crt") == "1" and any(num(x) for x in (s.get("retencoes") or {}).values() if x not in (None, "")):
            avisos.append("Empresa do Simples Nacional normalmente não sofre retenção de PIS/COFINS/CSLL/IR. Confira antes de emitir.")
        if cfg.get("crt") == "1" and num(v.get("aliq_iss")) <= 0:
            avisos.append("Simples Nacional: informe a alíquota efetiva de ISS do mês (faixa do DAS), se a prefeitura pedir.")
        if cfg.get("crt") == "1" and (nota.get("padrao") or cfg.get("nfse_padrao")) == "nacional" and num(cfg.get("nfse_p_tot_trib_sn")) <= 0:
            erros.append(f"Simples Nacional: preencha o “% total de tributos do Simples” (alíquota efetiva do DAS) em "
                         f"Configuração fiscal › NFS-e da {emp.title()} — a NFS-e Nacional exige.")
        # 19/11/2026: o aviso de "confira a retenção" em toda nota PJ saiu — a Iluminar não sofre retenção (usuário).
        # Fica o contrário: retenção preenchida numa nota de empresa configurada sem retenção.
        if cfg.get("crt") != "1" and not (cfg.get("retencoes") or {}) and any(
                num(x) for x in (s.get("retencoes") or {}).values() if x not in (None, "")):
            avisos.append("Esta nota tem retenção federal, mas a empresa está configurada sem retenção. Confira antes de emitir.")
    _conferir_tabelas_oficiais(nota, cfg, v, avisos)
    integ = _integracao(con, emp, serv)
    cert = certificado(con, emp)
    if integ and integ["ativo"] and "certificado" in PROVEDORES[integ["provedor"]]["precisa"]:
        if not cert:
            erros.append("Falta o certificado A1 da empresa.")
        elif cert["situacao"] == "vencido":
            erros.append("O certificado A1 da empresa está vencido.")
    ligada = bool(integ and integ["ativo"] and integ["provedor"] not in ("manual", "xml"))
    if ligada and integ["ambiente"] == "homologacao":      # o ambiente que vale é o da integração (17/11/2026)
        avisos.append("Ambiente de HOMOLOGAÇÃO (teste): a nota não tem valor fiscal.")
    confirmar = _conferir_repeticao(con, nota, emp, doc, v, erros)
    if tipo == "NFE" and not nota.get("vinc_tab"):
        # 19/11/2026 (auditoria da linha 64): venda SEM projeto entra na DRE como venda de mercadorias; se for de um
        # projeto, a receita contaria duas vezes (projeto + linha 64)
        proj = _projeto_do_cliente(con, doc, t.get("nome"))
        if proj:
            confirmar.append(f"Este cliente tem o projeto {proj}. Se a venda é desse projeto, ESCOLHA O PROJETO na nota: sem ele, "
                             "a venda entra na DRE como venda de mercadorias (linha 64) e soma de novo com a receita do projeto.")
    avisos.extend(confirmar)
    envio = {"ligada": ligada, "ambiente": integ["ambiente"] if ligada else None,
             "destino": PROVEDORES.get(integ["provedor"], {}).get("nome") if ligada else None}
    return {"erros": erros, "avisos": avisos, "valores": v, "pode_emitir": not erros, "confirmar": confirmar, "envio": envio}


def _conferir_tabelas_oficiais(nota, cfg, v, avisos):
    """23/11/2026: códigos do IBS/CBS, NCM e NBS contra as tabelas oficiais da Receita e valores contra a calculadora
    oficial (se estiver rodando). Só AVISA — nunca impede a emissão (decisão do usuário)."""
    from . import fiscal_tabelas
    fz = (nota.get("servico") or {}).get("fiscal") or {}
    vistos = set()
    if nota.get("tipo") == "NFE":
        for n, i in enumerate(nota.get("itens") or [], 1):
            for p in fiscal_tabelas.problemas(i.get("ibs_cst") or fz.get("ibs_cst"), i.get("cclasstrib") or fz.get("cclasstrib"),
                                              ncm=i.get("ncm"), documento="NF-e"):
                if p not in vistos:
                    vistos.add(p)
                    avisos.append(f"Produto {n}: {p}")
    else:
        for p in fiscal_tabelas.problemas(fz.get("ibs_cst"), fz.get("cclasstrib"), nbs=fz.get("nbs"), documento="NFS-e"):
            avisos.append(f"Serviço: {p}")
    try:
        avisos.extend(fiscal_tabelas.conferir(nota, cfg, v))
    except Exception as e:                    # o conferente nunca pode travar a conferência da nota
        avisos.append(f"Calculadora oficial da Receita: não consegui conferir ({str(e)[:120]}).")


def _avisos_reforma(cfg, v, avisos, erros):
    """IBS/CBS a partir de 2027 (19/11/2026): alíquota da CBS ainda provisória, imposto por fora e Simples no DAS."""
    a = aliquotas_ibs_cbs(cfg)
    if a["teste"]:
        return
    if a.get("futuro"):
        avisos.append(f"{a['ano']}: o IBS sobe a partir de 2029 e o sistema ainda usa as alíquotas de 2027–2028. Confira com a "
                      "contabilidade antes de emitir.")
    if a["cobrado"]:
        if a["provisoria"]:
            avisos.append(f"CBS de {a['cbs']:g}% é PROVISÓRIA (o Senado fixa a alíquota de 2027 até 15/12/2026). Quando sair a "
                          "resolução, informe em Configuração fiscal › Reforma tributária.")
        brl = lambda x: f"R$ {num(x):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")      # noqa: E731
        avisos.append(f"Imposto por fora: o cliente paga {brl(v.get('total'))} = valor {brl(v.get('vnf', v.get('valor_servicos')))} "
                      f"+ CBS {brl(v.get('cbs'))} + IBS {brl(v.get('ibs'))}.")
    elif a["simples_das"] and a.get("sn_cbs", 0) <= 0:
        (erros if v.get("total_produtos") is not None else avisos).append(
            "Simples Nacional em 2027: preencha as alíquotas efetivas de CBS e IBS do DAS (informadas pela contabilidade) em "
            "Configuração fiscal › Reforma tributária" + (" — a NF-e leva a composição do DAS (NT 2026.005)." if v.get("total_produtos") is not None else "."))


def _projeto_do_cliente(con, doc, nome):
    """Projeto de instalação/manutenção do mesmo cliente (CPF/CNPJ do cadastro do cliente da nota ou nome)."""
    from .dre import _projeto_do_cliente as busca
    data = {t: [dict(r) for r in con.execute(f"SELECT id_projeto, cliente FROM {t}")] for t in ("instalacao", "manutencao")}
    return busca(data, doc, nome)


DIAS_DUPLICIDADE = 60
TIPOS_NOTA = {"NFSE": "NFS-e", "NFE": "NF-e"}
_TABS_PROJETO = ("instalacao", "manutencao", "continua", "seguros")


def _conferir_repeticao(con, nota, emp, doc, v, erros) -> list:
    """Travas contra prejuízo (16/11/2026): nota parecida já feita, projeto já faturado e empresa trocada.
    Devolve os alertas que a pessoa precisa confirmar ("Sei que é outra nota") na tela final; empresa diferente da do
    projeto vai direto para `erros` (bloqueia)."""
    out = []
    nid = int(nota["id"]) if str(nota.get("id") or "").isdigit() else 0
    total = round(num(v.get("total")), 2)
    corte = (dt.date.today() - dt.timedelta(days=DIAS_DUPLICIDADE)).isoformat()
    if doc and total > 0:
        for r in con.execute("SELECT * FROM fiscal_notas WHERE empresa=? AND id<>? AND status IN ('pronta','enviada','autorizada','emitida_fora') "
                             "AND substr(COALESCE(data_emissao, criado_em),1,10)>=?", (emp, nid, corte)):
            o = _nota_row(r)
            if so_digitos(o["tomador"].get("cpf_cnpj")) == doc and abs(round(num(o["valores"].get("total")), 2) - total) < 0.005:
                quando = parse_date(o.get("data_emissao") or o.get("criado_em"))
                rs = f"{total:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
                out.append(f"Possível duplicidade: já existe a {TIPOS_NOTA.get(o['tipo'], o['tipo'])} "
                           f"{('nº ' + o['numero']) if o.get('numero') else '(sem número)'} de {quando:%d/%m/%Y} "
                           f"({STATUS.get(o['status'], o['status']).lower()}) para este cliente com o mesmo valor (R$ {rs}).")
    tab, ref = nota.get("vinc_tab"), nota.get("vinc_ref")
    if tab in _TABS_PROJETO and str(ref or "").isdigit():
        from . import projetos as pj
        r = con.execute(f"SELECT * FROM {tab} WHERE id=?", (int(ref),)).fetchone()
        if r:
            r = dict(r)
            emp_proj = norm_empresa(r.get("empresa"), "ILUMINAR")
            if emp_proj != emp:
                erros.append(f"O projeto escolhido é da {emp_proj.title()}, mas a nota está saindo pela {emp.title()}. "
                             f"Troque o modelo ou o projeto.")
            outras = con.execute("SELECT numero, status FROM fiscal_notas WHERE vinc_tab=? AND vinc_ref=? AND id<>? "
                                 "AND status IN ('pronta','enviada','autorizada','emitida_fora')", (tab, int(ref), nid)).fetchall()
            if outras:
                out.append(f"Este projeto já tem nota no sistema ({', '.join(('nº ' + x['numero']) if x['numero'] else STATUS.get(x['status'], x['status']).lower() for x in outras)}). Confira se não é a mesma.")
            elif tab != "seguros" and pj.nf_emitida(tab, r):
                out.append("Este projeto já está marcado com NF emitida no cadastro. Confira se não é a mesma nota.")
    return out


# ------------------------------------------------------------------ notas emitidas
def _nota_row(r) -> dict:
    d = dict(r)
    for k in ("tomador", "servico", "itens", "valores"):
        d[k] = _jl(d.get(k), {} if k != "itens" else [])
    d["status_rotulo"] = STATUS.get(d["status"], d["status"])
    return d


def notas(con, filtros=None):
    f = filtros or {}
    sql, a = "SELECT * FROM fiscal_notas WHERE 1=1", []
    for k in ("empresa", "tipo", "status"):
        if f.get(k):
            sql += f" AND {k}=?"
            a.append(f[k])
    if f.get("mes"):
        sql += " AND substr(COALESCE(data_emissao, criado_em),1,7)=?"
        a.append(f["mes"])
    return [_nota_row(r) for r in con.execute(sql + " ORDER BY COALESCE(data_emissao, criado_em) DESC, id DESC", a)]


def nota(con, nid):
    r = con.execute("SELECT * FROM fiscal_notas WHERE id=?", (nid,)).fetchone()
    if not r:
        raise NaoEncontrado("Nota não encontrada.")
    d = _nota_row(r)
    d["eventos"] = [dict(e) for e in con.execute("SELECT * FROM fiscal_eventos WHERE nota_id=? ORDER BY id DESC", (nid,))]
    return d


def pdf_emitida(con, nid):
    """PDF da nota emitida, como o das recebidas (23/11/2026): o PDF anexado, se houver; senão gerado do XML
    autorizado (DANFE para NF-e, DANFSe para NFS-e Nacional e Sorocaba, que usa o mesmo leiaute). Devolve (bytes, nome)."""
    from .fiscal_recebidas import _nome_arquivo
    n = nota(con, nid)
    # 25/11/2026: com XML, sai o PDF no visual da marca da empresa (logo, cores e QR Code — nota_marca.py);
    # o PDF anexado fica para a nota sem XML (registrada à mão)
    nome = _nome_arquivo(n.get("data_emissao"), n.get("numero"), (n.get("tomador") or {}).get("nome"), "pdf")
    if n.get("xml_path") and Path(n["xml_path"]).exists():
        from . import danfe, danfse
        gerador = danfse if n.get("tipo") == "NFSE" else danfe
        return gerador.gerar(Path(n["xml_path"]).read_text(encoding="utf-8"), n.get("status") == "cancelada",
                             marca=n.get("empresa")), nome
    if n.get("pdf_path") and Path(n["pdf_path"]).exists():
        return Path(n["pdf_path"]).read_bytes(), nome
    raise ValueError("Esta nota não tem XML nem PDF no sistema. Anexe o PDF em “Registrar emitida” ou baixe no site da nota.")


def salvar_nota(con, d, nid=None):
    emp = norm_empresa(d.get("empresa"), "ILUMINAR")
    tipo = "NFE" if d.get("tipo") == "NFE" else "NFSE"
    cfg = empresa_cfg(con, emp)
    if nid:
        atual = nota(con, nid)
        if atual["status"] in EMITIDAS + ("enviada", "cancelada"):
            raise ValueError("Nota já emitida/enviada não pode ser alterada. Para corrigir, cancele e emita outra (ou carta de correção na NF-e).")
    padrao = "sefaz" if tipo == "NFE" else (cfg.get("nfse_padrao") or "municipal")
    if tipo == "NFE":                       # frete, desconto e natureza da NF-e ficam junto do bloco "servico"
        s0 = d.get("servico") or {}
        d = {**d, "servico": {**s0, "frete": d.get("frete", s0.get("frete")), "desconto_nfe": d.get("desconto", s0.get("desconto_nfe")),
                              "natureza": d.get("natureza", s0.get("natureza"))}}
    v = calcular({**d, "tipo": tipo}, cfg)
    vals = (emp, tipo, padrao, _js(d.get("tomador") or {}), _js(d.get("servico") or {}), _js(d.get("itens") or []), _js(v),
            d.get("vinc_tab") or None, int(d["vinc_ref"]) if str(d.get("vinc_ref") or "").isdigit() else None,
            (d.get("info_adicional") or "").strip() or None, parse_date(d.get("competencia")).isoformat() if parse_date(d.get("competencia")) else None)
    with db.WRITE_LOCK:
        if nid:
            if con.execute("UPDATE fiscal_notas SET empresa=?, tipo=?, padrao=?, tomador=?, servico=?, itens=?, valores=?, vinc_tab=?, vinc_ref=?, "
                           "info_adicional=?, competencia=?, status='rascunho', atualizado_em=? WHERE id=? AND status IN (?,?,?)",
                           vals + (_agora(), nid) + ABERTAS).rowcount != 1:          # foi emitida/enviada enquanto se editava
                raise ValueError("Nota já emitida/enviada não pode ser alterada. Para corrigir, cancele e emita outra (ou carta de correção na NF-e).")
        else:
            nid = con.execute("INSERT INTO fiscal_notas (empresa, tipo, padrao, tomador, servico, itens, valores, vinc_tab, vinc_ref, info_adicional, "
                              "competencia, status, criado_em, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'rascunho', ?, ?)",
                              vals + (_agora(), _agora())).lastrowid
        con.commit()
    _guardar_tomador(con, d.get("tomador") or {})
    if tipo == "NFE":
        _lembrar_produtos(con, d.get("itens"), emp)
    return nid


def _mudar_status(con, nid, status, de=None, **campos):
    """Troca a situação. Com `de`, só troca se a situação atual estiver entre elas (troca atômica no banco) e devolve
    quantas linhas mudou: 0 = outra requisição chegou antes."""
    sets = ", ".join(f"{k}=?" for k in campos)
    filtro, args = "", ()
    if de:
        filtro, args = f" AND status IN ({','.join('?' * len(de))})", tuple(de)
    with db.WRITE_LOCK:
        n = con.execute(f"UPDATE fiscal_notas SET status=?{', ' + sets if sets else ''}, atualizado_em=? WHERE id=?{filtro}",
                        (status, *campos.values(), _agora(), nid, *args)).rowcount
        con.commit()
    return n


def emitir(con, nid, confirmado=False):
    """`confirmado`: a pessoa marcou "Sei que é outra nota" na tela final; sem isso, nota parecida com outra já feita
    (mesmo cliente e valor, ou projeto já faturado) não sai."""
    n = nota(con, nid)
    if n["status"] in EMITIDAS:
        raise ValueError("Esta nota já foi emitida.")
    val = validar(con, n)
    if not val["pode_emitir"]:
        raise ValueError("Corrija antes de emitir: " + " ".join(val["erros"][:4]))
    if val["confirmar"] and not confirmado:
        raise ValueError("Confira antes de emitir: " + " ".join(val["confirmar"]) + " Se for outra nota, confirme na tela de conferência.")
    serv = "nfe" if n["tipo"] == "NFE" else "nfse"
    if val["valores"] != (n.get("valores") or {}):
        # valores recalculados na data de hoje: nota salva em dez/2026 e emitida em 2027 sai (e fica) com o IBS/CBS de 2027
        with db.WRITE_LOCK:
            con.execute("UPDATE fiscal_notas SET valores=? WHERE id=? AND status IN (?,?,?)", (_js(val["valores"]), nid) + ABERTAS)
            con.commit()
        n["valores"] = val["valores"]
    ad = adaptador(con, n["empresa"], serv)
    if ad is None:
        if not _mudar_status(con, nid, "pronta", de=ABERTAS):
            raise ValueError("Esta nota já foi emitida ou enviada.")
        evento(con, nid, None, "validada", "Nota conferida e pronta. Sem integração ativa: emita no site e registre como emitida.")
        return {"status": "pronta", "mensagem": "Nota pronta e conferida. Como ainda não há integração ativa, emita no site "
                + ("da SEFAZ / emissor de NF-e" if serv == "nfe" else "da Prefeitura de Sorocaba" if n["padrao"] == "municipal" else "do Emissor Nacional")
                + " e depois use “Registrar emitida”."}
    # reserva: só quem trocar para "enviada" chama o provedor (a mesma nota nunca vai 2 vezes à prefeitura/SEFAZ)
    if not _mudar_status(con, nid, "enviada", de=ABERTAS):
        raise ValueError("Esta nota já está sendo enviada ou já foi emitida.")
    try:
        r = ad.emitir(n)                  # adaptador real: devolve status, número, chave, protocolo…
    except Exception:
        _mudar_status(con, nid, n["status"], de=("enviada",))     # não foi: volta para a situação de antes
        raise
    _mudar_status(con, nid, r.get("status", "enviada"), **{k: r[k] for k in ("numero", "chave", "protocolo", "retorno", "xml_path", "pdf_path",
                                                                             "data_emissao", "codigo_verificacao", "link") if k in r})
    evento(con, nid, None, "enviada", r.get("retorno") or "Enviada ao provedor.")
    if r.get("status") == "autorizada":
        _pos_autorizacao(con, nid)
    if r.get("status") == "autorizada" and not r.get("mensagem"):
        r["mensagem"] = (f"Autorizada: nº {r.get('numero')}" + (f", protocolo {r['protocolo']}" if r.get("protocolo") else "")
                         + ". Baixe o PDF na nota para enviar ao cliente.")
    elif r.get("status") == "rejeitada":
        den = (r.get("retorno") or "").startswith("DENEGADA")
        r["mensagem"] = ("A nota NÃO foi autorizada. " + (r.get("retorno") or "")
                         + (f" O nº {r.get('numero')} fica registrado como denegado na SEFAZ." if den
                            else " Corrija e emita de novo — o mesmo número é reaproveitado."))
    return r


def consultar(con, nid):
    """Botão "Consultar situação": nota enviada sem resposta -> pergunta à SEFAZ / Sistema Nacional e, se saiu,
    registra como autorizada (nunca emite outra). Nota autorizada -> confere a situação lá."""
    n = nota(con, nid)
    serv = "nfe" if n["tipo"] == "NFE" else "nfse"
    ad = adaptador(con, n["empresa"], serv)
    if ad is None:
        raise ValueError("Esta empresa não tem a emissão ligada: confira a nota no site onde ela foi emitida.")
    if n["status"] in ABERTAS + ("enviada",):
        if not (n.get("servico") or {}).get("tentativa"):
            return {"mensagem": "Esta nota não tem envio pendente: pode conferir e emitir normalmente."}
        r = ad.recuperar(n)
        if not r:
            return {"mensagem": "A nota anterior NÃO chegou à " + ("SEFAZ" if serv == "nfe" else "prefeitura/Sistema Nacional")
                    + ": pode emitir de novo com segurança."}
        _mudar_status(con, nid, "autorizada", **{k: r[k] for k in ("numero", "chave", "protocolo", "retorno", "xml_path", "data_emissao", "link")
                                                  if k in r})
        evento(con, nid, None, "enviada", r.get("retorno"))
        _pos_autorizacao(con, nid)
        return {"mensagem": f"A nota já estava autorizada: nº {r.get('numero')}. Registrada no sistema — não emita de novo.", "status": "autorizada"}
    if n["status"] == "autorizada" and n.get("chave"):
        r = ad.consultar(n)
        if serv == "nfe":
            txt = {"100": "autorizada", "101": "CANCELADA", "110": "DENEGADA", "150": "autorizada"}.get(str(r.get("cStat")), "")
            return {"mensagem": f"SEFAZ: {r.get('cStat')} – {r.get('motivo')}" + (f" (nota {txt} lá)." if txt else "")}
        return {"mensagem": "Sistema Nacional: " + (r.get("retorno") or "")}
    return {"mensagem": f"Nota {n['status_rotulo'].lower()}: nada a consultar."}


def registrar_emitida(con, nid, d):
    """Nota emitida fora do sistema (site da prefeitura, Emissor Nacional ou emissor da NF-e): guarda número, data e
    arquivos e, se pedido, marca o projeto vinculado com NF emitida e o valor da NF."""
    n = nota(con, nid)
    numero = str(d.get("numero") or "").strip()
    data = parse_date(d.get("data_emissao"))
    if not numero or not data:
        raise ValueError("Informe o número e a data de emissão da nota.")
    campos = {"numero": numero, "data_emissao": data.isoformat(), "codigo_verificacao": (d.get("codigo_verificacao") or "").strip() or None,
              "chave": so_digitos(d.get("chave")) or None, "link": (d.get("link") or "").strip() or None}
    if data.year != dt.date.today().year or data.year >= 2027:
        # IBS/CBS pelo ano da emissão (19/11/2026): nota emitida no site em outro ano fica com as alíquotas daquele ano
        campos["valores"] = _js(calcular(n, empresa_cfg(con, n["empresa"]), data))
    for k, ext in (("pdf", "pdf"), ("xml", "xml")):
        if d.get(f"{k}_base64"):
            p = _dir("emitidas", n["empresa"].lower()) / f"{data:%Y-%m}_{n['tipo'].lower()}_{re.sub(r'[^0-9A-Za-z]', '', numero)}.{ext}"
            p.write_bytes(base64.b64decode(d[f"{k}_base64"]))
            campos[f"{k}_path"] = str(p)
    # só quem trocar a situação faz o resto (evento, projeto, baixa no estoque): registrar 2 vezes não baixa 2 vezes
    if not _mudar_status(con, nid, "emitida_fora", de=ABERTAS + ("enviada",), **campos):
        raise ValueError("Esta nota já foi registrada como emitida (ou foi cancelada).")
    evento(con, nid, None, "emitida_fora", f"Registrada como emitida no site: nº {numero} de {data:%d/%m/%Y}.")
    if d.get("atualizar_projeto", True) and n.get("vinc_tab") and n.get("vinc_ref"):
        _marcar_projeto(con, n, numero)
    if d.get("baixa_estoque") and n["tipo"] == "NFE" and operacao_da_nota(n, empresa_cfg(con, n["empresa"]))["tp"] == 1:
        _baixar_estoque(con, n, numero, data)
    return nota(con, nid)


def _pos_autorizacao(con, nid):
    """Nota autorizada pela integração (emissão direta ou recuperada pelo Consultar): faz o mesmo que o "Registrar
    emitida" — marca o projeto com NF emitida e, na NF-e de venda SEM projeto, dá baixa no estoque (com projeto o
    material sai pela retirada do projeto). Corrigido em 17/11/2026: a NF-e nº 1 da Lumeris não marcou o projeto."""
    n = nota(con, nid)
    if n.get("vinc_tab") and n.get("vinc_ref"):
        _marcar_projeto(con, n, n.get("numero"))
    elif n["tipo"] == "NFE" and not (n.get("servico") or {}).get("saidas_estoque") \
            and operacao_da_nota(n, empresa_cfg(con, n["empresa"]))["tp"] == 1:
        try:
            _baixar_estoque(con, n, n.get("numero"), parse_date(n.get("data_emissao")) or dt.date.today())
        except ValueError as e:                # nota já autorizada: a falta de saldo não desfaz nada, só avisa
            evento(con, nid, None, "estoque", f"Baixa no estoque NÃO feita: {e} Faça a saída manualmente.")


def _marcar_projeto(con, n, numero):
    from . import tables
    t, ref = n["vinc_tab"], n["vinc_ref"]
    if t in ("instalacao", "manutencao"):
        # "valor da NF" do projeto = soma das NOTAS DE SERVIÇO emitidas (19/11/2026). A NF-e (mercadoria) não sobrescreve
        # mais: os impostos do projeto saem de cada nota (impostos_por_projeto), não deste campo.
        upd = {"status_nf": "EMITIDA"}
        if n["tipo"] == "NFSE":
            upd["valor_nf"] = round(sum(num((x.get("valores") or {}).get("total")) for x in notas(con, {"tipo": "NFSE"})
                                        if x["status"] in EMITIDAS and x.get("vinc_tab") == t and str(x.get("vinc_ref")) == str(ref)), 2) or None
        tables.update(con, t, ref, upd)
    elif t == "continua":
        tables.update(con, t, ref, {"status_nf": "EMITIDA", "nf": numero})
    evento(con, n["id"], None, "projeto", f"Projeto marcado com NF emitida ({t} #{ref}).")


def cancelar(con, nid, motivo, desmarcar_projeto=False):
    n = nota(con, nid)
    if len((motivo or "").strip()) < 15:
        raise ValueError("Escreva o motivo do cancelamento (mínimo 15 caracteres, exigência da SEFAZ/prefeitura).")
    if n["status"] in ABERTAS:
        with db.WRITE_LOCK:
            apagou = con.execute(f"DELETE FROM fiscal_notas WHERE id=? AND status IN ({','.join('?' * len(ABERTAS))})", (nid, *ABERTAS)).rowcount
            con.commit()
        if not apagou:
            raise ValueError("Esta nota já foi excluída ou mudou de situação. Atualize a tela.")
        return {"excluida": True}
    # só quem trocar para "cancelada" faz o estorno no estoque e desmarca o projeto
    if not _mudar_status(con, nid, "cancelada", de=EMITIDAS + ("enviada",), retorno=motivo.strip()):
        raise ValueError("Esta nota já foi cancelada.")
    ad = adaptador(con, n["empresa"], "nfe" if n["tipo"] == "NFE" else "nfse")
    if ad is not None and n["status"] == "autorizada":
        try:
            ad.cancelar({**n, "motivo": motivo.strip()})
        except Exception:
            _mudar_status(con, nid, n["status"], de=("cancelada",), retorno=n.get("retorno"))   # não cancelou no provedor: volta
            raise
    evento(con, nid, None, "cancelada", f"Cancelamento registrado: {motivo.strip()}")
    saidas = (n.get("servico") or {}).get("saidas_estoque") or []
    if saidas:                                  # venda cancelada: os produtos voltam para o estoque
        from . import estoque
        for sid in saidas:
            estoque.excluir_saida(con, sid)
        evento(con, nid, None, "estoque", f"Estorno no estoque: {len(saidas)} produto(s) voltaram.")
    if desmarcar_projeto and n.get("vinc_tab") in ("instalacao", "manutencao", "continua") and n.get("vinc_ref"):
        from . import tables
        tables.update(con, n["vinc_tab"], n["vinc_ref"], {"status_nf": "NÃO EMITIDA"})
    return nota(con, nid)


def carta_correcao(con, nid, texto):
    """Carta de correção (CC-e) de NF-e autorizada pelo sistema. Guarda a sequência e o histórico na nota."""
    n = nota(con, nid)
    if n["tipo"] != "NFE" or n["status"] != "autorizada":
        raise ValueError("Carta de correção só para NF-e autorizada pelo sistema (NFS-e: cancele e emita outra).")
    if adaptador(con, n["empresa"], "nfe") is None:
        raise ValueError("A emissão de NF-e desta empresa não está ligada: faça a carta de correção no site da SEFAZ.")
    from . import nfe_emissao
    cces = list((n.get("servico") or {}).get("cce") or [])
    r = nfe_emissao.carta_correcao(con, n, texto, len(cces) + 1)
    cces.append({"seq": len(cces) + 1, "texto": r["texto"], "protocolo": r["protocolo"], "data": _agora(), "xml_path": r["xml_path"]})
    with db.WRITE_LOCK:
        srv = {**(nota(con, nid).get("servico") or {}), "cce": cces}
        con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", (_js(srv), nid))
        con.commit()
    evento(con, nid, None, "cce", f"Carta de correção nº {len(cces)} registrada (protocolo {r['protocolo']}): {r['texto']}")
    return nota(con, nid)


# NT 2023.002 v1.02 (Ajustes SINIEF 38 e 40/2026): AC, BA e SP não têm mais o serviço de inutilização desde 11/11/2026
# (homologação e produção) — a SEFAZ responde 998 "Serviço Desativado". Número pulado não precisa ser inutilizado.
# Confirmado na homologação da SEFAZ-SP em 19/11/2026.
UF_SEM_INUTILIZACAO = ("AC", "BA", "SP")
SEM_INUTILIZACAO = ("Em São Paulo não existe mais inutilização de NF-e desde 11/11/2026 (Ajuste SINIEF 40/2026, NT 2023.002): "
                    "número pulado não precisa ser inutilizado — basta seguir a numeração.")


def inutilizar(con, emp, d):
    """Inutiliza números da NF-e que não foram usados (pulados). Fica registrado em fiscal_eventos (nota_id vazio)."""
    emp = norm_empresa(emp, "ILUMINAR")
    if (empresa_cfg(con, emp).get("uf") or "SP").upper() in UF_SEM_INUTILIZACAO:
        raise ValueError(SEM_INUTILIZACAO)
    if adaptador(con, emp, "nfe") is None:
        raise ValueError("A emissão de NF-e desta empresa não está ligada: inutilize no site da SEFAZ.")
    ini, fim = int(num(d.get("inicio"))), int(num(d.get("fim") or d.get("inicio")))
    usados = [r[0] for r in con.execute("SELECT numero FROM fiscal_notas WHERE empresa=? AND tipo='NFE' AND status IN (?,?,?)",
                                        (emp, "autorizada", "emitida_fora", "cancelada"))
              if str(r[0] or "").isdigit() and ini <= int(r[0]) <= fim]
    if usados:
        raise ValueError(f"Os números {', '.join(map(str, usados))} já foram usados em notas: não dá para inutilizar.")
    from . import nfe_emissao
    cfg = empresa_cfg(con, emp)
    r = nfe_emissao.inutilizar(con, emp, d.get("serie") or cfg.get("nfe_serie") or 1, ini, fim, d.get("motivo") or "")
    evento(con, None, None, "inutilizacao", f"{emp}: NF-e série {d.get('serie') or cfg.get('nfe_serie') or 1} nº {ini}"
           + (f" a {fim}" if fim != ini else "") + f" inutilizado(s) (protocolo {r['protocolo']}).")
    return r


def duplicar(con, nid):
    n = nota(con, nid)
    return salvar_nota(con, {k: n[k] for k in ("empresa", "tipo", "tomador", "servico", "itens", "info_adicional")})


def projetos_para_nota(con):
    """Cadastros que geram nota: instalação, manutenção, manutenção contínua e ISS/IMS, com o valor sugerido."""
    from . import projetos as pj
    p = db.get_params(con)
    out = []
    for tab, idk, rot in (("instalacao", "id_projeto", "Instalação"), ("manutencao", "id_projeto", "Manutenção"),
                          ("continua", "id_contrato", "Preventiva"), ("seguros", "numero", "Seguro/Monitoramento")):
        for r in con.execute(f"SELECT * FROM {tab} ORDER BY id DESC"):
            r = dict(r)
            if tab == "continua" and str(r.get("status") or "").upper() == "PAGO" and r.get("nf"):
                continue
            out.append({"valor": f"{tab}:{r['id']}", "tab": tab, "id": r["id"], "tipo": rot,
                        "rotulo": f'{r.get(idk) or ""} {r.get("cliente") or ""}'.strip(), "cliente": r.get("cliente"),
                        "codigo": str(r.get(idk) or "").strip(),
                        "empresa": norm_empresa(r.get("empresa"), "ILUMINAR"), "status_nf": r.get("status_nf"),
                        "valor_nf": round(pj.base_nf(tab, r), 2), "nf_emitida": pj.nf_emitida(tab, r) if tab != "seguros" else False})
    return out


PLANILHA_COLUNAS = [("Nº NF", 9), ("DATA", 12), ("FORNECEDOR", 42), ("CIDADE", 18), ("ESTADO", 8), ("TIPO NF", 11),
                    ("CNPJ/CPF CLIENTE", 22), ("VALOR", 16), ("IE / MN", 20), ("STATUS", 11), ("PDF", 30), ("NF", 30)]
TIPO_NF = {"NFSE": "Serviço", "NFE": "Produto"}      # mesmo rótulo da planilha das recebidas


def _pdf_emitida_ao_lado(con, n):
    """PDF da nota emitida gravado ao lado do XML, para o link do Excel abrir a nota (25/11/2026). Sem XML, o PDF anexado
    em "Registrar emitida". Só gera de novo se faltar ou se o XML for mais novo; cancelada ganha arquivo com a marca."""
    if n.get("xml_path") and Path(n["xml_path"]).exists():
        xml = Path(n["xml_path"])
        pdf = xml.with_name(xml.stem + ("_CANCELADA" if n.get("status") == "cancelada" else "") + ".pdf")
        if not pdf.exists() or pdf.stat().st_mtime < xml.stat().st_mtime:
            dados, _ = pdf_emitida(con, n["id"])
            tmp = pdf.with_name(pdf.name + ".gerando")
            tmp.write_bytes(dados)
            tmp.replace(pdf)
        return pdf
    if n.get("pdf_path") and Path(n["pdf_path"]).exists():
        return Path(n["pdf_path"])
    return None


def planilha_notas(con, mes, links_locais=True) -> bytes:
    """Relação das notas do mês no formato da planilha de controle (17/11/2026). Desde 25/11/2026: uma aba por empresa
    (antes, uma por empresa e tipo), coluna TIPO NF (Serviço = NFS-e, Produto = NF-e) e link do PDF antes do NF.
    Emitidas e canceladas, total das emitidas no fim. IE / MN = centro de custo (código do projeto); NF = link da nota ou
    o arquivo XML guardado."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    import io
    from .danfe import _doc as _fmt
    projs = {p["valor"]: p["codigo"] for p in projetos_para_nota(con)}
    fina = Side(style="thin", color="9A9A9A")
    borda = Border(top=fina, bottom=fina, left=fina, right=fina)
    cinza = PatternFill("solid", fgColor="D9D9D9")
    n_col = len(PLANILHA_COLUNAS)
    link = Font(color="0563C1", underline="single")
    wb = Workbook()
    wb.remove(wb.active)
    for emp in EMPRESAS:
        ws = wb.create_sheet(emp.title())
        ws.append([c for c, _ in PLANILHA_COLUNAS])
        for k, (_, w) in enumerate(PLANILHA_COLUNAS, 1):
            c = ws.cell(row=1, column=k)
            c.font, c.fill, c.border = Font(bold=True), cinza, borda
            c.alignment = Alignment(horizontal="center", vertical="center")
            ws.column_dimensions[c.column_letter].width = w
        ns = [n for n in notas(con, {"empresa": emp})
              if n["status"] in EMITIDAS + ("cancelada",) and (n.get("data_emissao") or "")[:7] == mes]
        ns.sort(key=lambda n: (n.get("data_emissao") or "", int(so_digitos(n.get("numero")) or 0)))
        total = 0.0
        for n in ns:
            t = n.get("tomador") or {}
            valor = num((n.get("valores") or {}).get("total"))
            emitida = n["status"] in EMITIDAS
            total += valor if emitida else 0
            d = n.get("data_emissao") or ""
            cc = projs.get(f"{n.get('vinc_tab')}:{n.get('vinc_ref')}", "") if n.get("vinc_tab") else ""
            ws.append([int(so_digitos(n.get("numero")) or 0) or n.get("numero"), f"{d[8:10]}/{d[5:7]}/{d[:4]}" if d else "",
                       t.get("nome") or "", t.get("municipio") or "", (t.get("uf") or "").upper(), TIPO_NF.get(n.get("tipo"), ""),
                       _fmt(t.get("cpf_cnpj")), valor, cc, "Emitida" if emitida else "Cancelada", "", ""])
            r = ws.max_row
            try:                                 # PDF para ver a nota (25/11/2026)
                pdf = _pdf_emitida_ao_lado(con, n)
            except (OSError, ValueError) as e:
                pdf = None
                ws.cell(row=r, column=n_col - 1, value="PDF não gerado")
                print(f"  Aviso: PDF da nota emitida {n.get('numero')} não gerado ({e}).", flush=True)
            if pdf:
                c = ws.cell(row=r, column=n_col - 1, value=pdf.name)
                if links_locais:
                    c.hyperlink, c.font = pdf.as_uri(), link
            local = Path(n["xml_path"]) if n.get("xml_path") and Path(n["xml_path"]).exists() else None
            alvo = n.get("link") or (local.as_uri() if local and links_locais else "")
            if alvo:
                c = ws.cell(row=r, column=n_col, value="Abrir nota" if n.get("link") else local.name)
                c.hyperlink, c.font = alvo, link
            elif local:
                ws.cell(row=r, column=n_col, value=local.name)
            for k in range(1, n_col + 1):
                c = ws.cell(row=r, column=k)
                c.border = borda
                if k in (1, 2, 4, 5, 6, 9, 10):
                    c.alignment = Alignment(horizontal="center")
                if not emitida:
                    c.font = Font(color="9C0006", strike=k == 8)
            ws.cell(row=r, column=8).number_format = 'R$ #,##0.00'
        if not ns:
            ws.append(["", "", f"Nenhuma nota da {emp.title()} em {mes[5:7]}/{mes[:4]}."])
        ws.append([])
        r = ws.max_row + 1
        ws.cell(row=r, column=7, value="TOTAL EMITIDO").font = Font(bold=True)
        c = ws.cell(row=r, column=8, value=round(total, 2))
        c.font, c.number_format, c.fill, c.border = Font(bold=True), 'R$ #,##0.00', cinza, borda
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = f"A1:{ws.cell(row=1, column=n_col).column_letter}{max(2, len(ns) + 1)}"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# 25/11/2026: sem CBS, IBS, manifestação, estoque e conta a pagar (pedido do usuário); link do PDF antes do XML
RECEBIDAS_COLUNAS = [("Nº NF", 9), ("DATA", 12), ("FORNECEDOR", 42), ("CNPJ", 20), ("TIPO NF", 11), ("CIDADE", 18), ("ESTADO", 8),
                     ("VALOR", 16), ("STATUS", 11), ("PDF", 30), ("XML", 30)]      # TIPO NF: NFS-e = Serviço, NF-e = Produto


def _pdf_ao_lado(con, r):
    """PDF (DANFE/DANFSe) da nota recebida gravado ao lado do XML, para o link do Excel abrir a nota (25/11/2026).
    Só gera se ainda não existe ou se o XML é mais novo; nota cancelada ganha outro arquivo, já com a marca."""
    xml = Path(r["xml_path"])
    pdf = xml.with_name(xml.stem + ("_CANCELADA" if r.get("situacao") == "cancelada" else "") + ".pdf")
    if not pdf.exists() or pdf.stat().st_mtime < xml.stat().st_mtime:
        dados, _ = pdf_recebida(con, r["id"])
        tmp = pdf.with_name(pdf.name + ".gerando")
        tmp.write_bytes(dados)
        tmp.replace(pdf)
    return pdf


def _cidade_emitente(xml_path):
    """Cidade e UF do fornecedor, lidas do XML guardado (o resumo da nota não as tem)."""
    try:
        from . import nfe
        raiz = nfe.xml_seguro(Path(xml_path).read_bytes())
        ns = {"n": "http://www.portalfiscal.inf.br/nfe"}
        e = raiz.find(".//n:emit/n:enderEmit", ns)
        if e is None:
            return "", ""
        return ((e.findtext("n:xMun", "", ns) or "").strip().title(), (e.findtext("n:UF", "", ns) or "").strip().upper())
    except (OSError, ValueError, AttributeError):
        return "", ""


def planilha_recebidas(con, mes) -> bytes:
    """Relação das notas RECEBIDAS do mês (18/11/2026), no mesmo formato da planilha das emitidas: uma aba por empresa,
    total no fim (canceladas pelo emitente em vermelho, fora do total). NF = arquivo XML guardado."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    import io
    from .danfe import _doc as _fmt
    fina = Side(style="thin", color="9A9A9A")
    borda = Border(top=fina, bottom=fina, left=fina, right=fina)
    cinza = PatternFill("solid", fgColor="D9D9D9")
    n_col = len(RECEBIDAS_COLUNAS)
    todas = [r for r in recebidas(con) if (r.get("emissao") or "")[:7] == mes]
    wb = Workbook()
    wb.remove(wb.active)
    grupos = [(emp, [r for r in todas if (r.get("empresa") or "") == emp]) for emp in EMPRESAS]
    outros = [r for r in todas if (r.get("empresa") or "") not in EMPRESAS]
    if outros:
        grupos.append(("OUTRO CNPJ", outros))
    for emp, ns in grupos:
        ws = wb.create_sheet(emp.title())
        ws.append([c for c, _ in RECEBIDAS_COLUNAS])
        for k, (_, w) in enumerate(RECEBIDAS_COLUNAS, 1):
            c = ws.cell(row=1, column=k)
            c.font, c.fill, c.border = Font(bold=True), cinza, borda
            c.alignment = Alignment(horizontal="center", vertical="center")
            ws.column_dimensions[c.column_letter].width = w
        ns.sort(key=lambda r: (r.get("emissao") or "", int(so_digitos(r.get("numero")) or 0)))
        total = 0.0
        for r in ns:
            valida = r.get("situacao") != "cancelada"
            total += num(r.get("valor")) if valida else 0
            d = r.get("emissao") or ""
            cid, uf = _cidade_emitente(r["xml_path"]) if r.get("xml_path") else ("", "")
            ws.append([int(so_digitos(r.get("numero")) or 0) or r.get("numero"), f"{d[8:10]}/{d[5:7]}/{d[:4]}" if d else "",
                       r.get("emitente") or "", _fmt(r.get("emitente_cnpj")), "Serviço" if r.get("tipo") == "NFSE" else "Produto",
                       cid, uf, num(r.get("valor")), "Válida" if valida else "Cancelada", "", ""])
            row = ws.max_row
            if r.get("xml_path") and Path(r["xml_path"]).exists():
                links = [(n_col, Path(r["xml_path"]))]
                try:                             # PDF para visualizar a nota, antes do XML (25/11/2026)
                    links.insert(0, (n_col - 1, _pdf_ao_lado(con, r)))
                except (OSError, ValueError) as e:
                    ws.cell(row=row, column=n_col - 1, value="PDF não gerado")
                    print(f"  Aviso: PDF da nota recebida {r.get('numero')} não gerado ({e}).", flush=True)
                for col, arq in links:
                    c = ws.cell(row=row, column=col, value=arq.name)
                    c.hyperlink, c.font = arq.as_uri(), Font(color="0563C1", underline="single")
            for k in range(1, n_col + 1):
                c = ws.cell(row=row, column=k)
                c.border = borda
                if k in (1, 2, 4, 5, 6, 7, 9):
                    c.alignment = Alignment(horizontal="center")
                if not valida:
                    c.font = Font(color="9C0006", strike=k == 8)
            ws.cell(row=row, column=8).number_format = 'R$ #,##0.00'
        if not ns:
            ws.append(["", "", f"Nenhuma nota recebida da {emp.title()} em {mes[5:7]}/{mes[:4]}."])
        ws.append([])
        row = ws.max_row + 1
        ws.cell(row=row, column=7, value="TOTAL").font = Font(bold=True)
        c = ws.cell(row=row, column=8, value=round(total, 2))
        c.font, c.number_format, c.fill, c.border = Font(bold=True), 'R$ #,##0.00', cinza, borda
        ws.freeze_panes = "A2"
        ws.auto_filter.ref = f"A1:{ws.cell(row=1, column=n_col).column_letter}{max(2, len(ns) + 1)}"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


PROJETOS_NOTA = ("instalacao", "manutencao", "continua", "seguros")


def impostos_por_projeto(con) -> dict:
    """Impostos REAIS de cada projeto, tirados das notas emitidas ligadas a ele (19/11/2026, auditoria da linha 64).
    {(tab, id): {"nfse": soma NFS-e, "nfe": soma NF-e de venda, "base": nfse + nfe (base do PIS/COFINS/DAS),
                 "iss": ISS das NFS-e, "icms": ICMS das NF-e, "ibs": …, "cbs": …, "notas": [ids]}}
    Antes, a última nota emitida sobrescrevia o "valor da NF" do projeto: com NFS-e (serviço) + NF-e (kit), o ISS saía
    sobre a mercadoria e o PIS/COFINS só sobre uma das notas. Devolução de venda de projeto entra em vendas_para_dre."""
    out, cfgs = {}, {}
    for n in notas(con):
        if n["status"] not in EMITIDAS or n.get("vinc_tab") not in PROJETOS_NOTA or not n.get("vinc_ref"):
            continue
        v = n.get("valores") or {}
        if n["tipo"] == "NFE":
            cfg = cfgs.setdefault(n["empresa"], empresa_cfg(con, n["empresa"]))
            op = operacao_da_nota(n, cfg)
            if not (op.get("receita") and op["tp"] == 1):
                continue                          # remessa, retorno, devolução: não é venda do projeto
        x = out.setdefault((n["vinc_tab"], int(n["vinc_ref"])), {"nfse": 0.0, "nfe": 0.0, "base": 0.0, "iss": 0.0, "icms": 0.0,
                                                                  "ibs": 0.0, "cbs": 0.0, "notas": []})
        total = num(v.get("total"))
        if n["tipo"] == "NFSE":
            x["nfse"] += total
            x["iss"] += num(v.get("iss"))
        else:
            x["nfe"] += total
            x["icms"] += num(v.get("icms"))
        x["base"] += total
        x["ibs"] += num(v.get("ibs"))
        x["cbs"] += num(v.get("cbs"))
        x["notas"].append(n["id"])
    for x in out.values():
        for k in ("nfse", "nfe", "base", "iss", "icms", "ibs", "cbs"):
            x[k] = round(x[k], 2)
    return out


def vendas_para_dre(con) -> list:
    """NF-e de produto para a DRE, no mês da emissão:
    - venda SEM projeto -> receita (64) e ICMS (7) (com projeto a receita vem do cadastro do projeto, na entrega técnica);
    - devolução de venda (com ou sem projeto) -> devoluções (11) e estorno do ICMS (19/11/2026: antes a devolução de
      uma venda de projeto não aparecia em lugar nenhum).
    Remessa, retorno, compra etc. não são receita. Nota cancelada sai da DRE."""
    cfgs, out = {}, []
    for n in notas(con, {"tipo": "NFE"}):
        if n["status"] not in EMITIDAS or not n.get("data_emissao"):
            continue
        cfg = cfgs.setdefault(n["empresa"], empresa_cfg(con, n["empresa"]))
        op = operacao_da_nota(n, cfg)
        v = n.get("valores") or {}
        total, icms = num(v.get("total")), num(v.get("icms"))
        if op.get("receita") and op["tp"] == 1 and not n.get("vinc_tab"):
            linhas, base = [(64, total), (7, icms)], total
        elif op["chave"] == "devolucao_venda":
            linhas, base = [(11, total), (7, -icms)], -total
        else:
            continue
        out.append({"id": n["id"], "numero": n.get("numero"), "empresa": n["empresa"], "data": n["data_emissao"],
                    "linhas": [x for x in linhas if x[1]], "base_pis": base, "projeto": n.get("vinc_tab"),
                    "ibs": num(v.get("ibs")) * (1 if base >= 0 else -1), "cbs": num(v.get("cbs")) * (1 if base >= 0 else -1),
                    "tomador": (n.get("tomador") or {}).get("cpf_cnpj"), "cliente": (n.get("tomador") or {}).get("nome")})
    return out


# ------------------------------------------------------------------ painel
def painel(con, mes=None):
    mes = mes or dt.date.today().strftime("%Y-%m")
    ns = notas(con)
    empresas = []
    for emp in EMPRESAS:
        cfg = empresa_cfg(con, emp)
        cert = certificado(con, emp)
        doem = [n for n in ns if n["empresa"] == emp and n["status"] in EMITIDAS and (n.get("data_emissao") or "")[:7] == mes]
        integ = {i["servico"]: i for i in integracoes(con) if i["empresa"] == emp}
        emissao = [i for s, i in integ.items() if s in ("nfe", "nfse") and i["ativo"] and i["provedor"] != "manual"]
        empresas.append({     # ambiente = o das integrações de emissão ligadas (o campo da empresa não vale mais)
            "empresa": emp, "regime": cfg.get("regime"), "nfse_padrao": cfg.get("nfse_padrao"),
            "ambiente": "homologacao" if any(i["ambiente"] == "homologacao" for i in emissao) else ("producao" if emissao else None),
            "pendencias": {"nfse": pendencias_empresa(cfg, "nfse"), "nfe": pendencias_empresa(cfg, "nfe")},
            "certificado": cert, "integracoes": integ,
            "emitido_mes": round(sum(num((n.get("valores") or {}).get("total")) for n in doem), 2), "qtd_mes": len(doem)})
    rec = recebidas(con)
    return {"mes": mes, "empresas": empresas,
            "contagem": {s: sum(1 for n in ns if n["status"] == s) for s in STATUS},
            "recebidas_pendentes": sum(1 for r in rec if r["manifestacao"] == "pendente"),
            "recebidas_sem_conta": sum(1 for r in rec if not r["custo_ids"] and r["manifestacao"] != "nao_realizada"),
            "projetos_sem_nf": sum(1 for p in projetos_para_nota(con) if p["tab"] in ("instalacao", "manutencao") and not p["nf_emitida"]),
            "ultimas": ns[:8]}


def opcoes(con):
    return {"provedores": PROVEDORES, "status": STATUS, "manifestacoes": MANIFESTACOES, "empresas": {e: empresa_cfg(con, e) for e in EMPRESAS},
            "projetos": projetos_para_nota(con), "modelos": modelos(con), "produtos": produtos_venda(con),
            "operacoes": {e: operacoes_nfe(empresa_cfg(con, e)) for e in EMPRESAS}, "finalidades": FINALIDADES,
            "difal_sugerido": _fregras.DIFAL_SUGERIDO}


from . import sefaz as _sefaz          # noqa: E402  (ligação direta com a SEFAZ)
ADAPTADORES["sefaz"] = _sefaz.Adaptador
from . import nfse_nacional as _nacional   # noqa: E402  (NFS-e no Sistema Nacional, API de contribuintes)
ADAPTADORES["nacional"] = _nacional.Adaptador
ADAPTADORES["sorocaba"] = _nacional.Adaptador     # Sorocaba (DSF) usa a mesma API e DPS do nacional (17/11/2026)
