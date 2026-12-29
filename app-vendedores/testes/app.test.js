"use strict";
// Roda sem banco: um ERP de mentira responde às rotas usadas. Dados fictícios.
// node --test testes/app.test.js
const test = require("node:test");
const assert = require("node:assert");
const http = require("http");
const fs = require("fs"), os = require("os"), path = require("path");
const { pares, materialReal } = require("../servidor/referencia");
const { criarServidor } = require("../servidor/index");

const KITS = [[1, 8, 4.96, 521, "Colonial"], [2, 8, 4.96, 521, "Metálica mini trilho"], [3, 12, 7.44, 781, "Colonial"]]
  .map(([id, q, kwp, g, estrutura]) => ({ id, nome: "NOME-INTERNO", modulo_marca: "Marca", modulo_wp: 620, modulo_qtd: q, inversores: [], estrutura, custo: 7777, custo_final: 8888, kwp, inversor_kw: 5, geracao_mes: g, ativo: true }));
async function montar() {
  const ops = [], avisos = [], feitos = [], ats = []; let cortar = false;
  const rotas = {
    "GET crm/opcoes": () => ({}), "GET kits": () => KITS, "GET precificacao/config": () => ({ valores: { lucro_padrao: 0.15 } }),
    "GET precificacao": () => ({ padrao: { lucro_pct: 0.01, tarifa: 0.95, validade_dias: 3, payback_max: 5, taxa_cartao: 0 } }),
    "POST precificacao/calcular": (b) => { const p = b.valor_combinado || 10000 + (Number(b.material) || 0); return { custos: { kit: 8888, material: 550 }, valor: { economia_ano: 1200 }, opcoes: { completa: { preco: p, preco_cliente: p, margem: 0.5, lucro_reais: 1, trava: p < 9700 ? "BLOQUEADO" : "OK" } } }; },
    "GET crm/oportunidades": () => ops, "GET fiscal/tomadores": () => [],
    "POST crm/oportunidades": (b) => { const o = { id: ops.length + 1, numero: `LE 000${ops.length + 1}-01-27`, criado_em: new Date(Date.now() - 3 * 3600e3).toISOString(), vendedor: "Pessoa Teste", ...b }; ops.push(o); return o; },
    "POST precificacao/orcamentos": (b) => { if (cortar) { cortar = false; return null; } feitos.push(b); ops[b.oportunidade_id - 1].simulacoes = 1; return { id: feitos.length }; },
    "POST avisos": (b) => { avisos.push(b); return b; },
  };
  const erp = http.createServer((req, res) => {
    let t = ""; req.on("data", (x) => { t += x; }); req.on("end", () => {
      const u = new URL(req.url, "http://e"), sub = u.pathname.replace("/api/v2/", ""), b = t ? JSON.parse(t) : {};
      const sai = (v, s = 200, h = {}) => { res.writeHead(s, { "content-type": "application/json", ...h }); res.end(JSON.stringify(v)); };
      if (u.pathname === "/api/auth/login") return b.password === "certa" ? sai({ user: { name: "Pessoa Teste", username: "pessoa" } }, 200, { "set-cookie": "lumeris_session=abc; Path=/" }) : sai({}, 401);
      if (req.headers.authorization !== "Bearer abc") return sai({}, 401);
      if (u.pathname === "/api/auth/session") return sai({ user: { name: "Pessoa Teste", username: "pessoa" } });
      let m = /^crm\/oportunidades\/(\d+)(?:\/(.+))?$/.exec(sub), v;
      if (m) v = m[2] === "simulacoes" ? feitos.map((f, i) => ({ id: i + 1, modelo: "LE", status: "ABERTO", op: f.oportunidade_id })).filter((x) => x.op === Number(m[1])) : m[2] ? (req.method === "GET" ? ats.filter((x) => x.op === Number(m[1])) : m[2] === "atividades" ? (ats.push({ id: ats.length + 1, op: Number(m[1]), criado_em: "2027-01-01", feito_em: b.tarefa ? null : "2027-01-01", ...b }), { ok: true }) : { ok: true }) : Object.assign(ops[m[1] - 1], b);
      else if ((m = /^precificacao\/orcamentos\/(\d+)$/.exec(sub))) { feitos[m[1] - 1] = b; v = { id: Number(m[1]) }; }
      else { const f = rotas[`${req.method} ${sub}`]; v = f ? f(b) : undefined; }
      return v === undefined ? sai({ erro: "rota não prevista: " + sub }, 404) : v === null ? sai({}, 500) : sai(v);
    });
  });
  await new Promise((r) => erp.listen(0, "127.0.0.1", r));
  const app = criarServidor({ dados: fs.mkdtempSync(path.join(os.tmpdir(), "app-vend-")), erpUrl: `http://127.0.0.1:${erp.address().port}` });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  let cookie = "";
  const p = async (rota, corpo, cab = {}) => {
    const r = await fetch(`http://127.0.0.1:${app.address().port}/api/${rota}`, { method: corpo ? "POST" : "GET", headers: { cookie, "x-app": "1", ...cab }, body: corpo && JSON.stringify(corpo) });
    if (rota === "entrar" && r.ok) cookie = r.headers.get("set-cookie").split(";")[0];
    const texto = await r.text(); return { s: r.status, texto, v: JSON.parse(texto) };
  };
  return { p, ops, avisos, feitos, ats, cortar: () => { cortar = true; }, fim: () => { erp.close(); app.close(); erp.closeAllConnections?.(); app.closeAllConnections?.(); } };
}
const D = { nome: "Cliente Fictício", whatsapp: "15900001111", cidade: "Sorocaba", consumo: 500, telhado: "Colonial", kit_id: 1, forma: "avista", desconto: 0 };

