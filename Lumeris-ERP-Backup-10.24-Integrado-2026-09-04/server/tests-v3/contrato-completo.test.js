"use strict";
// Contrato completo (28/12/2026): parcelas, conta para receber, fornecedora, bateria, prazo e o que falta por etapa. Dados fictícios.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
const { parcelasDoContrato } = require("../v2/core/pagamento-contrato");
const { montarDados, textoContrato } = require("../v2/api/contrato");

test("parcelas: modelos, valor digitado, centavos e boletos; tela e servidor iguais", async () => {
  const tela = await import("data:text/javascript;base64," + fs.readFileSync(path.join(__dirname, "../../src/v2/lib/pagamentoContrato.js")).toString("base64"));
  const ver = (v, p) => {
    const r = parcelasDoContrato(v, p);
    assert.deepEqual(tela.parcelasDoContrato(v, p), r);
    return r;
  };
  const vals = (v, p) => ver(v, p).parcelas.map((x) => x.valor);
  assert.deepEqual(vals(17800, { modelo: "50_50" }), [8900, 8900]);
  assert.deepEqual(vals(32800, { modelo: "50_25_25" }), [16400, 8200, 8200]);
  assert.deepEqual(vals(100.01, { modelo: "50_25_25" }), [50.01, 25, 25]);
  for (const digitado of ["10.000", "10.000,00", "10000", 10000]) assert.deepEqual(vals(17800, { modelo: "50_50", parcelas: [{ valor: digitado }] }), [10000, 7800]);
  assert.match(ver(17800, { modelo: "50_50", parcelas: [{ valor: "20000" }] }).erro, /passam do valor/);
  const b = ver(40000, { modelo: "boletos", qtd: "4", primeiro: "2026-10-31" }).parcelas;
  assert.deepEqual(b.map((x) => [x.valor, x.vencimento]), [[10000, "2026-10-31"], [10000, "2026-11-30"], [10000, "2026-12-31"], [10000, "2027-01-31"]]);
  assert.deepEqual(vals(100, { modelo: "boletos", qtd: 3, primeiro: "2026-01-05" }), [33.33, 33.33, 33.34]);
  assert.match(ver(100, { modelo: "boletos", qtd: 3 }).erro, /vencimento/);
  assert.match(ver(100, { modelo: "boletos", qtd: 0, primeiro: "2026-01-05" }).erro, /quantidade/);
  assert.deepEqual(ver(100, null), { parcelas: [], erro: "" });
});

const config = { prazo_dias: 20, fornecedor: { nome: "FORNECEDORA PADRÃO LTDA", documento: "11222333000181", endereco: "Rua F, 1", telefone: "" },
  representante: { nome: "Pessoa Representante", rg: "1", documento: "39053344705", endereco: "Rua R, 2", cep: "18000-001", cidade: "Sorocaba", uf: "SP" },
  contas: [{ empresa: "LUMERIS", banco: "Banco B", conta: "2", pix: "" }, { empresa: "LUMERIS", banco: "Banco A", agencia: "0001", conta: "1", pix: "chave", padrao: true }, { empresa: "ILUMINAR", banco: "Banco C", conta: "3" }] };
const base = (entrada, preco = 32800, forma = "avista") => ({ config, op: { empresa: "LUMERIS", email: "cliente@exemplo.com" }, tom: { nome: "Cliente", cpf_cnpj: "11144477735", logradouro: "Rua Um", numero: "1", cep: "18000000", municipio: "Sorocaba", uf: "SP" },
  emp: { razao: "E", cnpj: "11222333000181", logradouro: "Rua E", numero: "1", cep: "18000002", municipio: "Sorocaba", uf: "SP" },
  prec: { cliente: "Cliente", empresa: "LUMERIS", preco, entrada: { modulos: 10, wp: 600, ...entrada }, resultado: { forma } } });

