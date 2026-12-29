"use strict";
// Valor combinado no CRM (29/12/2026): muda num lugar e proposta, contrato, venda, projeto, comissão e
// parcelas acompanham. Dados fictícios; só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio).
const test = require("node:test"), assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
const modelos = require("../v2/api/proposta-modelos"), { repartir } = require("../v2/api/crm-valor");

test("LMN e LSS fecham no valor combinado", () => {
  const lmn = { services: [{ description: "Troca", quantity: 2, value: 300 }, { description: "Visita", quantity: 1, value: 100 }], materials: [] };
  for (const v of [650, 700, 733.33, 1000]) assert.equal(modelos.ajustarTotal("LMN", lmn, v).resultado.total, v);
  const tres = { services: [{ description: "Limpeza", quantity: 3, value: 100 }] };
  assert.equal(modelos.ajustarTotal("LMN", tres, 350).resultado.total, 350);
  const m = modelos.ajustarTotal("LMN", { ...lmn, payment1: 210, payment2: 490 }, 600).dados;
  assert.deepEqual([m.payment1, m.payment2, m.discount], [180, 420, 100]);
  const s = modelos.ajustarTotal("LSS", { price1Year: 500, price2Years: 900, price3Years: 1300, anos: 2 }, 850);
  assert.deepEqual([s.resultado.total, s.dados.price1Year, s.dados.price2Years], [850, 500, 850]);
  assert.deepEqual(repartir([100, 100, 100], 200), [66.67, 66.67, 66.66]);
});

