"use strict";
// Equipamentos da proposta (28/12/2026): vêm do kit escolhido; sem kit, do cadastro de kits.
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("padrão de entrada automático: fases por inversor, disjuntor pela carga total da GED 13", async () => {
  const { padraoDosInversores } = require("../v2/core/padrao-entrada");
  const tela = await import("data:text/javascript;base64," + require("node:fs").readFileSync(require("node:path").join(__dirname, "../../src/v2/lib/padrao.js")).toString("base64"));
  const casos = [
    // [kW de cada um, quantidade]...  bifásico: nenhum inversor acima de 10 kW
    [[[2.5, 1]], "2 X 63A"], [[[2.5, 4]], "2 X 63A"], [[[2.5, 5]], "2 X 63A"], [[[10, 1]], "2 X 63A"], [[[6, 3]], "2 X 63A"], [[[2.5, 8]], "2 X 80A"], [[[5, 5]], "2 X 80A"],
    // o bifásico tem limite de 25 kW no total; acima dele, trifásico
    [[[2.5, 10]], "2 X 80A"], [[[2.5, 11]], "3 X 80A"], [[[10, 5]], "3 X 150A"],
    // exemplos do usuário: 10 de 2 kW continuam bifásicos; 1 de 11 kW já é trifásico
    [[[2, 10]], "2 X 80A"], [[[11, 1]], "3 X 63A"],
    // trifásico: basta um inversor acima de 10 kW
    [[[10.1, 1]], "3 X 63A"], [[[12, 1]], "3 X 63A"], [[[15, 1], [2.5, 1]], "3 X 63A"], [[[12, 2]], "3 X 80A"], [[[30, 1]], "3 X 80A"], [[[38, 1]], "3 X 100A"], [[[47, 1]], "3 X 125A"],
    [[[57, 1]], "3 X 150A"], [[[75, 1]], "3 X 200A"], [[[77, 1]], "Trifásico, disjuntor a confirmar"], [[], ""], [[[0, 1]], ""]];
  for (const [invs, esperado] of casos) {
    const lista = invs.map(([kw, qtd]) => ({ kw, qtd }));
    assert.equal(padraoDosInversores(lista), esperado, JSON.stringify(invs));
    assert.equal(tela.padraoDosInversores(lista), esperado, "tela " + JSON.stringify(invs));
  }
  assert.equal(padraoDosInversores(undefined), "");
});

test("latitude pela cidade do cliente", () => {
  const { latitudeDaCidade } = require("../v2/core/latitude");
  for (const [cidade, esperado] of [["Sorocaba", "23,46 Graus"], ["Sorocaba/SP", "23,46 Graus"], ["SOROCABA - SP", "23,46 Graus"], ["São Paulo/SP", "23,65 Graus"],
    ["Mogi das Cruzes", "23,57 Graus"], ["Santa Bárbara d'Oeste", "22,80 Graus"], ["Boa Vista/RR", "3,12 Graus Norte"], ["Curitiba", "25,48 Graus"],
    ["Bom Jesus", ""], ["Sorocaba/PR", ""], ["18075000", ""], ["", ""], [null, ""]])
    assert.equal(latitudeDaCidade(cidade), esperado, String(cidade));
});

test("base de kits: escrita diferente da marca, valor do kit e quantidade fora do cadastro", async () => {
  const { baseDosKits } = require("../v2/core/base-kits");
  const tela = await import("data:text/javascript;base64," + require("node:fs").readFileSync(require("node:path").join(__dirname, "../../src/v2/lib/baseKits.js")).toString("base64"));
  const kit = (modulo_marca, modulo_qtd, marca, qtd, estrutura, custo) => ({ modulo_marca, modulo_wp: 620, modulo_qtd, estrutura, custo, cabos: "6mm² - kit", garantia_inversor: "10 anos",
    inversores: [{ marca, tipo: "micro", kw: 2.5, qtd, modelo: "X" }] });
  const kits = [kit("Marca A Solar", 6, "MarCa B", 1, "Fibrocimento", 6700), kit("Marca A", 6, "Marca B", 2, "Colonial", 4300), kit("Marca A", 6, "Marca B", 2, "Colonial", 6878.41),
    kit("Marca A", 8, "Marca B", 2, "Colonial", 8280), kit("Marca A", 8, "Marca B", 2, "Metálica", 7924)];
  const ver = (e) => {
    const r = baseDosKits(kits, { wp: 620, ...e });
    assert.deepEqual(tela.baseDosKits(kits, { wp: 620, ...e }), r);
    return r && [r.modulo_marca, r.inversores.map((i) => `${i.qtd}x${i.kw} ${i.marca}`).join("+"), r.estrutura];
  };
  assert.deepEqual(ver({ modulos: 6, kit: 6878, inversor_kw: 2.5 }), ["Marca A", "2x2.5 Marca B", "Colonial"], "o valor identifica o kit");
  assert.deepEqual(ver({ modulos: 6, kit: 9000, inversor_kw: 2.5 }), ["Marca A", "1x2.5 MarCa B", ""], "o total decide a quantidade");
  assert.deepEqual(ver({ modulos: 6, kit: 9000 }), ["Marca A", "", ""]);
  assert.deepEqual(ver({ modulos: 8, kit: 7800, inversor_kw: 2.5 }), ["Marca A", "2x2.5 Marca B", ""], "valor mais de 1% longe não escolhe kit");
  assert.deepEqual(ver({ modulos: 20, kit: 18000, inversor_kw: 10 }), ["Marca A", "4x2.5 Marca B", ""]);
  assert.deepEqual(ver({ modulos: 20, kit: 18000, inversor_kw: 6 }), ["Marca A", "", ""]);
  assert.equal(ver({ modulos: 20, wp: 700 }), null);
  assert.equal(ver({ modulos: "" }), null);
});