test("contrato sai completo só com os cadastros e a proposta", () => {
  const r = montarDados(base({ pagamento: { modelo: "50_25_25" }, prazo_instalacao_dias: 15, kit_snap: { inversores: [{ marca: "M", tipo: "hibrido", kw: 6, qtd: 1 }],
    baterias: [{ marca: "B", modelo: "", kwh: 5.18, qtd: 2 }, { kwh: "5", qtd: 1 }] } }));
  assert.deepEqual(r.faltantes, []);
  const t = textoContrato(r.dados);
  assert.match(t, /1 INVERSOR SOLAR HÍBRIDO \(6KW\) M/);
  assert.match(t, /2 BATERIAS DE LÍTIO \(5,18KWH\) B;/);
  assert.match(t, /1 BATERIA DE LÍTIO \(5KWH\);/);
  assert.match(t, /Item I\. R\$ 16\.400,00 \(DEZESSEIS MIL E QUATROCENTOS REAIS\), a serem pagos como entrada/);
  assert.match(t, /Item III\. R\$ 8\.200,00 .*30 \(trinta\) dias após a instalação/);
  assert.match(t, /Banco: Banco A\nAgência: 0001\nNúmero da conta: 1\nPIX: chave/);
  assert.ok(!/Banco B|Banco C/.test(t), "só a conta padrão da empresa");
  assert.match(t, /até 15 \(quinze\) dias uteis de sol/);
  assert.match(t, /no prazo de 15 dias uteis de sol/);
  assert.ok(!/30 dias uteis/.test(t), "as duas cláusulas com o mesmo prazo");
  assert.match(t, /FORNECEDORA PADRÃO LTDA - CNPJ 11\.222\.333\/0001-81, Rua F, 1/);
});
test("fornecedora do kit vale no lugar da padrão; financiamento sem conta; boleto com e-mail; prazo padrão", () => {
  const kit = montarDados(base({ kit_snap: { fornecedor: { nome: "OUTRA", documento: "11444777000161", endereco: "Rua O" } } })).dados;
  assert.deepEqual([kit.fornecedor_nome, kit.fornecedor_documento, kit.prazo_instalacao_dias], ["OUTRA", "11.444.777/0001-61", 20]);
  const fin = montarDados(base({ pagamento: { modelo: "50_50" } }, 67000, "financiamento")).dados;
  assert.deepEqual(fin.conta_recebimento, []);
  assert.equal(fin.pagamento.length, 1);
  assert.match(fin.pagamento[0], /financiamento bancário, ficando a conclusão/);
  const bol = montarDados(base({ pagamento: { modelo: "boletos", qtd: 11, primeiro: "2026-09-05" } }, 40000)).dados;
  assert.match(bol.pagamento[0], /boleto bancário com vencimento em 05\/09\/2026, enviado ao e-mail cliente@exemplo\.com/);
  assert.match(textoContrato(bol), /Item XI\. /);
  // boletos sem data voltam como falta
  assert.ok(montarDados(base({ pagamento: { modelo: "boletos", qtd: 4 } })).faltantes.some((f) => f.campo === "pagamento"));
  // número no lugar da rua não passa
  const b = base({}); b.tom.logradouro = "111.444.777-35"; b.tom.numero = "";
  assert.ok(montarDados(b).faltantes.some((f) => f.campo === "contratante_endereco"));
});

test("a empresa escolhida no CRM manda no contrato", async () => {
  const b = base({ pagamento: { modelo: "50_50" } });
  b.op.empresa = "ILUMINAR"; b.emp = { razao: "ILUMINAR EXEMPLO LTDA", cnpj: "11444777000161", logradouro: "Rua I", numero: "2", cep: "18000003", municipio: "Sorocaba", uf: "SP" };
  let d = montarDados(b).dados;
  assert.deepEqual([d.empresa, d.contratada_nome, d.conta_recebimento[0], d.representante_nome], ["ILUMINAR", "ILUMINAR EXEMPLO LTDA", "Banco: Banco C", "Pessoa Representante"]);
  b.config = { ...config, representante_iluminar: { ...config.representante, nome: "Outra Pessoa" } };
  d = montarDados(b).dados;
  assert.equal(d.representante_nome, "Outra Pessoa");
  assert.equal(montarDados({ ...b, op: { empresa: "LUMERIS" } }).dados.representante_nome, "Pessoa Representante");
  assert.equal(montarDados({ ...b, op: {}, prec: { ...b.prec, empresa: "" } }).dados.empresa, "LUMERIS", "sem escolha, Lumeris");
  assert.equal(montarDados({ ...b, extra: { empresa: "LUMERIS" } }).dados.empresa, "ILUMINAR", "a tela não troca a empresa por fora do CRM");
  const { gerarPdf, gerarDocx } = require("../v2/api/contrato");
  assert.ok((await gerarPdf(d, "CTR-1", false)).length > 5000);
  assert.ok(gerarDocx(d).length > 5000);
});

