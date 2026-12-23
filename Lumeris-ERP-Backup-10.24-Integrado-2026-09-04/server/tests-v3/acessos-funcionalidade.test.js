"use strict";
// Acesso por módulo e por funcionalidade: quem tem uma funcionalidade só alcança as rotas dela.
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://teste:teste@localhost:5432/teste";
process.env.AUTH_SECRET = process.env.AUTH_SECRET || "segredo-de-teste";
const A = require("../../src/acessos"), R = require("../v2/acessos-rotas");
const { usuarioDe } = require("../v2/permissoes"), { usuarioPode } = require("../v2/core/auth-util"), auth = require("../core/auth");
const com = (...views) => ({ sub: "9", username: "teste", name: "Pessoa Teste", role: "usuario", sectors: [], views });
const pode = (telas, metodo, rota, body, query) => usuarioPode(usuarioDe(com(...telas)), metodo, rota, body || {}, query || {});
const ler = (f) => fs.readFileSync(path.join(__dirname, "../..", f), "utf8");

test("toda funcionalidade tem lista de rotas, e o cadastro mostra todas as telas do menu", () => {
  assert.deepEqual(Object.keys(R.ROTAS).sort(), [...A.CHAVES].sort());
  const menu = [...ler("src/components/layout/Sidebar.jsx").matchAll(/^\s+\["([\w-]+)", "[^"]+", "/gm)].map((m) => m[1]);
  const soAdmin = ["hoje", "dashboard", "v2-relatorios", "v2-banco-config", "v2-fiscal-config", "configpropostas", "usuarios"];
  assert.deepEqual(menu.filter((v) => !soAdmin.includes(v) && !A.CHAVES.includes(v)), []);
});

test("uma funcionalidade só: abre a dela e nega as outras", async () => {
  assert.equal(await pode(["v2-fiscal-emitidas"], "GET", "fiscal/notas"), true);
  for (const r of ["fiscal/recebidas", "fiscal/painel", "contas", "pessoas/folha", "crm/oportunidades", "fiscal/config", "dre", "instalacao", "trilha", "backup"])
    assert.equal(await pode(["v2-fiscal-emitidas"], "GET", r), false, r);
  assert.equal(await pode(["v2-statusvendas"], "GET", "obras/projetos"), true);
  assert.equal(await pode(["v2-statusvendas"], "PUT", "obras/projetos/1"), false, "Status Vendas é só consulta");
  assert.equal(await pode(["v2-bonificacao"], "GET", "pessoas/bonus"), true);
  assert.equal(await pode(["v2-bonificacao"], "GET", "pessoas/folha"), false, "bonificação não mostra salário");
  assert.equal(await pode(["v2-fornecedores"], "PUT", "estoque/fornecedores/3"), true);
  assert.equal(await pode(["v2-fornecedores"], "POST", "estoque/lote-saidas"), false);
  assert.equal(await pode(["rel-comercial"], "GET", "comercial"), true);
  assert.equal(await pode(["rel-comercial"], "GET", "dre"), false);
  assert.equal(await pode(["v2-pagar"], "GET", "contas"), true);
  assert.equal(await pode(["v2-pagar"], "POST", "contas/nova", { tipo: "Receber" }), false, "só contas a pagar");
  assert.equal(await pode(["v2-pagar"], "POST", "contas/nova", { tipo: "Pagar" }), true);
  assert.equal(await pode(["v2-instalacao"], "GET", "projeto-dre", {}, { tab: "manutencao" }), false);
});

test("travas de administrador continuam mesmo com tudo marcado", async () => {
  for (const [m, r] of [["GET", "fiscal/config"], ["PUT", "banco/contas/1/api"], ["POST", "banco/centros-custo"], ["GET", "categorias"], ["GET", "acesso/usuarios"], ["GET", "trilha"], ["PUT", "crm/numeracao"]])
    assert.equal(await pode(A.CHAVES, m, r), false, `${m} ${r}`);
});

