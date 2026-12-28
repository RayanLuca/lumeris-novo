"use strict";
// Leitor da conta de energia e o que ele preenche (cadastro, homologação, proposta e contrato). Dados fictícios; os
// desenhos copiam as faturas da CPFL, CETRIL e Elektro. A parte com banco só roda com LUMERIS_TESTE_PG (banco vazio de teste).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const lib = path.join(__dirname, "../../src/v2/lib");
const url = (t) => "data:text/javascript;base64," + Buffer.from(t).toString("base64");
const leitor = () => import(url(fs.readFileSync(path.join(lib, "contaEnergia.js"), "utf8")
  .replace("./municipiosSP", url(fs.readFileSync(path.join(lib, "municipiosSP.js"), "utf8")))));
// "x:texto | x:texto" por linha
const pagina = (t) => [t.trim().split("\n").map((l, i) => l.trim().split(" | ").map((p) => {
  const [, x, s] = p.match(/^(\d+):(.*)$/); return [Number(x), s, s.length * 4, 800 - i * 10]; }))];
const RET = ["JAN", "DEZ", "NOV", "OUT", "SET", "AGO", "JUL", "JUN", "MAI", "ABR", "MAR", "FEV"];

test("CPFL DANF3E: endereço da unidade, UC nova e 12 meses", async () => {
  const { lerContaEnergia } = await leitor();
  const { conta, faltou, avisos } = lerContaEnergia(pagina(`
    139:COMPANHIA PIRATININGA DE FORÇA E LUZ
    59:FULANO FICTICIO DA SILVA
    59:R DE CORRESPONDENCIA 99
    59:JD LONGE
    59:18000-000 SOROCABA SP
    198:Bifásico
    40:FULANO FICTICIO DA SILVA | 298:1.234.567.890-12
    40:R DAS FLORES, 42 LT 42 QD N
    40:JD TESTE SAO ROQUE - SP
    40:18130-000
    40:CPF: ******.538-**
    41:Consumo Uso Sistema [KWh]-TUSD DEZ/26 | 149:kWh | 176:357,0000 | 213:0,43040000
    457:DEZ 26 | 473:llllll | 476:l | 522:357 | 539:32
    457:NOV 26 | 473:llllll | 522:206 | 539:31
    457:MAR 26 | 473:lllll | 479:l | 522:1.333 | 539:30
    457:DEZ 25 | 473:lllll | 522:212 | 539:33`));
  assert.deepEqual([conta.titular, conta.logradouro, conta.numero, conta.complemento, conta.bairro, conta.cep, conta.municipio, conta.uf],
    ["FULANO FICTICIO DA SILVA", "R DAS FLORES", "42", "LT 42 QD N", "JD TESTE", "18130-000", "São Roque", "SP"]);
  assert.deepEqual([conta.uc, conta.distribuidora, conta.ligacao], ["1.234.567.890-12", "CPFL Piratininga", "Bifásico"]);
  assert.deepEqual([conta.consumo[11], conta.consumo[10], conta.consumo[2], conta.consumo[0]], [357, 206, 1333, null], "dezembro é o mais recente");
  assert.deepEqual([faltou, avisos], [[], []]);
});

test("CPFL até 2025: ano escrito só em janeiro e no primeiro mês", async () => {
  const { lerContaEnergia } = await leitor();
  const linhas = RET.map((m, i) => `${i < 2 ? 50 : 62}:${i === 0 ? "2025 " : i === 1 ? "2024 " : ""}${m} | 77:lllllll | 163:${500 + i} | 179:30`).join("\n");
  const { conta } = lerContaEnergia(pagina(`
    51:EMPRESA FICTICIA LTDA | 303:CNPJ: 11.222.333/0001-81
    51:AL MODELO, 127 | 303:INSC.EST: ISENTO
    51:LOT TESTE | 303:CLASSIFICAÇÃO: Trifásico
    51:18073-410 SOROCABA - SP
    218:INSTALAÇÃO
    303:JAN/2025 | 380:28/01/2025
    66:www.cpfl.com.br | 218:4001400000
    48:0605 | 61:Consumo Uso Sistema [KWh]-TUSD | 185:JAN/25 | 214:500,000 | 239:kWh | 265:0,43
    ${linhas}`));
  assert.deepEqual([conta.uc, conta.distribuidora, conta.bairro, conta.numero], ["4001400000", "CPFL Piratininga", "LOT TESTE", "127"]);
  assert.deepEqual([conta.historico[0].mes, conta.historico.at(-1).mes, conta.consumo.filter((v) => v === null).length], ["2024-02", "2025-01", 0]);
});

test("consumo baixo não é confundido com o ano", async () => {
  const { lerContaEnergia } = await leitor();
  const { conta } = lerContaEnergia(pagina(`
    44:JUN/2026 | 107:24/06/2026
    41:Consumo Uso Sistema [KWh]-TUSD JUN/26 | 149:kWh | 176:129,0000 | 213:0,43040000
    457:JUN 26 | 473:lllll | 522:129
    457:MAR 26 | 473:ll | 522:37 | 539:32
    457:JAN 26 | 473:ll | 522:26 | 539:29
    457:SET 25 | 522:0 | 539:33`));
  assert.deepEqual([0, 2, 5, 8].map((i) => conta.consumo[i]), [26, 37, 129, 0], "junho sai dos itens da fatura");
});