test("login, sessão e pedido de fora", async () => {
  const t = await montar();
  try {
    assert.equal((await t.p("rotina")).s, 401);
    assert.equal((await t.p("entrar", { usuario: "pessoa", senha: "errada" })).s, 401);
    assert.equal((await t.p("entrar", { usuario: "pessoa", senha: "certa" })).s, 200);
    assert.equal((await t.p("kits", D, { "x-app": "" })).s, 403);
  } finally { t.fim(); }
});
test("sugestão de kit e preço sem custo, margem ou lucro", async () => {
  const t = await montar();
  try {
    await t.p("entrar", { usuario: "pessoa", senha: "certa" });
    const k = await t.p("kits", { ...D, telhado: "Metálico" });
    assert.equal(k.v.sugerido, 2); assert.equal(k.v.kits.length, 2);
    assert.equal((await t.p("kits", { ...D, consumo: 9000 })).v.acima_do_maior, true);
    const a = await t.p("preco", D), b = await t.p("preco", { ...D, desconto: 10 });
    assert.equal(a.v.preco, 10000); assert.equal(b.v.preco, 9000); assert.equal(b.v.abaixo_do_minimo, true);
    for (const r of [k, a, b]) assert.doesNotMatch(r.texto, /custo|margem|lucro|7777|8888|NOME-INTERNO/i);
    assert.equal((await t.p("preco", { ...D, desconto: 80 })).s, 400);
  } finally { t.fim(); }
});
test("gera uma vez só, mesmo quando a gravação cai no meio, e avisa o gestor abaixo do mínimo", async () => {
  const t = await montar();
  try {
    await t.p("entrar", { usuario: "pessoa", senha: "certa" });
    assert.equal((await t.p("orcamentos", { ...D, preco_visto: 1 })).s, 409); assert.equal(t.ops.length, 0);
    t.cortar();
    const caiu = await t.p("orcamentos", { ...D, preco_visto: 10000 });
    assert.equal(caiu.s, 502); assert.equal(caiu.v.oportunidade_id, 1);
    const g = await t.p("orcamentos", { ...D, preco_visto: 10000 });   // o celular nem chegou a saber o número
    assert.equal(g.v.oportunidade_id, 1); assert.equal(t.ops.length, 1); assert.equal(t.ops[0].etapa, "PROPOSTA"); assert.equal(t.avisos.length, 0);
    const m = await t.p("orcamentos", { ...D, desconto: 10, preco_visto: 9000, oportunidade_id: 1, orcamento_id: g.v.orcamento_id });
    assert.equal(m.v.orcamento_id, g.v.orcamento_id); assert.equal(m.v.gestor_avisado, true); assert.equal(t.avisos.length, 1); assert.equal(t.feitos.length, 1);
    assert.equal((await t.p("pedidos", { ...D, nome: "Cliente Grande", consumo: 9000 })).v.oportunidade_id, 2);
  } finally { t.fim(); }
});
test("rotina: ficha, próxima ação e cliente fechou uma vez só, sem registrar venda", async () => {
  const t = await montar();
  try {
    await t.p("entrar", { usuario: "pessoa", senha: "certa" });
    const o = (await t.p("orcamentos", { ...D, preco_visto: 10000 })).v.oportunidade_id;
    t.ops[0].valor_estimado = 10000;
    assert.equal((await t.p("rotina")).v.clientes.length, 1);
    assert.equal((await t.p(`oportunidades/${o}/agendar`, { data: "2020-01-01" })).s, 400);
    assert.equal((await t.p(`oportunidades/${o}/agendar`, { data: "2099-02-31" })).s, 400);
    assert.equal((await t.p(`oportunidades/${o}/anotar`, { tipo: "Ligação", texto: "Pediu prazo" })).v.historico[0].texto, "Pediu prazo");
    assert.equal((await t.p(`oportunidades/${o}/fechar`, { valor: 0, forma: "avista" })).s, 400);
    const f = await t.p(`oportunidades/${o}/fechar`, { valor: 9500, forma: "avista" });
    assert.equal(f.v.etapa, "NEGOCIACAO"); assert.ok(f.v.fechou_em); assert.equal(t.avisos.length, 1); assert.match(t.avisos[0].texto, /No CRM está/);
    assert.equal((await t.p(`oportunidades/${o}/fechar`, { valor: 9500, forma: "avista" })).s, 409); assert.equal(t.avisos.length, 1);
    assert.equal((await t.p(`oportunidades/${o}/perder`, {})).s, 400);
    assert.equal((await t.p(`oportunidades/${o}/perder`, { motivo: "Desistiu" })).v.encerrada, true);
    assert.equal((await t.p("rotina")).v.clientes.length, 0);
  } finally { t.fim(); }
});
test("material real: só projeto concluído, três parecidos no mínimo, e vence depois de 90 dias", () => {
  const r = (modulos, material, data_conclusao) => ({ modulos, material, data_conclusao }), hoje = new Date().toISOString().slice(0, 10);
  const p = pares([r(8, 400, hoje), r(8, 900, hoje), r(10, 1000, hoje), r(8, 5000, null), r(8, 5000, "2010-01-01"), r(0, 90, hoje), r(40, 9000, hoje)]);
  assert.equal(p.length, 4);
  const ref = { em: new Date().toISOString(), pares: p };
  assert.deepEqual(materialReal(ref, 8), { valor: 900, projetos: 3 });
  assert.equal(materialReal(ref, 40), null); assert.equal(materialReal(null, 8), null);
  assert.equal(materialReal(ref, 8, Date.now() + 91 * 864e5), null);
});
