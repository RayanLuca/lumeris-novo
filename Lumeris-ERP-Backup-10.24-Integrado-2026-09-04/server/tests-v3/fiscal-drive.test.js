"use strict";
// Notas no Google Drive (29/12/2026). Dados fictícios. O Apps Script de verdade roda aqui contra um Drive simulado; nada
// sai para a rede. Só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), vm = require("node:vm");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
const FD = require("../v2/api/fiscal-drive");

function driveSimulado({ semFiscal } = {}) {
  const todos = new Map(); let n = 0;
  const it = (l) => { let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; };
  const base = (nome, pai) => { const f = { id: `x${++n}`, nome, pai, desc: "", lixo: false };
    Object.assign(f, { getId: () => f.id, getName: () => f.nome, getUrl: () => `https://drive.exemplo/${f.id}`, getDescription: () => f.desc, setDescription: (d) => { f.desc = d; }, isTrashed: () => f.lixo, getParents: () => it(f.pai ? [f.pai] : []) });
    todos.set(f.id, f); return f; };
  const pasta = (nome, pai) => { const f = base(nome, pai); f.pastas = []; f.arqs = [];
    Object.assign(f, { getFolders: () => it(f.pastas), getFiles: () => it(f.arqs), getFoldersByName: (x) => it(f.pastas.filter((y) => y.nome === x)), getFilesByName: (x) => it(f.arqs.filter((y) => y.nome === x)),
      createFolder: (x) => pasta(x, f), createFile: (b) => { const a = base(b.nome, f); a.bytes = b.bytes; a.moveTo = (p) => { a.pai.arqs = a.pai.arqs.filter((y) => y !== a); a.pai = p; p.arqs.push(a); }; f.arqs.push(a); return a; } });
    if (pai) pai.pastas.push(f); return f; };
  const topo = pasta("Meu Drive", null), erp = pasta("06- Sistema ERP", topo), fiscal = semFiscal ? null : pasta("07- Fiscal", topo);
  const ctx = vm.createContext({ DriveApp: { getFolderById: (i) => { if (!todos.has(i)) throw new Error("x"); return todos.get(i); }, getFileById: (i) => { if (!todos.has(i)) throw new Error("x"); return todos.get(i); } },
    Utilities: { base64Decode: (b) => [...Buffer.from(b, "base64")], newBlob: (bytes, mime, nome) => ({ bytes, mime, nome }) }, LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => ({ LUMERIS_API_SHARED_SECRET: "chave-teste", LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID: erp.id })[k] || "" }) },
    ContentService: { createTextOutput: (x) => ({ x, setMimeType() { return this; } }), MimeType: {} } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "..", "AppsScript_Code.gs"), "utf8"), ctx);
  const gw = { chamadas: 0, falhar: null, async post(action, corpo) { gw.chamadas += 1; if (gw.falhar && gw.falhar(corpo)) throw new Error("tempo esgotado");
    const r = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ action, authToken: "chave-teste", ...corpo }) } }).x);
    if (!r.ok) throw Object.assign(new Error(r.message), { code: r.error }); return r; } };
  const lista = (p = fiscal, pre = "") => [...p.arqs.map((a) => pre + a.nome), ...p.pastas.flatMap((x) => lista(x, `${pre}${x.nome}/`))].sort();
  return { fiscal, erp, gw, lista, todos };
}
const xml = (amb = 1) => `<?xml version="1.0"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe><ide><tpAmb>${amb}</tpAmb></ide></infNFe></NFe></nfeProc>`;

test("caminho separa por ano, empresa e mês; sem empresa ou data não envia", () => {
  assert.deepEqual(FD.caminhoDe("ILUMINAR", "2027-01-31", "emitida", "PDF"), ["2027", "01- Iluminar", "01- Janeiro", "01- Notas emitidas", "PDF"]);
  assert.deepEqual(FD.caminhoDe("LUMERIS", "2026-12-05T10:00", "cancelada", "XML"), ["2026", "02- Lumeris", "12- Dezembro", "03- Canceladas e correções"]);
  assert.equal(FD.caminhoDe(null, "2027-01-31", "recebida", "PDF"), null); assert.equal(FD.caminhoDe("ILUMINAR", "", "recebida", "PDF"), null);
});