test("CETRIL e Elektro, nas versões antiga e nova", async () => {
  const { lerContaEnergia } = await leitor();
  const cet = lerContaEnergia(pagina(`
    156:Cooperativa de Eletrificação de Ibiúna e Região
    23:FULANO FICTICIO - 05/11/2026 09:03:20
    23:EST MUNICIPAL TESTE, S/N
    23:BAIRRO TESTE / Ibiúna-SP
    23:CEP: 18 150-000
    219:12.345.678-90
    481:10/2026 | 535:1122 | 556:33
    481:09/2026 | 537:870 | 556:29
    481:08/2026 | 537:830 | 556:30`)).conta;
  assert.deepEqual([cet.titular, cet.numero, cet.municipio, cet.uc, cet.distribuidora, cet.consumo[9]], ["FULANO FICTICIO", "S/N", "Ibiúna", "12.345.678-90", "CETRIL (Ibiúna)", 1122]);
  const antiga = lerContaEnergia(pagina(`
    46:FULANO FICTICIO
    46:EST MUNICIPAL TESTE, S/N | 274:Tensão: 220/127V
    46:CUPIM, Ibiúna - SP - 18150-000
    85:UC | 143:MÊS FATURAMENTO
    73:370001 | 171:01/2025
    46:01/2025 | 121:87 | 146:Lido | 172:32
    46:12/2024 | 121:91 | 172:28
    46:11/2024 | 119:104 | 146:Lido | 172:31
    197:cetril.com.br`)).conta;
  assert.deepEqual([antiga.uc, antiga.bairro, antiga.consumo[0], antiga.consumo[11]], ["370001", "CUPIM", 87, 91]);
  const ek = lerContaEnergia(pagina(`
    43:EMPRESA FICTICIA
    43:RUA TESTE, 10 - CASA 2 - BRO TESTE
    43:PIEDADE - SP - CEP 18170-000
    44:18560 | 74:15760 | 104:16000 | 134:19840
    42:DEZ/24 | 72:NOV/24 | 102:OUT/24 | 132:SET/24
    233:www.neoenergia.com/sp
    123:Seu Código | 228:Controle Nº
    123:17000000 | 206:01-2`)).conta;
  assert.deepEqual([ek.distribuidora, ek.uc, ek.bairro, ek.complemento, ek.consumo[11], ek.consumo[8]], ["Neoenergia Elektro", "17000000", "BRO TESTE", "CASA 2", 18560, 19840]);
  const ekNova = lerContaEnergia(pagina(`
    210:CNPJ 02.328.280/0001-97
    467:OCT25 | 556:17680 | 571:29
    467:SEP25 | 556:20720 | 571:33
    467:FEB25 | 556:17360 | 571:30`)).conta;
  assert.deepEqual([ekNova.distribuidora, ekNova.consumo[9], ekNova.consumo[1]], ["Neoenergia Elektro", 17680, 17360]);
});

test("várias faturas se juntam; documento sem conta não inventa dados", async () => {
  const { juntarHistoricos, dozeMeses, lerContaEnergia } = await leitor();
  const j = juntarHistoricos([{ mes: "2026-02", kwh: 10 }], [{ mes: "2026-02", kwh: 99 }, { mes: "2026-01", kwh: 20 }]);
  assert.deepEqual(dozeMeses(j).slice(0, 3), [20, 10, null]);
  const r = lerContaEnergia(pagina("10:Orçamento de telhado\n10:Total 25/12/2026 350,00"));
  assert.deepEqual([r.conta.titular, r.conta.uc, r.conta.historico.length, r.faltou.length], ["", "", 0, 6]);
});

test("consumo do gráfico: mês sem leitura usa a média; valor inválido é recusado", () => {
  const { consumoMensal, limparConta } = require("../v2/core/conta-energia");
  assert.deepEqual(consumoMensal({ consumo: [100, null, 300, ...Array(9).fill(200)] }).slice(0, 3), [100, 200, 300]);
  assert.equal(consumoMensal(null), null);
  assert.equal(consumoMensal({ consumo: Array(12).fill(null) }), null);
  assert.throws(() => limparConta({ uc: "1", consumo: ["abc"] }), /kWh/);
  assert.throws(() => limparConta({}), /Nada para salvar/);
});