test("dados da Aplicação 1: escopo segue a funcionalidade", () => {
  const e = (telas) => ["crm", "vendas", "financeiro", "protocolo", "estoque", "projetos", "lss", "presencas", "config"].filter((x) => auth.canScope(com(...telas), x));
  assert.deepEqual(e(["v2-crm"]), ["crm", "vendas"]);
  assert.deepEqual(e(["lss"]), ["lss"]);
  assert.deepEqual(e(["v2-pagar"]), []);
  assert.deepEqual(e(["v2-pagar", "v2-receber", "v2-conciliacao"]), ["financeiro"]);
  assert.deepEqual(e([]), []);
});

test("menu: módulo, aba de relatório e telas livres", () => {
  assert.ok(A.podeTela(["rel-contabil"], "v2-relatorios") && A.podeTela([], "hoje") && !A.podeTela([], "v2-relatorios") && !A.podeTela(["v2-crm"], "v2-pagar"));
  assert.equal(A.resumo(["v2-rh", "v2-folha", "v2-crm"]), "Vendas: CRM · Pessoas (tudo)");
});

test("quem está por setor e o administrador ficam como estavam", async () => {
  const setor = usuarioDe({ sub: "1", role: "usuario", sectors: ["estoque"] });
  assert.equal(setor.telas, null);
  assert.equal(await usuarioPode(setor, "GET", "estoque/itens", {}, {}), true);
  assert.equal(A.telasDe({ role: "administrador", views: ["v2-crm"] }), null);
  assert.equal(usuarioDe({ sub: "1", role: "administrador", views: ["v2-crm"] }).tipo, "admin");
});

test("cada chamada das telas está liberada para a funcionalidade dela", async () => {
  const lib = path.join(__dirname, "../../src/v2");
  const chamadas = (arq) => {
    const t = fs.readFileSync(path.join(lib, arq), "utf8"), out = [];
    for (const m of t.matchAll(/\b(api|baixarPost|download)\(\s*([`'])([^`']*)\2/g)) {
      const resto = t.slice(m.index + m[0].length, m.index + m[0].length + 160).split(/\bapi\(/)[0];
      const rota = m[3].replace(/\$\{[^}]*\}/g, "9").split("?")[0].replace(/\/$/, "");
      const metodo = m[1] === "baixarPost" ? "POST" : (/^\s*,\s*\{\s*method:\s*'(\w+)'/.exec(resto) || [, "GET"])[1];
      if (!/^9/.test(rota)) out.push([metodo, rota]);
    }
    return out;
  };
  const TELA = { "v2-avisos": [], "v2-clientes-fiscais": ["Clientes"], "v2-crm": ["Crm"], "v2-rankvendas": ["RankVendas"], "v2-visaogeral": ["StatusProjetos"],
    "v2-precificacao": ["Precificacao"], "v2-kits": ["KitsProposta"], "v2-homologacoes": ["Homologacoes"], "v2-bonificacao": ["Bonificacao"], "v2-projeto360": ["Projeto360"],
    "v2-instalacoes": ["Instalacoes"], "v2-entregas": ["Entregas"], "v2-estoque": ["Estoque", "EstoqueNovo", "EstoqueNota", "EstoqueInterno"], "v2-produtos": ["Produtos"],
    "v2-fornecedores": ["Fornecedores"], "v2-presenca": ["Presenca"], "v2-extrato": ["Extrato"], "v2-fluxo": ["FluxoCaixa"], "v2-conciliacao": ["Conciliacao"],
    "v2-folha": ["FolhaPagamento", "RhNovo"], "v2-rh": ["Rh", "RhGestao", "RhNovo", "RhTerceiros"], "rel-financeiro": ["Dre", "Kpis", "Painel", "RelatorioPeriodo"],
    "rel-contabil": ["DreContabil"], "rel-comercial": ["Comercial"], "rel-planejamento": ["Planejamento"], "rel-estoque": ["EstoqueControle"] };
  // só o administrador, na própria tela
  const soAdmin = /^(PUT banco\/contas\/9\/api|(PUT|POST) params|PUT crm\/numeracao)$/;
  const faltas = [];
  for (const [chave, arqs] of Object.entries(TELA)) for (const a of arqs) for (const [m, r] of chamadas(`pages/${a}.jsx`))
    if (!soAdmin.test(`${m} ${r}`) && !(await pode([chave], m, r, { tipo: "Pagar" }, { tab: "instalacao" }))) faltas.push(`${chave}: ${m} ${r}`);
  assert.deepEqual([...new Set(faltas)], []);
});