test("proposta mostra marca, inversores, estrutura, cabos e padrão do kit", { skip: semBanco }, async (t) => {
  const servico = require("../services/proposal-pdf");
  const original = servico.generateLevProposalPdf;
  let corpo;
  servico.generateLevProposalPdf = async (c) => { corpo = c.proposal; return original(c); };
  const v2 = require("../v2/core/database");
  const { rotaPrecificacao, pdfProposta } = require("../v2/api/precificacao");
  const { rotaKitsHomologacoes, lerKit } = require("../v2/api/kits-homologacoes");
  const { previaContrato } = require("../v2/api/contrato");
  t.after(() => { servico.generateLevProposalPdf = original; return v2.db().end(); });
  await v2.migrate();
  const admin = { tipo: "admin" };
  const kit = async (d) => {
    const r = await v2.one(`INSERT INTO kits_proposta (nome, modulo_marca, modulo_wp, modulo_qtd, inversores, estrutura, cabos, inclusos, custo, garantia_modulo, garantia_inversor, garantia_servico, padrao_entrada)
      VALUES ($1,'Marca A',620,8,$2,$3,$4,'Monitoramento / homologação',7000,'15 anos / 30 anos','12 anos','12 meses',$5) RETURNING id`,
      [d.nome, JSON.stringify([{ marca: "Marca B", modelo: d.modelo, tipo: "micro", kw: 2.5, qtd: 2 }]), d.estrutura, d.cabos, d.padrao]);
    return lerKit(Number(r.id));
  };
  const k1 = await kit({ nome: "K1", modelo: "M1", estrutura: "Colonial", cabos: "4mm² - kit", padrao: "2 X 63A" });
  assert.deepEqual([k1.padrao_entrada, k1.modulo_bifacial], ["2 X 63A", true]);
  const salvar = async (x) => (await rotaPrecificacao("POST", "precificacao/orcamentos",
    { entrada: { cliente: "CLIENTE X", empresa: "LUMERIS", equipe: "Terceirizada", modulos: 8, wp: 620, inversor_kw: 5, kit: 7000, cidade: "Sorocaba", lucro_pct: 0.15, ...x } }, {}, "teste", null, admin)).valor.id;
  const gerar = async (id) => { const r = await pdfProposta(id); assert.equal(Buffer.from(r.buffer).subarray(0, 4).toString(), "%PDF"); return corpo; };

  // com o kit escolhido
  let c = await gerar(await salvar({ kit_pronto: "sim", kit_id: String(k1.id), kit_snap: k1 }));
  assert.deepEqual([c.moduleBrand, c.inverterBrand, c.inverterPower, c.inverterQuantity, c.roofType, c.cableGauge, c.cableKit, c.included, c.serviceEntrance],
    ["MARCA A BIFACIAL", "MARCA B MICRO", "2,5 kW", 2, "Colonial", "4MM²", "KIT", "MONITORAMENTO / HOMOLOGAÇÃO", "2 X 63A"]);

  assert.match(c.city, /sorocaba/i);
  assert.equal(c.latitude, "23,46 Graus");

  // sem kit, a base completa; o que muda entre os kits fica a definir
  const solta = await salvar({});
  c = await gerar(solta);
  assert.deepEqual([c.moduleBrand, c.inverterBrand, c.inverterQuantity, c.roofType], ["MARCA A BIFACIAL", "MARCA B MICRO", 2, "Colonial"]);
  await kit({ nome: "K2", modelo: "M2", estrutura: "Fibrocimento", cabos: "4mm² - kit", padrao: "2 X 63A" });
  c = await gerar(solta);
  assert.deepEqual([c.moduleBrand, c.inverterQuantity, c.roofType, c.cableGauge], ["MARCA A BIFACIAL", 2, "", "4MM²"]);

  // proposta antiga, salva antes de o kit ter o padrão
  const { padrao_entrada: _p, modulo_bifacial: _b, ...antigo } = k1;
  assert.equal((await gerar(await salvar({ kit_snap: antigo }))).serviceEntrance, "2 X 63A");

  // o que o vendedor ajustou à mão vale; nenhum kit parecido não inventa nada
  c = await gerar(await salvar({ kit_snap: { ...k1, modulo_marca: "Outra", modulo_bifacial: false, estrutura: "Laje", auto: false } }));
  assert.deepEqual([c.moduleBrand, c.roofType], ["OUTRA", "Laje"]);
  c = await gerar(await salvar({ modulos: 9, wp: 700 }));
  assert.deepEqual([c.moduleBrand, c.inverterBrand, c.serviceEntrance], ["", "", "2 X 63A"]);
  // quantidade fora do cadastro: as marcas da base, com o total de inversores da proposta
  c = await gerar(await salvar({ modulos: 9 }));
  assert.deepEqual([c.moduleBrand, c.inverterBrand, c.inverterQuantity, c.roofType], ["MARCA A BIFACIAL", "MARCA B MICRO", 2, ""]);
  // preenchida pelo sistema e salva em branco: completa no PDF
  c = await gerar(await salvar({ kit_snap: { auto: true, modulo_marca: "", inversores: [], estrutura: "Laje" } }));
  assert.deepEqual([c.moduleBrand, c.inverterBrand, c.roofType], ["MARCA A BIFACIAL", "MARCA B MICRO", "Laje"]);
  // kit sem padrão escolhido: automático; 12,5 kW em aparelhos de 2,5 kW continua bifásico
  c = await gerar(await salvar({ kit_snap: { ...k1, padrao_entrada: "", inversores: [{ marca: "Marca B", tipo: "micro", kw: 2.5, qtd: 5 }] } }));
  assert.equal(c.serviceEntrance, "2 X 63A");
  c = await gerar(await salvar({ kit_snap: { ...k1, padrao_entrada: "", inversores: [{ marca: "Marca B", tipo: "string", kw: 12, qtd: 1 }] } }));
  assert.equal(c.serviceEntrance, "3 X 63A");

  // o contrato leva os mesmos equipamentos e a garantia do kit
  const previa = await previaContrato(solta);
  assert.match(previa.dados.itens.join("|"), /2 MICRO INVERSORES SOLARES \(2,5KW\) MARCA B/);
  assert.equal(previa.dados.garantia_inversor_anos, 12);

  // o cadastro grava e devolve os campos novos
  await rotaKitsHomologacoes("PUT", `kits/${k1.id}`, { ...k1, padrao_entrada: "3 X 63A", modulo_bifacial: false }, {}, "teste", null, admin);
  const depois = await lerKit(k1.id);
  assert.deepEqual([depois.padrao_entrada, depois.modulo_bifacial], ["3 X 63A", false]);
});

