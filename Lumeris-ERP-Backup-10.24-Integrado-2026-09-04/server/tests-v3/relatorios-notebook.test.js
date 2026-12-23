"use strict";
// Relatórios e bonificação com as contas do Financeiro do notebook. Dados fictícios.
// A parte de banco só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const N = require("../v2/api/relatorios-notebook");
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
const ler = (f) => fs.readFileSync(path.join(__dirname, "../..", f), "utf8");

test("IRPJ e CSLL do trimestre: abate 30%, adicional só acima de 60 mil", () => {
  const { impostoTrimestre } = N._internos;
  const a = impostoTrimestre(100000, 0, null);
  assert.deepEqual([a.base, a.irpj, a.adicional, a.csll].map(Math.round), [70000, 10500, 1000, 6300]);
  assert.equal(impostoTrimestre(100000, 0, 5000).base, 95000, "saldo de prejuízo informado limita o abatimento");
  const p = impostoTrimestre(-10000, 0, 5000);
  assert.deepEqual([p.base, p.irpj, p.csll, p.compensacao], [0, 0, 0, 0]);
});

test("multa indedutível, grupo da saída e nome da parcela", () => {
  const { multaIndedutivel, grupoPadrao, chaveParcela } = N._internos;
  assert.ok(multaIndedutivel("Multa de trânsito", "") && !multaIndedutivel("Multa por atraso", "") && !multaIndedutivel("Aluguel", ""));
  assert.equal(grupoPadrao("Salários e férias", ""), "Folha");
  assert.equal(grupoPadrao("Compra de material", "Loja X"), "Fornecedores");
  assert.equal(grupoPadrao("", ""), "Outros pagamentos");
  assert.equal(chaveParcela("Pagamento 03 x 16 Fulano"), chaveParcela("Pagamento 04 x 16 Fulano"));
  assert.notEqual(chaveParcela("Caixa 1"), chaveParcela("Aluguel 1"));
});

