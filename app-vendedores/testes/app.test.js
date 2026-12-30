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
async function montar(cartao, treino = false, https = false, semApp = [], perfil = { vendas: true, entrega: true }) {
  const ops = [], avisos = [], feitos = [], ats = []; let cortar = false;
  const entregaErp = { estado: "", fotos: [], dados: null, pdfGerado: 0 };
  const rotas = {
    "GET crm/opcoes": () => perfil.vendas ? {} : { __negado: true },
    "GET entrega/projetos": () => perfil.entrega ? [
      { tab: "instalacao", id: 1, tipo: "Instalação", codigo: "LE 0001-01-27", cliente: "Cliente Fictício", entrega: entregaErp.estado, conclusao: null, obra: "EM ANDAMENTO" },
      { tab: "instalacao", id: 2, tipo: "Instalação", codigo: "LE 0002-01-27", cliente: "Outro Fictício", entrega: "gerada", conclusao: null, obra: "CONCLUÍDA" },
    ] : { __negado: true }, "GET kits": () => KITS, "GET precificacao/config": () => perfil.vendas ? { valores: { lucro_padrao: 0.15 } } : { __negado: true },
    "GET precificacao": () => ({ padrao: { lucro_pct: 0.01, tarifa: 0.95, validade_dias: 3, payback_max: 5, taxa_cartao: 0 } }),
    "POST precificacao/calcular": (b) => { const p = b.valor_combinado || 10000 + (Number(b.material) || 0); const tx = b.forma === "cartao" ? Number(b.taxa_cartao) || 0 : 0, pc = tx ? Math.round((p * 0.9) / (0.9 - tx) * 100) / 100 : p; return { taxas: { total: 0.1 }, custos: { kit: 8888, material: 550 }, valor: { economia_ano: 1200 }, opcoes: { completa: { preco: p, preco_cliente: pc, margem: 0.5, lucro_reais: 1, trava: p < 9700 ? "BLOQUEADO" : "OK" } } }; },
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
      let m, v;
      if ((m = /^entrega\/instalacao\/(\d+)(?:\/(foto|pdf))?$/.exec(sub))) {
        if (m[2] === "foto") { const arquivo = String(entregaErp.fotos.length + 1).padStart(12, "0") + ".jpg"; entregaErp.fotos.push({ arquivo, base64: b.base64 }); v = { arquivo }; }
        else if (m[2] === "pdf") { entregaErp.pdfGerado++; entregaErp.estado = "gerada"; v = { __pdf: true }; }
        else if (req.method === "PUT") { entregaErp.dados = b.dados; v = { ok: true }; }
        else v = { projeto: { tab: "instalacao", ref: 1, codigo: "LE 0001-01-27", cliente: "Cliente Fictício" },
          dados: { resumo: {}, secoes: [{ chave: "quadro", titulo: "Quadro elétrico e proteções", texto: "texto padrão", fotos: [], extra: {} }], garantias: [], recomendacoes: [] } };
      }
      else if ((m = /^crm\/oportunidades\/(\d+)(?:\/(.+))?$/.exec(sub))) v = m[2] === "simulacoes" ? feitos.map((f, i) => ({ id: i + 1, modelo: "LE", status: "ABERTO", op: f.oportunidade_id })).filter((x) => x.op === Number(m[1])) : m[2] ? (req.method === "GET" ? ats.filter((x) => x.op === Number(m[1])) : m[2] === "atividades" ? (ats.push({ id: ats.length + 1, op: Number(m[1]), criado_em: "2027-01-01", feito_em: b.tarefa ? null : "2027-01-01", ...b }), { ok: true }) : { ok: true }) : Object.assign(ops[m[1] - 1], b);
      else if ((m = /^precificacao\/orcamentos\/(\d+)$/.exec(sub))) { feitos[m[1] - 1] = b; v = { id: Number(m[1]) }; }
      else { const f = rotas[`${req.method} ${sub}`]; v = f ? f(b) : undefined; }
      if (v && v.__pdf) { res.writeHead(200, { "content-type": "application/pdf" }); return res.end("%PDF-falso"); }
      return v === undefined ? sai({ erro: "rota não prevista: " + sub }, 404) : v === null ? sai({}, 500) : v && v.__negado ? sai({ erro: "sem acesso" }, 403) : sai(v);
    });
  });
  await new Promise((r) => erp.listen(0, "127.0.0.1", r));
  const dados = fs.mkdtempSync(path.join(os.tmpdir(), "app-vend-"));
  if (cartao) fs.writeFileSync(path.join(dados, "cartao.json"), JSON.stringify({ taxas: cartao }));
  const app = criarServidor({ dados, treino, https, semApp, erpUrl: `http://127.0.0.1:${erp.address().port}` });
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  let cookie = "";
  const p = async (rota, corpo, cab = {}) => {
    const r = await fetch(`http://127.0.0.1:${app.address().port}/api/${rota}`, { method: corpo ? "POST" : "GET", headers: { cookie, "x-app": "1", ...cab }, body: corpo && JSON.stringify(corpo) });
    if (rota === "entrar" && r.ok) cookie = r.headers.get("set-cookie").split(";")[0];
    const texto = await r.text(); let v = {}; try { v = JSON.parse(texto); } catch { /* arquivo */ } return { s: r.status, texto, v, tipo: r.headers.get("content-type"), nome: r.headers.get("content-disposition") };
  };
  const cru = (rota, corpo, cab, redirect = "follow") => fetch(`http://127.0.0.1:${app.address().port}/api/${rota}`, { method: "POST", redirect, headers: { "x-app": "1", ...cab }, body: JSON.stringify(corpo) });
  return { p, cru, ops, avisos, feitos, ats, entregaErp, cortar: () => { cortar = true; }, fim: () => { erp.close(); app.close(); erp.closeAllConnections?.(); app.closeAllConnections?.(); } };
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
test("cartão parcelado: taxa embutida, exemplo só no treino, e sem tabela só avisa", async () => {
  const c = { ...D, forma: "cartao" }, entra = async (...a) => { const t = await montar(...a); await t.p("entrar", { usuario: "pessoa", senha: "certa" }); return t; };
  const t = await entra({ 1: 0.03, 12: 0.1, 99: 0.1, 6: 0.9 }), sem = await entra(), treino = await entra(null, true);
  try {
    const v = (await t.p("preco", c)).v;
    assert.deepEqual(v.parcelas, [{ vezes: 1, total: 10309.28, valor: 10309.28 }, { vezes: 12, total: 11111.11, valor: 925.93 }]);
    assert.equal(v.parcela.vezes, 12); assert.equal(v.preco, 10000); assert.equal(v.taxa_exemplo, false); assert.equal(v.sem_taxa_cartao, false);
    assert.equal((await t.p("preco", { ...c, parcelas: 1 })).v.parcela.total, 10309.28);
    assert.equal((await t.p("preco", D)).v.parcelas, null);
    assert.equal((await t.p("orcamentos", { ...c, preco_visto: 10000 })).s, 409);   // viu o valor à vista, não o do cartão
    assert.equal((await t.p("orcamentos", { ...c, preco_visto: 11111.11 })).s, 200);
    assert.ok(Math.abs(t.feitos[0].entrada.taxa_cartao - 0.09) < 1e-6);   // o ERP soma 10% de imposto: com 9% lá dá o mesmo preço
    assert.match(t.feitos[0].obs, /12x de R\$ 925,93/); assert.match(t.feitos[0].obs, /taxa da operadora 10%/); assert.doesNotMatch(t.feitos[0].obs, /EXEMPLO/);
    const s = (await sem.p("preco", c)).v; assert.equal(s.parcelas, null); assert.equal(s.sem_taxa_cartao, true);
    const e = (await treino.p("preco", c)).v; assert.equal(e.taxa_exemplo, true); assert.equal(e.parcelas.length, 7);
  } finally { t.fim(); sem.fim(); treino.fim(); }
});
test("internet: trava de senha errada, corpo grande sem login, cookie seguro e IP inventado", async () => {
  const t = await montar(null, false, true), errar = (n, x) => t.p("entrar", { usuario: n, senha: "errada" }, { "x-forwarded-for": x });
  try {
    const juntas = await Promise.all(Array.from({ length: 12 }, (_, i) => errar("pessoa", `9.9.9.${i}, 1.1.1.1`)));   // o começo da lista é inventado
    assert.equal(juntas.filter((r) => r.s === 401).length, 8); assert.equal(juntas.filter((r) => r.s === 429).length, 4);
    assert.equal((await t.p("entrar", { usuario: "PESSOA", senha: "certa" }, { "x-forwarded-for": "1.1.1.1" })).s, 429);
    for (let i = 0; i < 22; i++) await errar(`outro${i}`, "1.1.1.1");
    assert.equal((await errar("mais-um", "1.1.1.1")).s, 429);
    assert.equal((await t.p("orcamentos", { x: "a".repeat(3e6) })).s, 401);
    assert.equal((await t.p("entrar", { usuario: "a", senha: "a".repeat(1e5) }, { "x-forwarded-for": "2.2.2.2" })).s, 413);
    const r = await t.cru("entrar", { usuario: "pessoa", senha: "certa" }, { "x-forwarded-for": "3.3.3.3" });
    assert.equal(r.status, 200); assert.match(r.headers.get("set-cookie"), /HttpOnly; SameSite=Strict; .*Secure/); assert.match(r.headers.get("strict-transport-security"), /max-age/);
    assert.doesNotMatch(await r.text(), /abc|token/);
  } finally { t.fim(); }
});
test("usuário bloqueado no app e http levado para https", async () => {
  const t = await montar(null, false, true, ["pessoa"]);
  try {
    const r = await t.cru("entrar", { usuario: "Pessoa", senha: "certa" }, { "x-forwarded-for": "4.4.4.4" });
    assert.equal(r.status, 403); assert.equal(r.headers.get("set-cookie"), null);
    const h = await t.cru("entrar", { usuario: "outra", senha: "x" }, { "x-forwarded-proto": "http" }, "manual");
    assert.equal(h.status, 301); assert.match(h.headers.get("location"), /^https:/);
  } finally { t.fim(); }
});
test("conta do simulador da operadora, com centavo redondo", () => {
  const { cobrar, parcela } = require("../servidor/cartao");
  assert.equal(cobrar(30000, 0.0412), 31289.11); assert.equal(parcela(2, 31289.11).valor, 15644.56);
  assert.equal(cobrar(1000, 0.2), 1250); assert.equal(parcela(3, 1000).valor, 333.33);
});
test("valor digitado: vale no lugar do calculado, só avisa abaixo do mínimo e entra na conta do cartão", async () => {
  const t = await montar({ 1: 0.03, 10: 0.2 }); await t.p("entrar", { usuario: "pessoa", senha: "certa" });
  try {
    const v = (await t.p("preco", { ...D, valor: 9500.5 })).v;
    assert.equal(v.preco, 9500.5); assert.equal(v.preco_tabela, 10000); assert.equal(v.valor_editado, true); assert.equal(v.desconto, 5);
    const c = (await t.p("preco", { ...D, valor: 8000, forma: "cartao", parcelas: 10 })).v; assert.equal(c.parcela.total, 10000);
    const m = (await t.p("preco", { ...D, valor: 12000 })).v; assert.equal(m.preco, 12000); assert.equal(m.desconto, 0);
    assert.equal((await t.p("preco", { ...D, valor: "" })).v.valor_editado, false);
    for (const x of [-1, "abc", 1e9]) assert.equal((await t.p("preco", { ...D, valor: x })).s, 400);
    const g = await t.p("orcamentos", { ...D, valor: 9000, preco_visto: 9000 }); assert.equal(g.s, 200); assert.equal(t.feitos[0].entrada.valor_combinado, 9000);
    assert.match(t.feitos[0].obs, /Valor digitado pelo vendedor/);
  } finally { t.fim(); }
});
test("pagamento em mais de uma forma: soma fecha, taxa só na parte do cartão e contrato do ERP com cada parte", async () => {
  const t = await montar({ 1: 0.03, 10: 0.2 }); await t.p("entrar", { usuario: "pessoa", senha: "certa" });
  const c = { ...D, forma: "dividido", partes: [{ forma: "dinheiro", valor: 6000 }, { forma: "cartao", parcelas: 10 }] };
  try {
    const v = (await t.p("preco", c)).v;
    assert.equal(v.divisao.falta, ""); assert.equal(v.divisao.total, 11000); assert.equal(v.divisao.itens[1].valor, 4000); assert.deepEqual(v.divisao.itens[1].parcela, { vezes: 10, total: 5000, valor: 500 });
    assert.equal(JSON.stringify(v).includes("taxa\""), false);
    assert.match((await t.p("preco", { ...c, partes: [{ forma: "pix", valor: 10000 }, { forma: "boleto" }] })).v.divisao.falta, /passam do valor/);
    assert.match((await t.p("preco", { ...c, partes: [{ forma: "", valor: 10 }, { forma: "boleto" }] })).v.divisao.falta, /Escolha/);
    assert.equal((await t.p("preco", { ...c, partes: [{ forma: "pix" }] })).s, 400);
    assert.equal((await t.p("orcamentos", { ...c, partes: [{ forma: "pix", valor: 0 }, { forma: "boleto" }], preco_visto: 10000 })).s, 400);
    assert.equal((await t.p("orcamentos", { ...c, preco_visto: 10000 })).s, 409);
    assert.equal((await t.p("orcamentos", { ...c, preco_visto: 11000 })).s, 200);
    const e = t.feitos[0]; assert.equal(e.entrada.forma, "avista"); assert.equal(e.entrada.pagamento.modelo, "50_50"); assert.match(e.obs, /R\$ 6.000,00 em dinheiro; R\$ 4.000,00 no cartão em 10x/);
  } finally { t.fim(); }
});

