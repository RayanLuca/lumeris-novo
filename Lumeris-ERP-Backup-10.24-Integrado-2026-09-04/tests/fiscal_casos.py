"""Caracterização do bloco Fiscal: uma sequência fixa de operações (pelas rotas /api/fiscal/* e direto nas funções),
registrando o comportamento de HOJE, inclusive erros. Serve para provar que a divisão do fiscal.py em arquivos não mudou
nada. Cada caso recebe (fiscal, server, con) e é chamado pelo nome do módulo, então roda igual no código antigo e no novo.
Usado por test_fiscal_caracterizacao.py e pela comparação em dois processos (antigo x novo)."""
import base64
import json
import os
import re
import tempfile
from pathlib import Path

XML = """<?xml version="1.0"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe35261112345678000195550010000012341000012345">
  <ide><nNF>1234</nNF><serie>1</serie><dhEmi>2026-11-10T10:00:00-03:00</dhEmi></ide>
  <emit><CNPJ>12345678000195</CNPJ><xNome>FORNECEDOR SOLAR LTDA</xNome></emit>
  <dest><CNPJ>11444777000161</CNPJ><xNome>LUMERIS ENGENHARIA</xNome></dest>
  <det nItem="1"><prod><cProd>A1</cProd><xProd>CABO SOLAR 6MM</xProd><NCM>85444900</NCM><CFOP>5102</CFOP><uCom>M</uCom><qCom>100</qCom><vUnCom>5.00</vUnCom><vProd>500.00</vProd></prod></det>
  <total><ICMSTot><vProd>500.00</vProd><vNF>500.00</vNF></ICMSTot></total>
  <cobr><dup><nDup>001</nDup><dVenc>2026-12-10</dVenc><vDup>250.00</vDup></dup><dup><nDup>002</nDup><dVenc>2027-01-10</dVenc><vDup>250.00</vDup></dup></cobr>
</infNFe></NFe></nfeProc>"""
B64_XML = base64.b64encode(XML.encode()).decode()
TOMADOR = {"nome": "Cliente Teste", "cpf_cnpj": "529.982.247-25", "logradouro": "Rua B", "numero": "10", "bairro": "Centro",
           "cep": "18150000", "cod_municipio": "3552205", "uf": "SP", "ind_ie": "9", "email": "cliente@exemplo.com"}
EMPRESA_ILU = {"razao": "Iluminar Engenharia", "cnpj": "11222333000181", "im": "123", "ie": "123456789012", "logradouro": "Rua A",
               "numero": "1", "bairro": "Centro", "cep": "18000000", "nfse_cod_servico": "07.02", "cnae": "3321000"}


def R(metodo, caminho, corpo=None, q=None):
    return lambda f, s, con: s.route(metodo, caminho, dict(q or {}), json.loads(json.dumps(corpo or {})), con)


def _preparar(f, s, con):
    from lumeris import estoque, tables
    iid = estoque.salvar_item(con, {"nome": "INVERSOR X", "categoria": "ELETRICA", "saldo_inicial": 5, "custo_inicial": 1000})
    pid = tables.insert(con, "instalacao", {"id_projeto": "IE 0002-11-26", "cliente": "Cliente Teste", "venda_valor": 6000,
                                            "empresa": "ILUMINAR", "equipe": "Própria", "status_projeto": "EM ANDAMENTO"})
    return {"item": iid, "projeto": pid}


def _nfe(f, s, con):
    return s.route("POST", "fiscal/notas", {}, {"empresa": "ILUMINAR", "tipo": "NFE", "tomador": TOMADOR,
                                                "servico": {"operacao": "venda"}, "vinc_tab": "instalacao", "vinc_ref": 1,
                                                "itens": [{"item_id": 1, "descricao": "INVERSOR X", "ncm": "85044090", "cfop": "5102",
                                                           "cst": "00", "qtd": 2, "v_unit": 3000, "aliq_icms": 18}]}, con)


