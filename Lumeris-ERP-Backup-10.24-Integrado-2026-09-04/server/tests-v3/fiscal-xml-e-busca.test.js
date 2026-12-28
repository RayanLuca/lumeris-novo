"use strict";
// XML de nota que já está no sistema sem o arquivo, e busca automática das notas recebidas. Dados fictícios; nada
// sai para a rede. Só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

const ILU = "11222333000181", FORN = "11444777000161";
const b64 = (x) => Buffer.from(x, "utf8").toString("base64");
const chaveNfe = (cnpj, n) => `352612${cnpj}55001${String(n).padStart(9, "0")}1000000010`;
function nfe(emit, dest, numero) {
  const ch = chaveNfe(emit, numero);
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${ch}" versao="4.00">` +
    `<ide><cUF>35</cUF><mod>55</mod><serie>1</serie><nNF>${numero}</nNF><dhEmi>2026-12-01T10:00:00-03:00</dhEmi><tpNF>1</tpNF><tpAmb>1</tpAmb><finNFe>1</finNFe></ide>` +
    `<emit><CNPJ>${emit}</CNPJ><xNome>EMITENTE TESTE</xNome><CRT>3</CRT></emit><dest><CNPJ>${dest}</CNPJ><xNome>DESTINO TESTE</xNome></dest>` +
    `<det nItem="1"><prod><cProd>1</cProd><xProd>ITEM</xProd><NCM>85414300</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>1</qCom><vUnCom>100.00</vUnCom><vProd>100.00</vProd></prod></det>` +
    `<total><ICMSTot><vProd>100.00</vProd><vNF>100.00</vNF></ICMSTot></total></infNFe></NFe>` +
    `<protNFe versao="4.00"><infProt><tpAmb>1</tpAmb><chNFe>${ch}</chNFe><nProt>1</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`;
}

test("XML antigo é guardado na nota que já existe, e a busca respeita a espera", { skip: semBanco }, async (t) => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-xml-"));
  process.env.LUMERIS_DADOS = dados;
  const v2 = require("../v2/core/database");
  const { rotaFiscal, _internos: F } = require("../v2/api/fiscal");
  t.after(async () => { await v2.db().end(); fs.rmSync(dados, { recursive: true, force: true }); });
  await v2.migrate();
  await F.salvarEmpresa("ILUMINAR", { cnpj: ILU, razao: "EMPRESA TESTE" });
  const antigo = "C:\\Users\\Teste\\nao-existe.xml";

  // emitida
  const chE = chaveNfe(ILU, 7);
  const e = await v2.one(
    "INSERT INTO fiscal_notas (empresa,tipo,padrao,status,numero,chave,tomador,servico,itens,valores,xml_path,criado_em,atualizado_em) " +
    "VALUES ('ILUMINAR','NFE','sefaz','autorizada','7',$1,'{\"nome\":\"CLIENTE\"}','{}','[]','{\"total\":100}',$2,'2026-12-01','2026-12-01') RETURNING *", [chE, antigo]);
  const lote = [{ nome: "a.xml", base64: b64(nfe(ILU, FORN, 7)) }];
  const r1 = await F.importarLoteEmitidas(lote);
  assert.deepEqual([r1.nova, r1.anexada, r1.repetida, r1.erros.length], [0, 1, 0, 0], JSON.stringify(r1.erros));
  const d = await v2.one("SELECT * FROM fiscal_notas WHERE id=$1", [e.id]);
  assert.ok(d.xml_path.startsWith(dados) && fs.existsSync(d.xml_path));
  assert.deepEqual({ ...d, xml_path: null }, { ...e, xml_path: null }, "só o caminho do XML muda");
  assert.equal((await F.importarLoteEmitidas(lote)).repetida, 1, "de novo não repete");

  // recebida
  const chR = chaveNfe(FORN, 9);
  const q = await v2.one(
    "INSERT INTO fiscal_recebidas (empresa,tipo,chave,numero,situacao,manifestacao,origem,dados,xml_path,criado_em) " +
    "VALUES ('ILUMINAR','NFE',$1,'9','completa','confirmada','sefaz','{\"credito_vedado\":\"uso pessoal\"}',$2,'2026-12-01') RETURNING *", [chR, antigo]);
  const r2 = await F.importarLoteRecebidas([{ nome: "b.xml", base64: b64(nfe(FORN, ILU, 9)) }]);
  assert.deepEqual([r2.importadas, r2.duplicadas, r2.xml_guardados, r2.erros.length], [0, 1, 1, 0]);
  const g = await v2.one("SELECT * FROM fiscal_recebidas WHERE id=$1", [q.id]);
  assert.ok(fs.existsSync(g.xml_path));
  assert.deepEqual({ ...g, xml_path: null }, { ...q, xml_path: null }, "ciência e crédito marcados continuam");

  // posição da SEFAZ: grava de verdade e a busca automática respeita a espera
  assert.equal(await F.reservarDist("ILUMINAR"), true);
  await F.gravarEstadoDist("ILUMINAR", { ult_nsu: "000000000000123", max_nsu: "000000000000123", cstat: "137", motivo: "ok", novas: 0, proxima: null });
  const est = await v2.one("SELECT * FROM fiscal_dist WHERE empresa='ILUMINAR'");
  assert.deepEqual([est.ult_nsu, est.cstat], ["000000000000123", "137"]);
  const chamadas = [];
  const buscar = async (emp) => { chamadas.push(emp); };
  assert.deepEqual(await F.buscarNotasAutomatico(buscar), [], "integração inativa não busca");
  await v2.query("INSERT INTO fiscal_integracoes (empresa,servico,provedor,ambiente,ativo) VALUES ('ILUMINAR','recebimento','sefaz','producao',1) " +
    "ON CONFLICT (empresa,servico) DO UPDATE SET provedor='sefaz', ambiente='producao', ativo=1");
  assert.deepEqual(await F.buscarNotasAutomatico(buscar), ["ILUMINAR"]);
  await F.gravarEstadoDist("ILUMINAR", { proxima: "2999-01-01 00:00:00" });
  assert.deepEqual(await F.buscarNotasAutomatico(buscar), [], "antes de 1 hora não consulta");
  await F.gravarEstadoDist("ILUMINAR", { proxima: null });
  await F.buscarNotasAutomatico(async () => { throw new Error("fora do ar"); });
  assert.match((await v2.one("SELECT descricao FROM fiscal_eventos WHERE tipo='erro' ORDER BY id DESC LIMIT 1")).descricao, /recebimento automático: fora do ar/);
  assert.deepEqual(chamadas, ["ILUMINAR"]);

  // continua da posição do sistema antigo e nunca volta atrás
  const pos = async () => { const c = (await rotaFiscal("GET", "fiscal/config", {}, {})).valor; return [Number(c.distribuicao.LUMERIS.ult_nsu), c.distribuicao.LUMERIS.nsu_nfse]; };
  const salvar = (nsu_nfe, nsu_nfse) => rotaFiscal("PUT", "fiscal/config/integracao", { empresa: "LUMERIS", servico: "recebimento", provedor: "xml", ambiente: "producao", nsu_nfe, nsu_nfse }, {});
  await salvar("", ""); assert.deepEqual(await pos(), [0, 0]);
  await salvar("900", "70"); assert.deepEqual(await pos(), [900, 70]);
  await salvar("5", "6"); assert.deepEqual(await pos(), [900, 70]);
  await assert.rejects(async () => { const r = await salvar("12a", ""); if (r.status >= 400) throw new Error(JSON.stringify(r)); }, /só números/);
  assert.equal(typeof rotaFiscal, "function");
});