test("leitura do contrato assinado: representante, fornecedora e conta", async () => {
  const { lerContratoAssinado, juntaContrato } = await import("data:text/javascript;base64," + fs.readFileSync(path.join(__dirname, "../../src/v2/lib/contratoAssinado.js")).toString("base64"));
  const doc = (banco, conta) => ["de um lado FULANO, pessoa física, inscrito no CPF sob nº. 111.444.777-35, brasileiro, residente e domiciliado na Rua Z, 9 no",
    "município de Itu, doravante CONTRATANTE e de outro lado, LUMERIS ENGENHARIA LTDA empresa individual, inscrito no CNPJ nº 11.222.333/0001-81 ,",
    "com sede na Rua S, nº 1, no Município de Sorocaba, no Estado de São Paulo, CEP: 18.000-000, neste ato representada seu proprietário, Sr. PESSOA",
    "DE TESTE, portador da cédula de identidade RG nº 123456789 SSP/SP, inscrito no CPF/MF nº 390.533.447-05, residente e domiciliado na Rua Das",
    "Flores, 25 LT 2 QD C, Município de Sorocaba, Estado de São Paulo, CEP: 18001-222, doravante simplesmente denominada CONTRATADA têm entre si",
    "por ela adquiridos junto à FORN LTDA – CNPJ 11.444.777/0001-61, Rua K, 300 – CEP 13.000-000 – Distrito, Vinhedo – SP Telefone: 19 3000-0000, composto",
    "Banco: " + banco, "Agência: 0001", "Número da conta: " + conta, "Tipo: Conta corrente", "CNPJ: 11.222.333/0001-81", "Nome: LUMERIS ENGENHARIA LTDA", "PIX: chave-" + conta];
  const r = lerContratoAssinado(doc("290 - PagSeguro Internet S.A.", "111-1"));
  assert.deepEqual(r.representante, { nome: "PESSOA DE TESTE", rg: "123456789", documento: "390.533.447-05", endereco: "Rua Das Flores, 25 LT 2 QD C", cidade: "Sorocaba", uf: "SP", cep: "18001-222" });
  assert.deepEqual(r.fornecedor, { nome: "FORN LTDA", documento: "11.444.777/0001-61", endereco: "Rua K, 300 – CEP 13.000-000 – Distrito, Vinhedo – SP", telefone: "19 3000-0000" });
  assert.deepEqual([r.empresa, r.conta.conta, r.conta.pix, r.conta.titular], ["LUMERIS", "111-1", "chave-111-1", "LUMERIS ENGENHARIA LTDA"]);
  const vazio = { representante: { nome: "" }, representante_iluminar: { nome: "" }, fornecedor: { nome: "" }, contas: [] };
  let j = juntaContrato(vazio, r);
  assert.equal(j.config.contas[0].padrao, true, "a primeira conta da empresa vira padrão");
  j = juntaContrato(j.config, lerContratoAssinado(doc("007 - BANCO INTER S.A.", "222-2")));
  assert.deepEqual(j.config.contas.map((c) => [c.banco, c.padrao]), [["290 - PagSeguro Internet S.A.", false], ["077 - Banco Inter S.A.", true]]);
  assert.deepEqual(juntaContrato(j.config, r).achou, [], "não repete o que já tem");
  assert.deepEqual(lerContratoAssinado(["nada aqui"]), { empresa: "LUMERIS", representante: null, fornecedor: null, conta: null });
});