NFSE = {"empresa": "ILUMINAR", "tipo": "NFSE", "tomador": TOMADOR, "competencia": "2026-11-01",
        "servico": {"descricao": "Instalação de sistema fotovoltaico", "valor": 1000, "aliq_iss": 3}}


def _emitir_com_provedor_falso(f, s, con):
    """Integração ativa com adaptador falso: o dicionário ADAPTADORES tem que continuar sendo o mesmo do fiscal."""
    class Falso(f._Adaptador):
        def emitir(self, nota):
            return {"status": "autorizada", "numero": "900", "retorno": "ok falso"}
    f.ADAPTADORES["focus"] = Falso
    try:
        con.execute("UPDATE fiscal_integracoes SET ativo=1 WHERE empresa='ILUMINAR' AND servico='nfse'")
        con.commit()
        nid = s.route("POST", "fiscal/notas", {}, json.loads(json.dumps(NFSE)), con)["id"]
        return s.route("POST", f"fiscal/notas/{nid}/emitir", {}, {}, con)
    finally:
        f.ADAPTADORES.pop("focus", None)
        con.execute("UPDATE fiscal_integracoes SET ativo=0"); con.commit()


def _webhook(f, s, con):
    seg = next((i["webhook_segredo"] for i in f.integracoes(con) if i["servico"] == "nfse" and i.get("webhook_segredo")), None)
    a = f.registrar_webhook(con, "nfse", seg, b'{"ref": "1", "status": "autorizado"}')
    b = f.registrar_webhook(con, "nfse", seg, b'{"ref": "1", "status": "autorizado"}')
    return [a, b]


def _tabelas(f, s, con):
    out = {}
    for t, ordem in (("fiscal_notas", "id"), ("fiscal_eventos", "id"), ("fiscal_recebidas", "id"), ("fiscal_tomadores", "id"),
                     ("fiscal_modelos", "id"), ("fiscal_empresas", "empresa"), ("fiscal_integracoes", "empresa, servico"),
                     ("estoque_saidas", "id"), ("estoque_itens", "id"), ("custos", "id"), ("instalacao", "id")):
        out[t] = [dict(r) for r in con.execute(f"SELECT * FROM {t} ORDER BY {ordem}")]
    return out