test("Apps Script só aceita a estrutura combinada e só move o que o ERP enviou", async () => {
  const d = driveSimulado(), ok = { doc: "emitida:1:xml", caminho: FD.caminhoDe("ILUMINAR", "2028-02-01", "emitida", "XML"), fileName: "a.xml", mimeType: "application/xml", base64: "YQ==" };
  const a = await d.gw.post("drive.enviarNotaFiscal", ok);
  assert.deepEqual(d.lista(), ["2028/01- Iluminar/02- Fevereiro/01- Notas emitidas/XML/a.xml"], "ano novo é criado sozinho");
  assert.equal((await d.gw.post("drive.enviarNotaFiscal", ok)).fileId, a.fileId, "repetir não duplica");
  await d.gw.post("drive.enviarNotaFiscal", { ...ok, doc: "emitida:2:xml" });
  assert.equal(d.lista().length, 2); assert.ok(d.lista()[0].endsWith("a (2).xml"), "outra nota com o mesmo nome não some");
  for (const ruim of [["2028", "Outra", "02- Fevereiro", "01- Notas emitidas", "XML"], ["..", "01- Iluminar", "02- Fevereiro", "01- Notas emitidas", "XML"], ["2028", "01- Iluminar"]])
    await assert.rejects(d.gw.post("drive.enviarNotaFiscal", { ...ok, caminho: ruim }), { code: "invalid_fiscal_file" });
  const alheio = d.erp.createFile({ nome: "contrato.pdf", bytes: [1] });
  await assert.rejects(d.gw.post("drive.enviarNotaFiscal", { ...ok, doc: "emitida:3:xml", base64: undefined, fileId: alheio.id }), { code: "fiscal_file_not_found" });
  assert.equal(d.erp.arqs.length, 1);
  await assert.rejects(driveSimulado({ semFiscal: true }).gw.post("drive.enviarNotaFiscal", ok), { code: "fiscal_root_not_found" });
});