test("salvar a conta completa cadastro, homologação, proposta e contrato", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), { rotaCrm } = require("../v2/api/crm"), hom = require("../v2/api/kits-homologacoes");
  t.after(() => v2.db().end());
  await v2.migrate();
  const conta = { titular: "SAMPLO FICTICIO DA SILVA", logradouro: "R DAS FLORES", numero: "42", complemento: "LT 1", bairro: "JD TESTE", cep: "18000-000", municipio: "Sorocaba", uf: "SP",
    distribuidora: "CPFL Piratininga", uc: "1.234.567.890-12", historico: [], consumo: [397, 282, 333, 299, 228, 233, 228, 227, 206, 280, 206, 357] };
  const put = async (id, corpo) => (await rotaCrm("PUT", `crm/oportunidades/${id}/conta-energia`, corpo, {}, "teste", null, null)).valor;
  const nova = async (nome, cid) => (await v2.one("INSERT INTO crm_oportunidades (cliente_nome, cliente_id, empresa) VALUES ($1,$2,'LUMERIS') RETURNING id", [nome, cid || null])).id;
  const cad = (nome, dados) => v2.one("INSERT INTO fiscal_tomadores (nome, dados) VALUES ($1,$2) RETURNING id", [nome, JSON.stringify(dados)]);

  // nome incompleto, sem endereço: completa tudo, inclusive a proposta salva
  const c1 = await cad("Samplo", { telefone: "15999990000" });
  const o1 = await nova("Samplo", c1.id);
  await v2.query("INSERT INTO homologacoes (cliente_nome, oportunidade_id, distribuidora, uc) VALUES ('Samplo',$1,'CPFL Piratininga','')", [o1]);
  const p1 = (await v2.one("INSERT INTO precificacoes (cliente, empresa, oportunidade_id, preco, entrada, resultado, opcao, criado_em, atualizado_em) VALUES ('Samplo','LUMERIS',$1,10000,$2,$3,'completa','2026-12-28','2026-12-28') RETURNING id",
    [o1, JSON.stringify({ modulos: 8, wp: 600, forma: "avista" }), JSON.stringify({ kwp: 4.8, forma: "avista", inversor_kw: 5, opcoes: { completa: { preco: 10000 } }, valor: { geracao_mes: 392, tarifa: 1 } })])).id;
  const r = await put(o1, { conta, completar_cadastro: true, completar_nome: true });
  assert.deepEqual(r.completou, ["cidade da oportunidade", "nome completo do cliente", "endereço do cliente", "UC da homologação"]);
  const cl = await v2.one("SELECT nome, dados FROM fiscal_tomadores WHERE id=$1", [c1.id]), d = JSON.parse(cl.dados);
  assert.deepEqual([cl.nome, d.logradouro, d.cep, d.telefone], ["SAMPLO FICTICIO DA SILVA", "R DAS FLORES", "18000000", "15999990000"]);
  const { dados } = await require("../v2/api/contrato").previaContrato(p1);
  assert.equal(dados.contratante_nome, "SAMPLO FICTICIO DA SILVA");
  assert.match(dados.contratante_endereco, /R DAS FLORES/);
  assert.match(dados.instalacao_endereco, /R DAS FLORES, 42 LT 1 - JD TESTE/);
  assert.equal((await hom.rotaKitsHomologacoes("GET", "homologacoes/opcoes", null, {}, "teste", null)).valor.oportunidades.find((x) => x.id === Number(o1)).uc, conta.uc);
  // a proposta manda para o PDF o consumo da conta
  const pdf = require("../services/proposal-pdf"), original = pdf.generateLevProposalPdf; let corpo;
  pdf.generateLevProposalPdf = async (x) => { corpo = x; return Buffer.from("%PDF-"); };
  t.after(() => { pdf.generateLevProposalPdf = original; });
  await require("../v2/api/precificacao").rotaPrecificacao("GET", `precificacao/orcamentos/${p1}/pdf`, null, {}, "teste", null, null);
  assert.deepEqual(corpo.proposal.monthlyConsumption, conta.consumo);
  assert.equal(corpo.clientName, "SAMPLO FICTICIO DA SILVA");

  // cadastro com endereço e nome de outra pessoa: nada é trocado
  const c2 = await cad("Beltrana Outra", { logradouro: "Rua Antiga", numero: "1", cep: "18000001" });
  const r2 = await put(await nova("Beltrana Outra", c2.id), { conta, completar_cadastro: true, completar_nome: true });
  assert.deepEqual(r2.completou, ["cidade da oportunidade"]);
  assert.equal(JSON.parse((await v2.one("SELECT dados FROM fiscal_tomadores WHERE id=$1", [c2.id])).dados).logradouro, "Rua Antiga");

  // sem cadastro: cria com nome e endereço; sem marcar, não mexe
  const o3 = await nova("Cicrano Sem Cadastro");
  assert.deepEqual((await put(o3, { conta })).completou, ["cidade da oportunidade"]);
  assert.deepEqual((await put(o3, { conta, completar_cadastro: true })).completou, ["cadastro do cliente", "endereço do cliente"]);
  const o3b = await v2.one("SELECT t.nome, t.dados FROM crm_oportunidades o JOIN fiscal_tomadores t ON t.id=o.cliente_id WHERE o.id=$1", [o3]);
  assert.deepEqual([o3b.nome, JSON.parse(o3b.dados).municipio], ["Cicrano Sem Cadastro", "Sorocaba"]);
});