test("base de kits: valor de produtos (sem frete/seguro) também identifica o kit", async () => {
  const { baseDosKits } = require("../v2/core/base-kits");
  const tela = await import("data:text/javascript;base64," + require("node:fs").readFileSync(require("node:path").join(__dirname, "../../src/v2/lib/baseKits.js")).toString("base64"));
  // captura do Rayan (29/12/2026): kit 8x620 Ronma, 2 micro Areswatt 2,5 kW, Colonial,
  // produtos R$ 7.626,25 + frete R$ 554,70 + seguro R$ 99,39 = R$ 8.280,34
  const kits = [
    { modulo_marca: "Ronma", modulo_wp: 620, modulo_qtd: 8, estrutura: "Colonial", cabos: "6mm² - kit",
      inclusos: "Monitoramento / aterramento / string box ou proteção / homologação",
      custo: 7626.25, frete: 554.70, seguro: 99.39,
      inversores: [{ marca: "Areswatt", modelo: "AW-MIP2.5", tipo: "micro", kw: 2.5, qtd: 2 }] },
    { modulo_marca: "Outra", modulo_wp: 620, modulo_qtd: 8, estrutura: "Metálica", cabos: "6mm² - kit",
      custo: 9000, inversores: [{ marca: "X", tipo: "string", kw: 5, qtd: 1 }] }];
  for (const kit of [7626.25, 8180.95, 8280.34]) {
    const r = baseDosKits(kits, { modulos: 8, wp: 620, kit, inversor_kw: 2.5 });
    assert.deepEqual(tela.baseDosKits(kits, { modulos: 8, wp: 620, kit, inversor_kw: 2.5 }), r);
    assert.deepEqual([r.modulo_marca, r.estrutura, r.inversores.map((i) => `${i.qtd}x${i.kw} ${i.marca} ${i.tipo}`).join("+")],
      ["Ronma", "Colonial", "2x2.5 Areswatt micro"], "kit=" + kit);
  }
});
