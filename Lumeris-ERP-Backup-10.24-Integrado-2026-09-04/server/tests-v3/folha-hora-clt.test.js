"use strict";
// Hora do CLT: salário ÷ 220 até 15/12/2026 e ÷ 210 depois (jornada de 42 h); cooperado e estágio seguem em ÷ 220.
// Dados fictícios; só roda com LUMERIS_TESTE_PG (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test");
const assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("folha: divisor 210 só para CLT e só desde 16/12/2026", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), { rotaPessoas } = require("../v2/api/pessoas"), F = require("../v2/api/rh-folha");
  t.after(() => v2.db().end());
  await v2.migrate();
  await v2.query("INSERT INTO funcionarios (id, nome, tipo, area, ativo, salario, empresa, admissao) VALUES " +
    "(1,'Ana Clt','CLT','OBRA',1,4620,'LUMERIS','2026-01-01'), (2,'Rui Coop','COOPERADO','OBRA',1,4620,'LUMERIS','2026-01-01'), (3,'Lia Estagio','ESTAGIARIO','ADM',1,4620,'LUMERIS','2026-01-01')");
  await v2.query("INSERT INTO instalacao (id, id_projeto, cliente, venda_valor, status_projeto) VALUES (1,'LE 1-12-26','Bar Azul',10,'EM ANDAMENTO')");
  // 4620 ÷ 220 = 21 e 4620 ÷ 210 = 22
  for (const f of [1, 2, 3]) {
    await v2.query(`INSERT INTO presenca (func_id, data, situacao, horas_extra, atraso_min) VALUES
      (${f},'2026-11-10','P',2,60), (${f},'2026-12-15','P',2,60), (${f},'2026-12-16','P',3,120), (${f},'2026-12-20','P',0,0), (${f},'2027-01-12','P',2,60)`);
    await v2.query(`INSERT INTO presenca_locais (func_id, data, destino) VALUES (${f},'2026-12-15','instalacao:1'), (${f},'2026-12-16','instalacao:1')`);
  }
  const folha = async (ano, mes) => Object.fromEntries((await F.folhaPublica(ano, mes)).linhas.map((l) => [l.funcionario.id, l]));
  const ver = (l) => [l.valor_hora, l.verbas.horas_extras_50, l.verbas.horas_extras_100, l.verbas.desconto_atraso];

  const nov = await folha(2026, 11), dez = await folha(2026, 12), jan = await folha(2027, 1);
  assert.deepEqual(ver(nov[1]), [21, 67.2, 0, -21], "novembro não muda");
  // dezembro: 2 h a 21 + 3 h a 22 (+60%), 8 h de domingo a 22 (+100%), atraso 1 h a 21 e 2 h a 22
  assert.deepEqual(ver(dez[1]), [22, 172.8, 352, -65]);
  assert.deepEqual([dez[1].valor_hora_extra, dez[1].valor_hora_extra_100, dez[1].divisor_hora], [35.2, 44, 210]);
  assert.deepEqual(ver(jan[1]), [22, 70.4, 0, -22]);
  for (const id of [2, 3]) {
    assert.deepEqual(ver(dez[id]), [21, 157.5, 336, -63], "cooperado e estágio continuam em 220");
    assert.equal(jan[id].valor_hora, 21);
  }
  assert.equal(dez[1].verbas.salario_base, 4620, "o salário do mês não muda");

  // custo na obra: CLT 7 h a 21 + 2 h extras no dia 15; 6 h a 22 + 3 h extras no dia 16
  const obra = Object.fromEntries((await F.rateio(2026, 12)).filter((x) => x.destino === "instalacao:1").map((x) => [x.func_id, x]));
  assert.deepEqual([obra[1].valor, obra[1].base], [451.8, "salário ÷ 210 h"]);
  assert.deepEqual([obra[2].valor, obra[2].base], [430.5, "salário ÷ 220 h"]);

  // quem sai antes do dia 16 fecha em 220
  const r = (await rotaPessoas("GET", "pessoas/presenca", {}, { ano: "2026", mes: "12" })).valor.regras;
  assert.deepEqual([r.horas_mes, r.horas_mes_clt], [220, 210]);
  await v2.query("UPDATE funcionarios SET desligamento='2026-12-15' WHERE id=1");
  assert.equal((await F.folha(2026, 12, false)).linhas.find((l) => l.funcionario.id === 1).valor_hora, 21);
});