test("valor combinado no CRM", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), crm = require("../v2/api/crm"), prec = require("../v2/api/precificacao"), { usuarioDe } = require("../v2/permissoes");
  t.after(() => v2.db().end());
  await v2.migrate();
  await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES (2,'vend','Vend Teste','usuario','[\"crm\"]','x','2026-12-01')");
  const admin = usuarioDe({ sub: "1", username: "chefe", name: "Chefe Teste", role: "administrador" });
  const comum = usuarioDe({ sub: "2", username: "vend", name: "Vend Teste", role: "usuario", sectors: ["vendas"] });
  const chama = async (m, rota, corpo, u = admin) => (await crm.rotaCrm(m, rota, corpo || {}, {}, u.nome, "local", u)).valor;
  const proposta = async (m, id, corpo) => (await prec.rotaPrecificacao(m, `precificacao/orcamentos${id ? `/${id}` : ""}`, corpo, {}, "t", "local", admin)).valor;
  const abre = (tipo, extra = {}) => chama("POST", "crm/oportunidades", { cliente_nome: `Cliente ${tipo}`, tipo, vendedor: "Vend Teste", ...extra });
  const valor = (o, corpo, u) => chama("PUT", `crm/oportunidades/${o.id}/valor`, corpo, u);
  const op = (o) => chama("GET", `crm/oportunidades/${o.id}`);
  const parcelas = async (tab, ref) => (await v2.all("SELECT valor FROM contas_parcelas WHERE origem=$1 AND ref=$2 ORDER BY n", [tab, String(ref)])).map((x) => x.valor);

  // ---- antes da venda, com proposta LE
  const a = await abre("instalacao");
  const entrada = { cliente: "Cliente instalacao", empresa: "LUMERIS", equipe: "Terceirizada", modulos: 10, wp: 600, inversor_kw: 6, kit: 10000, cidade: "Sorocaba", forma: "avista", pagamento: { modelo: "50_50", parcelas: [{ valor: "9000" }] } };
  const { id: pid } = await proposta("POST", null, { entrada, opcao: "completa", oportunidade_id: a.id });
  const p0 = await proposta("GET", pid);
  assert.equal((await op(a)).valor_estimado, p0.preco, "valor vazio é preenchido pela proposta");
  const novo = Math.round(p0.preco) + 1000;

  const previa = await valor(a, { valor: novo, simular: true }, comum);
  assert.ok(previa.mudou.some((x) => x.startsWith("Proposta")));
  assert.equal((await proposta("GET", pid)).preco, p0.preco, "a prévia não grava nada");
  await valor(a, { valor: novo }, comum);
  const p1 = await proposta("GET", pid), o1 = p1.resultado.opcoes.completa;
  assert.equal(p1.preco, novo);
  assert.equal(o1.preco, novo);
  assert.equal(o1.preco_calculado, p0.preco);
  assert.equal(p1.resultado.custo_direto, p0.resultado.custo_direto, "os custos não mudam");
  assert.ok(o1.lucro_reais > p0.resultado.opcoes.completa.lucro_reais);
  assert.equal((await op(a)).valor_estimado, novo);
  assert.ok((await v2.one("SELECT COUNT(*) n FROM crm_atividades WHERE oportunidade_id=$1 AND tipo='Valor'", [a.id])).n > 0, "fica na linha do tempo");
  // salvar a proposta de novo não perde o combinado, e dá o mesmo resultado do servidor
  await proposta("PUT", pid, { entrada: p1.entrada, opcao: "completa", oportunidade_id: a.id });
  const p2 = await proposta("GET", pid);
  assert.equal(p2.preco, novo);
  assert.ok(Math.abs(p2.margem - p1.margem) < 1e-9);
  // tirar o combinado volta ao calculado, e o CRM acompanha
  await proposta("PUT", pid, { entrada: { ...p1.entrada, valor_combinado: "", valor_combinado_opcao: "" }, opcao: "completa", oportunidade_id: a.id });
  assert.equal((await op(a)).valor_estimado, p0.preco);

  // abaixo do mínimo avisa, mas deixa salvar sem motivo (pelo CRM e pela proposta)
  assert.equal((await valor(a, { valor: 11000, simular: true })).abaixo_minimo, true);
  assert.equal((await op(a)).valor_estimado, p0.preco);
  assert.equal((await valor(a, { valor: 11000 })).abaixo_minimo, true);
  assert.equal((await op(a)).valor_estimado, 11000);
  const baixa = await proposta("GET", pid);
  assert.equal(baixa.preco, 11000);
  assert.equal(baixa.resultado.opcoes.completa.trava, "BLOQUEADO");
  await proposta("PUT", pid, { entrada: baixa.entrada, opcao: "completa", obs: "", oportunidade_id: a.id });
  assert.equal((await proposta("GET", pid)).preco, 11000);
  await assert.rejects(valor(a, { valor: 0 }), /Informe o valor/);

  // contrato já gerado recebe valor e pagamento
  await v2.query("INSERT INTO contratos (numero, precificacao_id, oportunidade_id, dados, valor, criado_em, atualizado_em) VALUES ('CTR-0001-12-26',$1,$2,$3,100,'x','x')", [pid, a.id, JSON.stringify({ empresa: "LUMERIS", contratante_nome: "Fulano", valor_total: 100, pagamento: ["velho"] })]);
  await valor(a, { valor: 20000 });
  const c = await v2.one("SELECT dados, valor FROM contratos WHERE precificacao_id=$1", [pid]), dc = JSON.parse(c.dados);
  assert.equal(Number(c.valor), 20000);
  assert.equal(dc.valor_total, 20000);
  assert.equal(dc.contratante_nome, "Fulano");
  assert.equal(dc.pagamento.length, 2);
  assert.match(dc.pagamento[0], /9\.000,00/);
  assert.match(dc.pagamento[1], /11\.000,00/);

  // ---- depois da venda
  const venda = await chama("POST", `crm/oportunidades/${a.id}/vender`, { tipo: "instalacao", valor: 21000, vendedor: "Vend Teste", parcelas: [
    { tipo: "entrada", valor: 9000, data_prevista: "2026-12-29", forma: "PIX" }, { tipo: "parcela", valor: 6000, data_prevista: "2027-01-29" }, { tipo: "parcela", valor: 6000, data_prevista: "2027-02-28" }] });
  assert.equal((await proposta("GET", pid)).preco, 21000, "vendida por outro valor: a proposta acompanha");
  assert.equal((await op(a)).valor_estimado, 21000);
  assert.equal(Number((await v2.one("SELECT valor FROM contratos WHERE precificacao_id=$1", [pid])).valor), 21000);
  const ref = (await v2.one("SELECT destino_ref r FROM vendas WHERE id=$1", [venda.id])).r;
  const proj = () => v2.one("SELECT venda_valor, comissao FROM instalacao WHERE id=$1", [ref]);
  const com = (await proj()).comissao;
  await v2.query("UPDATE contas_parcelas SET baixa_data='2026-12-29', baixa_valor=9000 WHERE origem='instalacao' AND ref=$1 AND n=1", [String(ref)]);
  await assert.rejects(valor(a, { valor: 20000 }, comum), /administrador ou o financeiro/);
  await valor(a, { valor: 19000 });
  assert.deepEqual(await parcelas("instalacao", ref), [9000, 5000, 5000], "o recebido não muda");
  assert.equal((await proj()).venda_valor, 19000);
  assert.ok(Math.abs((await proj()).comissao - com * 19000 / 21000) < 0.011);
  const vv = await v2.one("SELECT valor, forma FROM vendas WHERE id=$1", [venda.id]);
  assert.equal(vv.valor, 19000);
  assert.equal(JSON.parse(vv.forma).reduce((x, y) => x + y.valor, 0), 19000);
  await assert.rejects(valor(a, { valor: 8000, motivo: "desconto combinado com a diretoria" }), /já pagou/);
  assert.equal((await proposta("GET", pid)).preco, 19000, "recusou inteiro");
  await v2.query("INSERT INTO fiscal_notas (empresa, tipo, vinc_tab, vinc_ref, status) VALUES ('LUMERIS','NFSE','instalacao',$1,'autorizada')", [ref]);
  assert.ok((await valor(a, { valor: 19500, simular: true })).avisos.some((x) => /nota fiscal/.test(x)));

  // ---- preventiva: boletos em Contínua; o pago fica
  const b = await abre("preventiva", { valor_estimado: 1200 });
  const vb = await chama("POST", `crm/oportunidades/${b.id}/vender`, { tipo: "preventiva", valor: 1200, vendedor: "Vend Teste" });
  const rb = (await v2.one("SELECT destino_ref r FROM vendas WHERE id=$1", [vb.id])).r;
  await v2.query("UPDATE continua SET status='PAGO' WHERE id=(SELECT MIN(id) FROM continua WHERE contrato_id=$1)", [rb]);
  await valor(b, { valor: 1750 });
  const bol = await v2.all("SELECT venda_valor v FROM continua WHERE contrato_id=$1 ORDER BY id", [rb]);
  assert.equal(bol[0].v, 100);
  assert.equal(bol[1].v, 150);
  assert.equal(Math.round(bol.reduce((x, y) => x + y.v, 0) * 100), 175000);

  // ---- manutenção com proposta LMN, seguro e monitoramento sem parcelas
  const m = await abre("manutencao");
  const { id: pm } = await proposta("POST", null, { oportunidade_id: m.id, entrada: { cliente: "Cliente manutencao", empresa: "ILUMINAR", modelo: "LMN", dados: { services: [{ description: "Visita", quantity: 1, value: 800 }] } } });
  await valor(m, { valor: 700 });
  const lm = await proposta("GET", pm);
  assert.deepEqual([lm.preco, lm.entrada.dados.discount, lm.entrada.dados.payment1], [700, 100, 350]);
  const mon = await abre("monitoramento", { valor_estimado: 300 });
  await chama("POST", `crm/oportunidades/${mon.id}/vender`, { tipo: "monitoramento", valor: 300, vendedor: "Vend Teste" });
  await valor(mon, { valor: 350 });
  assert.equal((await v2.one("SELECT s.valor FROM seguros s JOIN vendas v ON v.destino_tab='seguros' AND v.destino_ref=s.id WHERE v.oportunidade_id=$1", [mon.id])).valor, 350);

  // perdida não muda
  await chama("PUT", `crm/oportunidades/${m.id}`, { etapa: "PERDIDO", motivo_perda: "preço" });
  await assert.rejects(valor(m, { valor: 600 }), /perdida/);
});
