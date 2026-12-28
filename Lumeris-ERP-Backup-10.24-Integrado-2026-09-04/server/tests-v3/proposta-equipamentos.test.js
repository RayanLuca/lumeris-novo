"use strict";
// Equipamentos da proposta (28/12/2026): vêm do kit escolhido; sem kit, do cadastro de kits.
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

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
  c = await gerar(await salvar({ modulos: 9 }));
  assert.deepEqual([c.moduleBrand, c.inverterBrand, c.serviceEntrance], ["", "", "A confirmar"]);

  // o contrato leva os mesmos equipamentos e a garantia do kit
  const previa = await previaContrato(solta);
  assert.match(previa.dados.itens.join("|"), /2 MICRO INVERSORES SOLARES \(2,5KW\) MARCA B/);
  assert.equal(previa.dados.garantia_inversor_anos, 12);

  // o cadastro grava e devolve os campos novos
  await rotaKitsHomologacoes("PUT", `kits/${k1.id}`, { ...k1, padrao_entrada: "3 X 63A", modulo_bifacial: false }, {}, "teste", null, admin);
  const depois = await lerKit(k1.id);
  assert.deepEqual([depois.padrao_entrada, depois.modulo_bifacial], ["3 X 63A", false]);
});