test("banco: configuração, kit com bateria e faltas por etapa", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), cc = require("../v2/api/contrato-config"), c = require("../v2/api/contrato");
  const { rotaPrecificacao } = require("../v2/api/precificacao"), { rotaKitsHomologacoes: rotaKits } = require("../v2/api/kits-homologacoes");
  t.after(() => v2.db().end());
  await v2.migrate(); await v2.migrate();
  assert.equal((await cc.configContrato()).prazo_dias, 20);
  const op = (await v2.one("INSERT INTO crm_oportunidades (cliente_nome, empresa, tipo) VALUES ('Cliente Fictício Um','LUMERIS','instalacao') RETURNING id")).id;
  let f = await c.faltasDoContrato(op);
  assert.equal(f.proposta, false);
  assert.ok(f.faltas.length > 0 && f.faltas.every((x) => x.etapa === "dados"));
  await v2.query("INSERT INTO precificacoes (cliente, empresa, oportunidade_id, preco, entrada, resultado, criado_em) VALUES ('Cliente Fictício Um','LUMERIS',$1,10000,$2,$3,'2026-12-28')",
    [op, JSON.stringify({ modulos: 8, wp: 600, forma: "avista" }), JSON.stringify({ forma: "avista" })]);
  f = await c.faltasDoContrato(op);
  const etapas = (r) => [...new Set(r.faltas.map((x) => x.etapa))].sort();
  assert.deepEqual(etapas(f), ["config", "dados", "precificacao"], "o local da obra não é cobrado duas vezes");
  await cc.salvarConfigContrato(config, "teste", null);
  const salvo = await cc.configContrato();
  assert.deepEqual(salvo.contas.map((x) => x.padrao), [false, true, true], "a única conta da outra empresa vira padrão");
  assert.equal((await c.faltasDoContrato(op)).faltas.some((x) => /ornecedora|epresentante/.test(x.rotulo)), false);
  assert.equal((await v2.all("SELECT 1 FROM trilha WHERE ref='contrato_config'")).length, 1);
  await cc.salvarConfigContrato(salvo, "teste", null);
  assert.equal((await v2.all("SELECT 1 FROM trilha WHERE ref='contrato_config'")).length, 1, "sem mudança não grava");
  for (const [m, re] of [[{ prazo_dias: 400 }, /Prazo/], [{ fornecedor: { nome: "X" } }, /CNPJ/], [{ contas: [{ empresa: "LUMERIS", banco: "B" }] }, /PIX/],
    [{ contas: [{ empresa: "LUMERIS", banco: "B", conta: "1", padrao: true }, { empresa: "LUMERIS", banco: "C", conta: "1", padrao: true }] }, /só uma/]])
    await assert.rejects(cc.salvarConfigContrato({ ...config, ...m }, "teste"), re);
  // vendedor lê, não altera
  const rota = (method, usuario, body) => rotaPrecificacao(method, "precificacao/contrato-config", body, {}, "v", null, usuario);
  await assert.rejects(rota("PUT", { tipo: "funcionario" }, config), /administrador/);
  const lido = (await rota("GET", { tipo: "funcionario" })).valor;
  assert.deepEqual([lido.pode_editar, lido.prazo_dias], [false, 20]);
  // kit híbrido grava e volta igual; a fornecedora dele entra no contrato da proposta sem kit escolhido
  const kit = { nome: "K", modulo_marca: "M", modulo_wp: 600, modulo_qtd: 8, inversores: [{ marca: "I", tipo: "hibrido", kw: 6, qtd: 1 }], custo: 5000,
    baterias: [{ marca: "B", modelo: "", kwh: 5.18, qtd: 2 }], fornecedor: { nome: "FORN DO KIT", documento: "11444777000161", endereco: "Rua K, 1" } };
  const rk = async (m, b) => (await rotaKits(m, "kits", b, {}, "v", null, { tipo: "admin" })).valor;
  await rk("POST", kit);
  const [k] = await rk("GET");
  assert.deepEqual([k.inversores[0].tipo, k.baterias, k.fornecedor.nome], ["hibrido", kit.baterias, "FORN DO KIT"]);
  await assert.rejects(rk("POST", { ...kit, baterias: [{ marca: "B", qtd: 1 }] }), /capacidade/);
  const previa = await c.previaContrato((await v2.one("SELECT id FROM precificacoes")).id);
  assert.equal(previa.dados.fornecedor_nome, "FORN DO KIT");
  assert.ok(previa.dados.itens.some((x) => /2 BATERIAS DE LÍTIO \(5,18KWH\) B/.test(x)));
  assert.equal(previa.contas.length, 2);
  // trocar a empresa depois de gerar traz de novo os dados da outra empresa
  const pid = (await v2.one("SELECT id FROM precificacoes")).id;
  for (const [e, razao] of [["LUMERIS", "EMPRESA L LTDA"], ["ILUMINAR", "EMPRESA I LTDA"]]) {
    await v2.query("INSERT INTO fiscal_empresas (empresa, dados, atualizado_em) VALUES ($1,$2,'x') ON CONFLICT (empresa) DO UPDATE SET dados=excluded.dados",
      [e, JSON.stringify({ razao, cnpj: "11222333000181", logradouro: "Rua E", numero: "1", cep: "18000002", municipio: "Sorocaba", uf: "SP" })]);
  }
  await c.salvarContrato(pid, { contratante_documento: "11144477735", contratante_endereco: "Rua A 1", contratante_cep: "18000000", contratante_cidade: "Sorocaba", contratante_uf: "SP" }, "teste");
  assert.equal((await c.previaContrato(pid)).dados.contratada_nome, "EMPRESA L LTDA");
  await v2.query("UPDATE crm_oportunidades SET empresa='ILUMINAR' WHERE id=$1", [op]);
  const troca = await c.previaContrato(pid);
  assert.deepEqual([troca.empresa, troca.empresa_proposta, troca.dados.contratada_nome, troca.dados.conta_recebimento[0], troca.dados.contratante_endereco],
    ["ILUMINAR", "LUMERIS", "EMPRESA I LTDA", "Banco: Banco C", "Rua A 1"]);
});
