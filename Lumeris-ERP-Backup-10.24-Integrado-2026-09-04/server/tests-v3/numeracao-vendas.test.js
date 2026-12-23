"use strict";
// Numeração das vendas: cada tipo tem a sua sequência. Dados fictícios; só roda com LUMERIS_TESTE_PG
// (PostgreSQL de TESTE vazio; PG_SSL=false se local).
const test = require("node:test"), assert = require("node:assert/strict");
process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG || "postgres://teste:teste@localhost:5432/teste";
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";

test("cada tipo de venda segue a sua sequência", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database"), { rotaCrm } = require("../v2/api/crm"), { usuarioDe } = require("../v2/permissoes");
  const { vendasComercial } = require("../v2/api/comercial");
  t.after(() => v2.db().end());
  await v2.migrate();
  await v2.query("INSERT INTO acesso_usuarios (id, usuario, nome, tipo, abas, senha_hash, criado) VALUES (2,'vend','Vend Teste','usuario','[\"crm\"]','x','2026-12-01')");
  const admin = usuarioDe({ sub: "1", username: "chefe", name: "Chefe Teste", role: "administrador" });
  const comum = usuarioDe({ sub: "2", username: "vend", name: "Vend Teste", role: "usuario", sectors: ["vendas"] });
  const chama = async (m, rota, corpo, u = admin) => (await rotaCrm(m, rota, corpo || {}, {}, u.nome, "local", u)).valor;
  const abre = async (tipo) => {
    const o = await chama("POST", "crm/oportunidades", { cliente_nome: `Cliente ${tipo}`, tipo, empresa: "ILUMINAR", vendedor: "Vend Teste" });
    await v2.query("UPDATE crm_oportunidades SET criado_em='2026-12-10T10:00:00' WHERE id=$1", [o.id]);
    return o.id;
  };
  const vende = async (tipo) => {
    const id = await abre(tipo);
    await chama("POST", `crm/oportunidades/${id}/vender`, { tipo, valor: 1000, data: "2026-12-10", vendedor: "Vend Teste" });
    return (await v2.one("SELECT id_projeto, destino_tab FROM vendas WHERE oportunidade_id=$1", [id]));
  };
  const cod = async (tipo) => (await vende(tipo)).id_projeto;

  assert.deepEqual([await cod("instalacao"), await cod("manutencao"), await cod("seguro"), await cod("monitoramento"), await cod("preventiva")],
    ["IE 1424-12-26", "MN 0374-12-26", "ISS 076-12-26", "IMS 003-12-26", "MP 0105-12-26"]);
  assert.deepEqual(await vende("material"), { id_projeto: "MAT 0103-12-26", destino_tab: "manutencao" });
  assert.equal(await cod("instalacao"), "IE 1425-12-26", "um tipo não mexe no outro");

  // número que já existe (qualquer mês) é pulado; proposta LE divide a sequência com IE
  await v2.query("INSERT INTO manutencao (id_projeto, cliente) VALUES ('MN 375-11-26','Fulano')");
  await v2.query("INSERT INTO instalacao (id_projeto, cliente) VALUES ('LE 1426-11-26','Fulano')");
  assert.deepEqual([await cod("manutencao"), await cod("instalacao")], ["MN 0376-12-26", "IE 1427-12-26"]);

  // administrador muda de onde seguir; número repetido e usuário comum são recusados
  await assert.rejects(chama("PUT", "crm/numeracao", { sigla: "MN", proximo: 376 }), /já existe/);
  await assert.rejects(chama("PUT", "crm/numeracao", { sigla: "MN", proximo: 500 }, comum));
  await assert.rejects(chama("PUT", "crm/numeracao", { sigla: "XX", proximo: 500 }), /tipo de venda/);
  const r = await chama("PUT", "crm/numeracao", { sigla: "MN", proximo: 500 });
  assert.deepEqual(r.tipos.map((x) => `${x.sigla}${x.proximo}`), ["IE1428", "MN500", "MP106", "ISS77", "IMS4", "MAT104"]);
  assert.equal(await cod("manutencao"), "MN 0500-12-26");

  // duas vendas ao mesmo tempo não repetem número
  const ids = [await abre("manutencao"), await abre("manutencao"), await abre("manutencao")];
  await Promise.all(ids.map((id) => chama("POST", `crm/oportunidades/${id}/vender`, { tipo: "manutencao", valor: 10, data: "2026-12-10", vendedor: "Vend Teste" })));
  assert.deepEqual((await v2.all("SELECT id_projeto v FROM vendas WHERE oportunidade_id = ANY($1) ORDER BY 1", [ids])).map((x) => x.v), ["MN 0501-12-26", "MN 0502-12-26", "MN 0503-12-26"]);

  const mat = (await vendasComercial(2026, null)).filter((x) => x.tipo === "material");
  assert.deepEqual(mat.map((x) => x.codigo), ["MAT 0103-12-26"]);
});