test("perfil: só vendas, só entrega, os dois e nenhum; documento PDF e PowerPoint", async () => {
  const jpeg = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,0,3,0,4,3,1,0x22,0,2,0x11,1,3,0x11,1,0xff,0xd9]), Buffer.alloc(120)]).toString("base64");
  const entrega = { cliente: "Cliente Fictício", proposta: "LE 0001-01-27", cidade: "Sorocaba", data: "2027-01-10",
    placas: 4, potencia_placa: 620, app: "AppTeste", usuario: "Cliente", acesso: "cliente@exemplo.com", senha: "segredo-teste",
    plano1: 500, plano2: 900, plano3: 1200, fotos: { capa: jpeg, quadro1: jpeg, paineis1: jpeg } };
  for (const [perfil, vendas, entregaOk] of [
    [{ vendas: true, entrega: false }, true, false],
    [{ vendas: false, entrega: true }, false, true],
    [{ vendas: true, entrega: true }, true, true],
  ]) {
    const t = await montar(null, false, false, [], perfil);
    try {
      const login = await t.p("entrar", { usuario: "pessoa", senha: "certa" });
      assert.equal(login.s, 200); assert.deepEqual(login.v.acessos, perfil);
      assert.equal((await t.p("eu")).v.acessos.vendas, vendas);
      assert.equal((await t.p("kits", D)).s, vendas ? 200 : 403);
      const pdf = await t.p("entrega/documento", { ...entrega, formato: "pdf" });
      assert.equal(pdf.s, entregaOk ? 200 : 403);
      if (entregaOk) {
        assert.match(pdf.tipo, /pdf/); assert.ok(pdf.texto.startsWith("%PDF"));
        assert.match(pdf.nome, /Entrega/);
        const pptx = await t.p("entrega/documento", { ...entrega, formato: "pptx" });
        assert.equal(pptx.s, 200); assert.match(pptx.tipo, /presentationml/);
        assert.equal(pptx.texto.slice(0, 2), "PK");
        assert.equal((await t.p("entrega/documento", { formato: "pdf" })).s, 400);
      }
    } finally { t.fim(); }
  }
  const t = await montar(null, false, false, [], { vendas: false, entrega: false });
  try { assert.equal((await t.p("entrar", { usuario: "pessoa", senha: "certa" })).s, 403); } finally { t.fim(); }
});
test("busca de leads: telefone e encerrados do próprio vendedor, e nome parecido avisa antes de duplicar", async () => {
  const t = await montar(); await t.p("entrar", { usuario: "pessoa", senha: "certa" });
  const op = (id, x) => ({ id, numero: "LE " + id, tipo: "instalacao", etapa: "LEAD", vendedor: "Pessoa Teste", cliente_nome: "Fulano Exemplo", telefone: "15 90000-3333", cidade: "Itu", ...x });
  t.ops.push(op(11, { cliente_nome: "Maria Aparecida Modelo" }), op(12, { etapa: "PERDIDO" }), op(13, { vendedor: "Outra Pessoa" }));
  try {
    const r = (await t.p("rotina")).v;
    assert.deepEqual([r.clientes.map((x) => x.id), r.encerrados.map((x) => x.id)], [[11], [12]]); assert.equal(r.clientes[0].telefone, "15900003333");
    const rep = async (nome) => (await t.p("repetidos", { nome, whatsapp: "15900009999" })).v.oportunidades.map((x) => x.id);
    assert.deepEqual(await rep("Maria Modelo"), [11]); assert.deepEqual(await rep("Maria"), []); assert.deepEqual(await rep("Maria Outra"), []);
  } finally { t.fim(); }
});

