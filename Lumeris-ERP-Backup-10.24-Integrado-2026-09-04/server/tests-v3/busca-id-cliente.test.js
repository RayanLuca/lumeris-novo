"use strict";
/* ID do cliente (L001) como meio de pesquisa em toda a aplicação
 * (23/12/2026, pedido do Rayan): L001, l01, L1 e 001 acham o mesmo
 * cliente, pelo código novo ou pelo da Aplicação 1; número puro curto
 * não vira código (sem falso positivo em valor/quantidade). */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const {
  numeroCodigo, casaCodigo, formasCodigo, enriquecerCodigos, clientePorCodigo,
} = require("../v2/api/cliente-codigo.js");
const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");

test("L001, l01, L1 e 001 são o mesmo cliente nº 1", () => {
  for (const termo of ["L001", "l01", "L1", "001", " l001 "])
    assert.equal(numeroCodigo(termo), 1, termo);
  assert.ok(casaCodigo("L001", "L01"));
  assert.ok(casaCodigo("001", "L001"));
  assert.ok(casaCodigo("l2", null, "L002"));
  assert.deepEqual(formasCodigo(1), ["L001", "L01", "L1"]);
  assert.equal(numeroCodigo("L1000"), 1000);
});

test("número puro curto e texto comum não viram código", () => {
  assert.equal(numeroCodigo("1"), null);
  assert.equal(numeroCodigo("12"), null);
  assert.equal(numeroCodigo("Maria"), null);
  assert.equal(numeroCodigo("IE-100"), null);
  assert.equal(casaCodigo("L999", "L001", "L01"), false);
  assert.equal(casaCodigo("002", "L001"), false);
});

test("enriquecerCodigos carimba código novo e legado pela ligação", async () => {
  const all = async () => [
    { id: 1, codigo_lumeris: "L001", legado: "L01" },
    { id: 2, codigo_lumeris: "L002", legado: null },
  ];
  const rows = [{ cliente_id: 1 }, { cliente_id: 2 }, { cliente_id: null }, { cliente_id: 999 }];
  await enriquecerCodigos(all, rows);
  assert.equal(rows[0].cliente_codigo, "L001");
  assert.equal(rows[0].cliente_codigo_legado, "L01");
  assert.equal(rows[1].cliente_codigo, "L002");
  assert.equal(rows[2].cliente_codigo, null);
  assert.equal(rows[3].cliente_codigo, null);
});

test("clientePorCodigo resolve pelo código novo e pelo legado", async () => {
  const all = async (sql, args) => {
    assert.match(sql, /codigo_lumeris/);
    assert.match(sql, /codigo_cliente/);
    return args[0].includes("L001")
      ? [{ id: 1, nome: "Maria Silva", codigo_lumeris: "L001", legado: "L01" }] : [];
  };
  assert.equal((await clientePorCodigo(all, "001")).nome, "Maria Silva");
  assert.equal(await clientePorCodigo(all, "L999"), null);
  assert.equal(await clientePorCodigo(all, "Maria"), null);
});

test("buscas da aplicação somam o ID sem tirar as formas atuais", () => {
  const telas = {
    "src/v2/pages/Crm.jsx": /casaCodigoCliente\(f\.busca, r\)/,
    "src/v2/pages/ContasLista.jsx": /casaCodigoCliente\(busca, i\)/,
    "src/v2/pages/Entregas.jsx": /casaCodigoCliente\(busca, p\)/,
    "src/v2/pages/Projeto360.jsx": /casaCodigoCliente\(q, p\)/,
    "src/v2/pages/Instalacoes.jsx": /casaCodigoCliente\(f\.busca, r\)/,
    "src/v2/pages/StatusProjetos.jsx": /casaCodigoCliente\(f\.busca, r\)/,
    "src/v2/pages/Homologacoes.jsx": /casaCodigoCliente\(q, h\)/,
    "src/v2/pages/Fiscal.jsx": /casaCodigoCliente\(buscaNota, n\)/,
    "src/v2/pages/Agenda.jsx": /casaCodigoCliente\(buscaAg, o\)/,
    "src/v2/pages/Presenca.jsx": /casaCodigoCliente\(q, d\)/,
    "src/v2/pages/Estoque.jsx": /casaCodigoCliente\(q, s\)/,
    "src/v2/components/CrudPage.jsx": /casaCodigoCliente\(q, x\)/,
    "src/v2/components/CampoApp.jsx": /casaCodigoCliente\(busca, p\)/,
  };
  for (const [arquivo, re] of Object.entries(telas))
    assert.match(ler(arquivo), re, arquivo);
  // telas de projeto (CrudPage) buscam também pelos campos de código
  assert.match(ler("src/v2/schemas.js"), /'cliente_codigo', 'cliente_codigo_legado'/);
  // busca global do topo e legado
  assert.match(ler("src/components/layout/Topbar.jsx"), /ID L001/);
  assert.match(ler("public/legacy/app.js"), /customerPerson\?\.clientCode/);
  assert.match(ler("public/legacy/app.js"), /personClientCode\(sale\.personId\)/);
  assert.match(ler("public/legacy/app.js"), /personClientCode\(item\.personId\)/);
});

test("servidor entrega o código e o Lumerinho resolve L001", () => {
  assert.match(ler("server/v2/pontes.js"), /enriquecerCodigos\(all, await all\(`SELECT \* FROM \$\{nome\}/);
  assert.match(ler("server/v2/api/crm.js"), /enriquecerCodigos\(all, rows\)/);
  assert.match(ler("server/v2/api/financeiro.js"), /cliente_codigo:/);
  assert.match(ler("server/v2/api/fiscal.js"), /codigo_cliente.*ILIKE|casaCodigo\(o\.q/);
  assert.match(ler("server/v2/api/lumerinho.js"), /clientePorCodigo\(all, termo\)/);
  assert.match(ler("server/v2/api/lumerinho.js"), /clientePorCodigo\(all, params\.termo\)/);
  assert.match(ler("server/v2/api/lumerinho.js"), /casaCodigo\(termo, r\.cliente_codigo/);
  assert.match(ler("server/v2/api/banco-conciliacao.js"), /casaCodigo\(filtros\.q, l\.cliente_codigo/);
  assert.match(ler("server/v2/api/estoque-core.js"), /casaCodigo\(busca, d\.cliente_codigo/);
});

test("código legado sai de dados TEXT sem operador jsonb (erro 283E34)", () => {
  // fiscal_tomadores.dados é text (JSON como texto, migração 001):
  // dados->>'codigo_cliente' dá "operator does not exist: text ->>
  // unknown" e derrubava a tela de Clientes. A extração é por
  // substring, que devolve NULL em dados vazio/JSON inválido.
  const { SQL_CODIGO_LEGADO } = require("../v2/api/cliente-codigo.js");
  assert.match(SQL_CODIGO_LEGADO, /substring\(COALESCE\(dados::text,''\) from/);
  assert.match(SQL_CODIGO_LEGADO, /codigo_cliente/);
  assert.match(ler("server/v2/api/cliente-codigo.js"), /SQL_CODIGO_LEGADO/);
  for (const arquivo of ["server/v2/api/cliente-codigo.js", "server/v2/api/fiscal.js"]) {
    const fonte = ler(arquivo);
    assert.doesNotMatch(fonte, /dados->>'codigo_cliente'/, arquivo);
  }
});