test("impressão: a regra antiga não encolhe nem esconde nada nas telas novas", () => {
  const css = ler("public/styles.css").split("@media print")[1];
  for (const s of ["button:not(.v2-app *)", "table:not(.v2-app *)", "td:not(.v2-app *)"]) assert.ok(css.includes(s), s);
  assert.match(ler("src/v2/v2-extra.css"), /\.v2-app table \{ display: table !important/);
  assert.match(ler("src/v2/V2App.jsx"), /ligarImpressao\(\)/);
});

test("as contas fecham no banco", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), app1 = require("../core/database");
  t.after(async () => { await v2.db().end(); await app1.db().end(); });
  await app1.migrate(); await v2.migrate();
  const { rotaFinanceiro } = require("../v2/api/financeiro"), ind = require("../v2/api/indicadores");
  const get = async (sub, q = {}) => (await N.rotaRelatoriosNotebook("GET", sub, {}, q)).valor;

  await v2.query("INSERT INTO instalacao (id, id_projeto, cliente, empresa, venda_valor, inicio, data_conclusao, equipe, modulos, entrada, final, data_final, status_projeto) VALUES " +
    "(9001,'IE 9001-10-26','Ana Teste','ILUMINAR',10000,'2026-10-05','2026-11-10','Própria',10,10000,0,'2026-11-12','FINALIZADO'), " +
    "(9002,'IE 9002-11-26','Beto Teste','ILUMINAR',8000,'2026-11-03',NULL,'Própria',5,0,0,NULL,'A INICIAR')");
  await v2.query("INSERT INTO bonus_participantes (id, nome, papel, ativo) VALUES (91,'Caio Teste','ajudante',1)");
  await v2.query("INSERT INTO bonus_valores (part_id, inicio, valor_modulo) VALUES (91,'2026-11-01',2)");
  await v2.query("INSERT INTO bonus_obra (ref, part_id, incluido) VALUES (9001,91,1)");
  const nota = (id, tipo, total, valores, status = "autorizada", ref = null) => v2.query(
    "INSERT INTO fiscal_notas (id, empresa, tipo, numero, status, data_emissao, valores, tomador, itens, servico, vinc_tab, vinc_ref) VALUES ($1,'ILUMINAR',$2,$3,$4,'2026-11-10',$5,'{}','[]','{}',$6,$7)",
    [id, tipo, String(id), status, JSON.stringify({ total, ...valores }), ref ? "instalacao" : null, ref]);
  await nota(9101, "NFSE", 4000, { iss: 200 }, "autorizada", 9001);
  await nota(9102, "NFSE", 700, { iss: 35 }, "cancelada");

  const c = await get("dre-contabil", { ano: "2026", visao: "ILUMINAR" }), nov = c.empresas[0].meses[10];
  assert.equal(nov.receita, 4000, "só a nota autorizada");
  assert.equal(nov.deducoes.iss, 200);
  assert.deepEqual(c.canceladas.map((n) => n.id), [9102]);
  await assert.rejects(get("dre-contabil", { ano: "2026", visao: "OUTRA" }), /Empresa inválida/);

  // relatório do período: projeto recebido sai da conta de abertos; saldo digitado é guardado
  const r = await get("relatorio", { inicio: "2026-11-01", fim: "2026-11-30", visao: "TOTAL" });
  assert.deepEqual([r.projetos.encerrados, r.projetos.novos, r.projetos.total_atualizado], [1, 1, 1]);
  const put = (body) => N.rotaRelatoriosNotebook("PUT", "relatorio", body, {});
  const salvo = (await put({ inicio: "2026-11-01", fim: "2026-11-30", saldos: { saldo_inter_iluminar: "1500.5" }, saldo_anterior: 1000 })).valor;
  assert.deepEqual([salvo.saldo_atual, salvo.saldo_anterior, salvo.variacao_caixa], [1500.5, 1000, 500.5]);
  await assert.rejects(put({ inicio: "2026-11-01", fim: "2026-11-30", saldos: { saldo_inter_iluminar: "abc" } }), /Saldo inválido/);
  await assert.rejects(put({ inicio: "2026-11-30", fim: "x", saldos: {} }), /Período inválido/);

  // planejamento: a venda a executar entra no custo previsto e as saídas fecham com os grupos
  const pl = await get("planejamento", { visao: "TOTAL", horizonte: "3", reserva: "3" });
  assert.equal(pl.meses.length, 3);
  assert.ok(pl.projetos.pendentes.some((x) => x.id === 9002));
  for (const m of pl.meses) {
    const soma = m.fixos_usados + m.recorrentes_usados + m.parcelas + m.impostos_usados + m.vendas_usadas + m.outras_saidas;
    assert.ok(Math.abs(soma - m.saidas) < 0.05, m.mes);
  }
  assert.ok((await get("comercial", { ano: "2026", visao: "TOTAL" })).vendas.length >= 2);

  // leads e propostas: um registro por mês
  const op = (body) => rotaFinanceiro("POST", "operacional", body, {}, "t", "l");
  const a = (await op({ ano: 2026, mes: 11, leads: 10, propostas: 4 })).valor.id, b = (await op({ ano: 2026, mes: 11, leads: 12 })).valor.id;
  assert.equal(a, b);
  const linhas = (await rotaFinanceiro("GET", "operacional", {}, {}, "t", "l")).valor;
  assert.deepEqual(linhas.map((x) => [x.leads, x.propostas]), [[12, 4]]);

  // bonificação: módulos x valor da pessoa, na linha 73 da DRE do mês da entrega
  const bonus = require("../v2/api/bonus-operacional"), custos = await bonus.custosEquipe();
  assert.deepEqual(custos.map((x) => [x.ref, x.data, x.valor]), [[9001, "2026-11-10", 20]]);
  const carga = await ind.loadAll(null), dre = ind.dreCompute(carga, "TOTAL", 2026), l73 = dre.linhas.find((x) => x.codigo === 73);
  assert.equal(l73.valores[10], 20);
});
