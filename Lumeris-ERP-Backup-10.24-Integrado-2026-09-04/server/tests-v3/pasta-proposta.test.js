"use strict";
// Pasta do cliente em "02- Propostas" criada junto com o ID (29/12/2026). Dados fictícios.
// O Apps Script roda aqui contra um Drive simulado; a parte do banco só com LUMERIS_TESTE_PG.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
const pp = require("../v2/api/pasta-proposta");

function driveSimulado(semRaiz) {
  const todas = new Map(); let n = 0;
  const it = (l) => { let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; };
  const nova = (nome, pai) => {
    const f = { id: `f${++n}`, nome, pai, filhos: [], desc: "" };
    Object.assign(f, { getId: () => f.id, getName: () => f.nome, getUrl: () => `https://drive.exemplo/${f.id}`, getDescription: () => f.desc,
      setDescription: (d) => { f.desc = d; }, setName: (x) => { f.nome = x; }, getFolders: () => it(f.filhos), getParents: () => it(f.pai ? [f.pai] : []),
      getFoldersByName: (x) => it(f.filhos.filter((y) => y.nome === x)), createFolder: (x) => nova(x, f),
      moveTo: (p) => { f.pai.filhos = f.pai.filhos.filter((y) => y !== f); f.pai = p; if (!p.filhos.includes(f)) p.filhos.push(f); } });
    if (pai) pai.filhos.push(f);
    todas.set(f.id, f);
    return f;
  };
  const raiz = nova("02- Propostas", null), solar = nova("01- Sistema Fotovoltaico", raiz), ano = nova("2026", solar), man = nova("02- Manutenção de Sistema", raiz);
  const ctx = vm.createContext({ DriveApp: { getFolderById: (i) => { if (!todas.has(i)) throw new Error("x"); return todas.get(i); } },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k === "LUMERIS_PROPOSTAS_FOLDER_ID" && !semRaiz ? raiz.id : k === "LUMERIS_API_SHARED_SECRET" ? "chave-teste" : "") }) },
    ContentService: { createTextOutput: (x) => ({ x, setMimeType() { return this; } }), MimeType: {} } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "..", "AppsScript_Code.gs"), "utf8"), ctx);
  const post = async (action, corpo) => {
    const r = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ action, authToken: "chave-teste", ...corpo }) } }).x);
    if (!r.ok) throw Object.assign(new Error(r.message), { code: r.error });
    return r;
  };
  return { raiz, solar, ano, man, nova, post };
}
const pede = (d, codigo, nome, extra) => d.post("drive.ensureProposalFolder", { ...pp.destino(codigo), folderName: pp.nomePasta(codigo, nome), oportunidadeId: 1, ...extra });

test("pasta continua a sequência, reaproveita a feita à mão e não duplica", async () => {
  const d = driveSimulado();
  const mao = d.nova("LE 1437-12-26- Cliente Feito à Mão", d.ano);
  d.nova("LE 1394-12-26- Souza - Copia", d.ano); const souza = d.nova("LE 1394-12-26- Souza", d.ano);
  const antiga = d.nova("MN 374-12-26- Fulano", d.man);
  const a = await pede(d, "LE 1438-12-26", "Maria: Teste/Nome");
  assert.equal(a.folderName, "LE 1438-12-26- Maria Teste Nome"); assert.equal(a.created, true);
  assert.equal((await pede(d, "LE 1438-12-26", "Maria")).folderId, a.folderId, "segunda vez usa a mesma");
  const m = await pede(d, "LE 1437-12-26", "Outro Nome");
  assert.deepEqual([m.folderId, m.created, mao.nome], [mao.id, false, "LE 1437-12-26- Cliente Feito à Mão"]);
  assert.equal((await pede(d, "LE 1394-12-26", "Souza")).folderId, souza.id);
  assert.equal((await pede(d, "LMN 0374-12-26", "Fulano")).folderId, antiga.id, "sigla antiga e zero à esquerda");
  assert.equal((await pede(d, "LE 143-12-26", "Curto")).created, true, "143 não casa com 1437");

  // ID trocado: renomeia só a pasta criada pelo ERP para a mesma oportunidade
  const t = await pede(d, "LE 1440-12-26", "Maria", { folderId: a.folderId });
  assert.deepEqual([t.folderId, t.folderName], [a.folderId, "LE 1440-12-26- Maria"]);
  assert.notEqual((await pede(d, "LE 1441-12-26", "Zé", { folderId: mao.id })).folderId, mao.id);
  assert.equal(mao.nome, "LE 1437-12-26- Cliente Feito à Mão", "pasta feita à mão não muda de nome");
  assert.notEqual((await pede(d, "LE 1442-12-26", "Zé", { folderId: a.folderId, oportunidadeId: 2 })).folderId, a.folderId);
  const lmn = await pede(d, "LMN 0375-12-26", "Maria", { folderId: a.folderId });
  assert.ok(lmn.folderId === a.folderId && d.man.filhos.some((f) => f.id === a.folderId) && !d.ano.filhos.some((f) => f.id === a.folderId));

  assert.equal((await pede(d, "LE 1443-01-27", "Ano novo")).created, true);
  assert.ok(d.solar.filhos.some((f) => f.nome === "2027"), "abre a pasta do ano");
  await assert.rejects(pede(d, "MAT 0103-12-26", "X"), (e) => e.code === "proposal_path_not_found");
  await assert.rejects(pede(driveSimulado(true), "LE 1-12-26", "X"), (e) => e.code === "proposals_root_not_configured");
});

test("oportunidade guarda o link da pasta; falha do Drive só avisa", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), crm = require("../v2/api/crm"), { usuarioDe } = require("../v2/permissoes");
  t.after(() => v2.db().end());
  await v2.migrate();
  const u = usuarioDe({ sub: "1", username: "chefe", name: "Chefe Teste", role: "administrador" });
  await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES (2,'vend','Vend Teste','usuario','[\"crm\"]','x','2026-12-01')");
  const chama = async (m, rota, corpo) => (await crm.rotaCrm(m, rota, corpo || {}, {}, u.nome, "local", u)).valor;
  const d = driveSimulado();
  const o = await chama("POST", "crm/oportunidades", { cliente_nome: "Cliente Pasta", tipo: "instalacao", vendedor: "Vend Teste" });
  d.nova(String(new Date().getFullYear()), d.solar);
  const r = await pp.garantirPasta(o.id, d, {});
  assert.equal(r.nome, `${o.codigo_projeto}- Cliente Pasta`);
  assert.equal((await chama("GET", `crm/oportunidades/${o.id}`)).pasta_proposta_url, r.url);
  await assert.rejects(pp.garantirPasta(o.id, { post: async () => { throw Object.assign(new Error("x"), { code: "unsupported_action" }); } }, {}), /Publique o AppsScript/);
  await assert.rejects(pp.garantirPasta(o.id, d, { VERCEL: "1" }), /conferência/);
  await v2.query("UPDATE crm_oportunidades SET numero='OP-0001' WHERE id=$1", [o.id]);
  await assert.rejects(pp.garantirPasta(o.id, d, {}), /Gere primeiro/);
});