CASOS = [
    ("preparar", _preparar),
    ("modelos (semeia)", lambda f, s, con: f.modelos(con)),
    ("GET fiscal (painel vazio)", R("GET", "fiscal")),
    ("PUT config/empresa ILUMINAR", R("PUT", "fiscal/config/empresa/ILUMINAR", EMPRESA_ILU)),
    ("PUT config/empresa LUMERIS", R("PUT", "fiscal/config/empresa/LUMERIS", {"cnpj": "11444777000161"})),
    ("PUT config/empresa cnpj inválido", R("PUT", "fiscal/config/empresa/LUMERIS", {"cnpj": "11444777000162"})),
    ("PUT config/integracao nfse focus", R("PUT", "fiscal/config/integracao", {"empresa": "ILUMINAR", "servico": "nfse", "provedor": "focus",
                                                                            "token": "tok-teste", "ambiente": "homologacao", "ativo": False})),
    ("PUT config/integracao inválida", R("PUT", "fiscal/config/integracao", {"empresa": "ILUMINAR", "servico": "xyz", "provedor": "focus"})),
    ("PUT config/produto 1", R("PUT", "fiscal/config/produto/1", {"ncm": "85044090", "cfop": "5102", "cst": "00", "aliq_icms": 18})),
    ("PUT config/produto ncm ruim", R("PUT", "fiscal/config/produto/1", {"ncm": "123"})),
    ("PUT config/operacoes", R("PUT", "fiscal/config/operacoes/ILUMINAR", {"nfe_operacoes": {"remessa": {"natureza": "Remessa p/ conserto",
                                                                                                         "variantes": [{"dentro": "5949"}]}}})),
    ("POST config/modelo", R("POST", "fiscal/config/modelo", {"nome": "Modelo teste", "empresa": "ILUMINAR", "tipo": "NFSE",
                                                             "servico": {"descricao": "Manutenção", "aliq_iss": 3}})),
    ("POST config/modelo NFSE válido", R("POST", "fiscal/config/modelo", {"nome": "Manutenção", "empresa": "ILUMINAR", "tipo": "NFSE",
                                                                         "padrao": True, "dados": {"cod_trib": "07.02", "aliq_iss": 3}})),
    ("POST config/modelo NFE cfop ruim", R("POST", "fiscal/config/modelo", {"nome": "Venda", "tipo": "NFE", "dados": {"cfop_dentro": "51"}})),
    ("POST config/modelo sem nome", R("POST", "fiscal/config/modelo", {"tipo": "NFE"})),
    ("PUT config/modelo 1", R("PUT", "fiscal/config/modelo/1", {"nome": "Modelo 1 alterado"})),
    ("PUT config/modelo 1 NFE", R("PUT", "fiscal/config/modelo/1", {"nome": "Modelo 1 alterado", "tipo": "NFE", "dados": {"ncm": "85044090"}})),
    ("DELETE config/modelo 1", R("DELETE", "fiscal/config/modelo/1")),
    ("POST config/certificado inválido", R("POST", "fiscal/config/certificado/ILUMINAR", {"nome": "c.pfx", "base64": base64.b64encode(b"x").decode(), "senha": "1"})),
    ("POST config/certificado vazio", R("POST", "fiscal/config/certificado/ILUMINAR", {"nome": "c.pfx", "base64": "", "senha": ""})),
    ("DELETE config/certificado", R("DELETE", "fiscal/config/certificado/ILUMINAR")),
    ("GET config", R("GET", "fiscal/config")),
    ("GET opcoes", R("GET", "fiscal/opcoes")),
    ("pendencias ILUMINAR nfse", lambda f, s, con: f.pendencias_empresa(f.empresa_cfg(con, "ILUMINAR"), "nfse")),
    ("pendencias LUMERIS nfe", lambda f, s, con: f.pendencias_empresa(f.empresa_cfg(con, "LUMERIS"), "nfe")),
    ("operacoes_nfe ILUMINAR", lambda f, s, con: f.operacoes_nfe(f.empresa_cfg(con, "ILUMINAR"))),
    ("documentos", lambda f, s, con: [f.cnpj_ok("11.222.333/0001-81"), f.cnpj_ok("11222333000182"), f.cpf_ok("529.982.247-25"),
                                      f.cpf_ok("111.111.111-11"), f.doc_ok("52998224725"), f.doc_ok("123"), f.so_digitos("a1.b2-3")]),
    ("POST validar NFSE", R("POST", "fiscal/validar", NFSE)),
    ("POST validar NFSE sem tomador", R("POST", "fiscal/validar", {**NFSE, "tomador": {}})),
    ("calcular NFSE", lambda f, s, con: f.calcular(json.loads(json.dumps(NFSE)), f.empresa_cfg(con, "ILUMINAR"))),
    ("POST notas NFSE", R("POST", "fiscal/notas", NFSE)),
    ("PUT notas/1", R("PUT", "fiscal/notas/1", {**NFSE, "servico": {**NFSE["servico"], "valor": 1200}})),
    ("GET notas", R("GET", "fiscal/notas")),
    ("GET notas/1", R("GET", "fiscal/notas/1")),
    ("POST notas/1/emitir (sem integração)", R("POST", "fiscal/notas/1/emitir")),
    ("POST notas/1/emitir de novo", R("POST", "fiscal/notas/1/emitir")),
    ("GET notas/1/arquivo/pdf", R("GET", "fiscal/notas/1/arquivo/pdf")),
    ("POST notas NFE com projeto", _nfe),
    ("POST validar NFE", lambda f, s, con: f.validar(con, f.nota(con, 2))),
    ("operacao_da_nota 2", lambda f, s, con: f.operacao_da_nota(f.nota(con, 2), f.empresa_cfg(con, "ILUMINAR"))),
    ("POST notas/2/registrar", R("POST", "fiscal/notas/2/registrar", {"numero": "77", "data_emissao": "2026-11-13", "baixa_estoque": True,
                                                                    "pdf_base64": base64.b64encode(b"%PDF-falso").decode()})),
    ("POST notas/2/registrar de novo", R("POST", "fiscal/notas/2/registrar", {"numero": "78", "data_emissao": "2026-11-13"})),
    ("GET notas/2/arquivo/pdf", R("GET", "fiscal/notas/2/arquivo/pdf")),
    ("POST notas/2/duplicar", R("POST", "fiscal/notas/2/duplicar")),
    ("PUT notas/2 emitida", R("PUT", "fiscal/notas/2", {"empresa": "ILUMINAR", "tipo": "NFE"})),
    ("POST notas/2/cancelar motivo curto", R("POST", "fiscal/notas/2/cancelar", {"motivo": "curto"})),
    ("POST notas/2/cancelar", R("POST", "fiscal/notas/2/cancelar", {"motivo": "Venda desfeita pelo cliente antes da entrega", "desmarcar_projeto": True})),
    ("POST notas/1/cancelar (pronta)", R("POST", "fiscal/notas/1/cancelar", {"motivo": "Rascunho feito por engano aqui"})),
    ("emitir com provedor falso", _emitir_com_provedor_falso),
    ("GET notas/999", R("GET", "fiscal/notas/999")),
    ("GET tomadores", R("GET", "fiscal/tomadores", q={"q": "Clien"})),
    ("POST recebidas/importar", R("POST", "fiscal/recebidas/importar", {"arquivos": [{"nome": "a.xml", "base64": B64_XML},
                                                                                     {"nome": "a.xml", "base64": B64_XML},
                                                                                     {"nome": "ruim.xml", "base64": base64.b64encode(b"<x/>").decode()}]})),
    ("POST recebidas/importar só válida", R("POST", "fiscal/recebidas/importar", {"arquivos": [{"nome": "a.xml", "base64": B64_XML}]})),
    ("GET recebidas", R("GET", "fiscal/recebidas")),
    ("GET recebidas filtro", R("GET", "fiscal/recebidas", q={"empresa": "LUMERIS", "q": "SOLAR"})),
    ("POST recebidas/1/manifestar", R("POST", "fiscal/recebidas/1/manifestar", {"tipo": "ciencia"})),
    ("POST recebidas/1/manifestar tipo ruim", R("POST", "fiscal/recebidas/1/manifestar", {"tipo": "xyz"})),
    ("POST recebidas/1/contas", R("POST", "fiscal/recebidas/1/contas", {"codigo": 15})),
    ("POST recebidas/1/contas de novo", R("POST", "fiscal/recebidas/1/contas", {"codigo": 15})),
    ("GET recebidas/1/xml", R("GET", "fiscal/recebidas/1/xml")),
    ("GET recebidas/99/xml", R("GET", "fiscal/recebidas/99/xml")),
    ("POST recebidas/distribuir", R("POST", "fiscal/recebidas/distribuir", {"empresa": "LUMERIS"})),
    ("ciencia_automatica", lambda f, s, con: [f.ciencia_automatica(con, "LUMERIS"), f.ciencia_automatica(con, "ILUMINAR")]),
    ("webhook 2x", _webhook),
    ("webhook segredo errado", lambda f, s, con: f.registrar_webhook(con, "nfse", "errado", b"{}")),
    ("vendas_para_dre", lambda f, s, con: f.vendas_para_dre(con)),
    ("projetos_para_nota", lambda f, s, con: f.projetos_para_nota(con)),
    ("produtos_venda", lambda f, s, con: f.produtos_venda(con)),
    ("GET painel mês", R("GET", "fiscal/painel", q={"mes": "2026-11"})),
    ("GET fiscal/xyz", R("GET", "fiscal/xyz")),
    ("tabelas no fim", _tabelas),
]