test("envia o que falta uma vez só, move a cancelada e não para por um erro", { skip: semBanco }, async (t) => {
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-fd-"));
  process.env.LUMERIS_DADOS = dados; delete process.env.VERCEL;
  const v2 = require("../v2/core/database");
  t.after(async () => { await v2.db().end(); fs.rmSync(dados, { recursive: true, force: true }); });
  await v2.migrate();
  const { rotaFiscal } = require("../v2/api/fiscal");
  const arq = (nome, c = xml()) => { const p = path.join(dados, nome); fs.writeFileSync(p, c); return p; };
  const nota = (o) => v2.one("INSERT INTO fiscal_notas (empresa,tipo,status,numero,chave,data_emissao,tomador,servico,xml_path,pdf_path,criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'x') RETURNING id",
    [o.emp || "ILUMINAR", o.tipo || "NFE", o.st || "autorizada", o.n, o.ch, o.em, JSON.stringify({ nome: o.nome || "Cliente Teste" }), JSON.stringify(o.serv || {}), o.xml || null, o.pdf || null]);
  const a = await nota({ n: "10", ch: "1010", em: "2027-01-05", xml: arq("a.xml") });
  await nota({ emp: "LUMERIS", tipo: "NFSE", n: "20", ch: "2020", em: "2026-12-10", xml: arq("b.xml"), serv: { cce: [{ seq: 1, xml_path: arq("cce.xml") }] } });
  await nota({ n: "9", ch: "9", em: "2026-11-30", xml: arq("velha.xml") });
  await nota({ n: "11", ch: "11", em: "2027-01-05", xml: arq("teste.xml", xml(2)) });
  await nota({ n: "12", ch: null, st: "emitida_fora", em: "2027-01-06" });
  await nota({ n: null, ch: null, st: "rascunho", em: "2027-01-06" });
  // a mesma nota, emitida por uma empresa e recebida pela outra
  await v2.query("INSERT INTO fiscal_recebidas (empresa,tipo,chave,numero,emissao,emitente,situacao,xml_path,dados,criado_em) VALUES ('LUMERIS','NFE','1010','10','2027-01-05','Iluminar Teste','completa',$1,'{}','x'), ('ILUMINAR','NFE','7','7','2027-02-01','Só Resumo','resumo',NULL,'{}','x')", [arq("r.xml")]);
  const fiscal = { pdfEmitida: async (id) => ({ buffer: Buffer.from(`pdf ${id}`) }), pdfRecebida: async (id) => ({ buffer: Buffer.from(`rec ${id}`) }) };
  const d = driveSimulado(), roda = (o) => FD.rodada({ gateway: d.gw, fiscal, ...o });

  assert.equal((await roda()).desligado, true, "nasce desligado"); assert.equal(d.gw.chamadas, 0);
  await FD.ligar(true);
  await assert.rejects(roda({ env: { VERCEL: "1" } }), /conferência/);
  d.gw.falhar = (c) => c.doc === "emitida:1010:pdf";
  assert.deepEqual(await roda(), { enviados: 6, falhas: 1, erro: null });
  const s1 = await FD.situacao(fiscal);
  assert.deepEqual([s1.enviados, s1.faltam, s1.com_erro.length], [6, 1, 1]);
  d.gw.falhar = null;
  assert.equal((await roda()).enviados, 0, "espera antes de tentar de novo");
  assert.equal((await roda({ agora: true })).enviados, 1);
  assert.deepEqual(d.lista(), [
    "2026/02- Lumeris/12- Dezembro/01- Notas emitidas/PDF/2026-12-10_NFS-e 20_Cliente Teste.pdf",
    "2026/02- Lumeris/12- Dezembro/01- Notas emitidas/XML/2026-12-10_NFS-e 20_Cliente Teste.xml",
    "2026/02- Lumeris/12- Dezembro/03- Canceladas e correções/2026-12-10_NFS-e 20_Cliente Teste_carta de correção 1.xml",
    "2027/01- Iluminar/01- Janeiro/01- Notas emitidas/PDF/2027-01-05_NF-e 10_Cliente Teste.pdf",
    "2027/01- Iluminar/01- Janeiro/01- Notas emitidas/XML/2027-01-05_NF-e 10_Cliente Teste.xml",
    "2027/02- Lumeris/01- Janeiro/02- Notas recebidas/PDF/2027-01-05_NF-e 10_Iluminar Teste.pdf",
    "2027/02- Lumeris/01- Janeiro/02- Notas recebidas/XML/2027-01-05_NF-e 10_Iluminar Teste.xml"].sort());
  const antes = d.gw.chamadas; await roda(); assert.equal(d.gw.chamadas, antes, "nada novo, nada enviado");

  // cancelada: os dois arquivos saem de emitidas e entram o PDF com a tarja e o XML do cancelamento
  arq("2027-01_nfe_cancelamento_1010.xml"); await v2.query("UPDATE fiscal_notas SET status='cancelada' WHERE id=$1", [a.id]);
  assert.equal((await roda()).enviados, 4);
  const c = d.lista().filter((x) => x.startsWith("2027/01- Iluminar"));
  assert.equal(c.length, 4); assert.ok(c.every((x) => x.includes("/03- Canceladas e correções/")));
  assert.ok(c.some((x) => x.endsWith("_CANCELADA.pdf")) && c.some((x) => x.endsWith("_cancelamento.xml")));
  assert.equal((await roda()).enviados, 0);

  // Apps Script antigo: para na primeira e avisa; a nota não muda
  await nota({ n: "13", ch: "1313", em: "2027-03-01", xml: arq("n13.xml") });
  let ch = 0; const velho = { async post() { ch += 1; throw Object.assign(new Error("x"), { code: "unsupported_action" }); } };
  const r = await FD.rodada({ gateway: velho, fiscal });
  assert.ok(/Publique o AppsScript/.test(r.erro)); assert.equal(ch, 1);
  await v2.query("UPDATE fiscal_drive_estado SET em_uso_ate='2999-01-01 00:00:00'");
  assert.equal((await roda()).emAndamento, true, "duas rodadas ao mesmo tempo não acontecem");
  await v2.query("UPDATE fiscal_drive_estado SET em_uso_ate=NULL");

  // rota da tela
  delete process.env.APPS_SCRIPT_URL;
  const g = await rotaFiscal("GET", "fiscal/config/drive", {}, {}, "teste", "", {});
  assert.deepEqual([g.valor.ligado, g.valor.faltam], [true, 2]);
  const off = await rotaFiscal("PUT", "fiscal/config/drive", { ligado: false }, {}, "teste", "", {});
  assert.equal(off.valor.ligado, false);
  await assert.rejects(rotaFiscal("POST", "fiscal/config/drive", {}, {}, "teste", "", {}), /Ligue primeiro/);
});