test("entrega do app conclui no ERP: projeto certo, fotos, assinatura do cliente e feita uma vez só", async () => {
  const jpeg = "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff,0xd8,0xff,0xc0,0,17,8,0,3,0,4,3,1,0x22,0,2,0x11,1,3,0x11,1,0xff,0xd9]), Buffer.alloc(120)]).toString("base64");
  const base = { cliente: "Cliente Fictício", proposta: "LE 0001-01-27", cidade: "Sorocaba", data: "2027-01-10",
    placas: 4, potencia_placa: 620, inversor_tipo: "Microinversores", responsavel: "Pessoa Teste",
    projeto_tab: "instalacao", projeto_id: 1, projeto_codigo: "LE 0001-01-27",
    fotos: { capa: jpeg, quadro1: jpeg, paineis1: jpeg, assinatura: jpeg } };
  const t = await montar(null, false, false, [], { vendas: false, entrega: true });
  try {
    await t.p("entrar", { usuario: "pessoa", senha: "certa" });
    const lista = await t.p("entrega/projetos");
    assert.equal(lista.s, 200); assert.equal(lista.v.length, 2); assert.equal(lista.v[0].entrega, "");
    assert.equal((await t.p("entrega/concluir", { ...base, projeto_id: "" })).s, 400);
    assert.equal((await t.p("entrega/concluir", { ...base, fotos: { capa: jpeg } })).s, 400); // sem assinatura
    assert.equal((await t.p("entrega/concluir", { ...base, proposta: "LE 9999-01-27" })).s, 400); // projeto errado
    assert.equal(t.entregaErp.fotos.length, 0);
    const r = await t.p("entrega/concluir", base);
    assert.equal(r.s, 200); assert.equal(r.v.estado, "gerada"); assert.equal(r.v.ja_feita, false);
    assert.equal(t.entregaErp.fotos.length, 4); assert.equal(t.entregaErp.pdfGerado, 1);
    assert.equal(t.entregaErp.dados.aceite.cliente_nome, "Cliente Fictício");
    assert.match(t.entregaErp.dados.aceite.assinatura_cliente, /^[0-9a-f]{12}\.jpg$/);
    assert.equal(t.entregaErp.dados.resumo.placas, 4);
    const quadro = t.entregaErp.dados.secoes.find((x) => x.chave === "quadro");
    assert.equal(quadro.fotos.length, 1); assert.equal(quadro.texto, "texto padrão");
    assert.equal((await t.p("entrega/projetos")).v[0].entrega, "gerada");
    const deNovo = await t.p("entrega/concluir", base); // não duplica nem refaz
    assert.equal(deNovo.v.ja_feita, true); assert.equal(t.entregaErp.fotos.length, 4); assert.equal(t.entregaErp.pdfGerado, 1);
    const jaGerada = await t.p("entrega/concluir", { ...base, projeto_id: 2, proposta: "LE 0002-01-27", cliente: "Outro Fictício" });
    assert.equal(jaGerada.v.ja_feita, true);
  } finally { t.fim(); }
  const sem = await montar(null, false, false, [], { vendas: true, entrega: false });
  try {
    await sem.p("entrar", { usuario: "pessoa", senha: "certa" });
    assert.equal((await sem.p("entrega/projetos")).s, 403);
    assert.equal((await sem.p("entrega/concluir", base)).s, 403);
  } finally { sem.fim(); }
});