def executar(f, s, con):
    saida = []
    for nome, fn in CASOS:
        try:
            r = fn(f, s, con)
            if isinstance(r, tuple):
                r = {"__arquivo__": [r[1], r[2], len(r[0])]}
            elif isinstance(r, bytes):
                r = {"__bytes__": len(r)}
            saida.append((nome, ["ok", r]))
        except Exception as e:  # noqa: BLE001
            try:
                con.rollback()
            except Exception:  # noqa: BLE001
                pass
            saida.append((nome, ["erro", type(e).__name__, getattr(e, "status", None), str(e)]))
    return saida


_DT = re.compile(r"\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?")


def normalizar(obj, pasta_dados):
    """Tira o que muda a cada execução: hora exata, pasta temporária, segredos e tokens gerados na hora."""
    s = json.dumps(obj, ensure_ascii=False, sort_keys=True, default=str)
    s = s.replace(json.dumps(str(pasta_dados))[1:-1], "<DADOS>")
    s = s.replace(json.dumps(tempfile.gettempdir())[1:-1], "<TMP>")
    s = _DT.sub("<DATAHORA>", s)
    s = re.sub(r'("webhook_segredo": )"[^"]*"', r'\1"<SEGREDO>"', s)
    s = re.sub(r'("token": )"[^"]*"', r'\1"<TOKEN>"', s)
    s = re.sub(r'("\w*_cifrad[oa]": )"[^"]*"', r'\1"<CIFRADO>"', s)        # criptografia muda a cada gravação
    return json.loads(s)


def forma(res):
    """Resumo estável (não depende do dia): tipo e chaves, ou o erro."""
    if res[0] == "erro":
        return ["erro", res[1], res[2], re.sub(r"\d", "#", res[3])[:160]]
    r = res[1]
    if isinstance(r, dict):
        return ["dict", sorted(r.keys())]
    if isinstance(r, list):
        return ["list", len(r)]
    return [type(r).__name__, r if isinstance(r, (bool, int, str)) or r is None else None]


def ambiente_isolado():
    """Banco, configuração e pastas só deste teste. Devolve o que restaurar."""
    from lumeris import config
    antes = (config.CONFIG_FILE, os.environ.get("LUMERIS_DB"), os.environ.get("LUMERIS_BACKUP"))
    config.CONFIG_FILE = Path(tempfile.mkdtemp()) / "configuracao.json"
    config.CONFIG_FILE.write_text(json.dumps({"acesso_rede": False}), encoding="utf-8")
    os.environ["LUMERIS_DB"] = str(Path(tempfile.mkdtemp()) / "fiscal.db")
    os.environ["LUMERIS_BACKUP"] = tempfile.mkdtemp()
    return antes


def restaurar(antes):
    from lumeris import config
    config.CONFIG_FILE = antes[0]
    for k, v in zip(("LUMERIS_DB", "LUMERIS_BACKUP"), antes[1:]):
        if v is None:
            os.environ.pop(k, None)
        else:
            os.environ[k] = v


def rodar(conectar=None):
    """Banco novo, todos os casos, resultado normalizado. Usa o pacote lumeris que estiver no sys.path."""
    from lumeris import config, db, fiscal, server
    antes = ambiente_isolado()
    try:
        con = conectar() if conectar else db.connect()   # conectar: outra conexão (ex.: PostgreSQL de teste)
        db.init_db(con)
        try:
            return normalizar(executar(fiscal, server, con), config.db_path().parent)
        finally:
            con.close()
    finally:
        restaurar(antes)
