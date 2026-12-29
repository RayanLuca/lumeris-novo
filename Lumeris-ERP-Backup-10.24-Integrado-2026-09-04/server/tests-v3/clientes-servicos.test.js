"use strict";
/* Clientes e serviços (23/12/2026): um cliente com vários projetos, um
 * projeto com no máximo um cliente, projeto sem cliente separado e
 * valor só com permissão. Agrupamento puro, dados sintéticos. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://teste:teste@localhost:5432/teste";
const fiscal = require("../v2/api/fiscal.js");
const { agruparClientesServicos, podeVerValorClientes } = fiscal._internos;
const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");

const clientes = [
  { id: 1, codigo_lumeris: "L001", nome: "Maria Silva", cpf_cnpj: "12345678901", municipio: "Sorocaba", uf: "SP" },
  { id: 2, codigo_lumeris: "L002", nome: "João Souza", cpf_cnpj: "", municipio: "Itu", uf: "SP" },
  { id: 3, nome: "Ana Sem Projeto", cpf_cnpj: "", municipio: "", uf: "" },
];
const projetos = [
  { tab: "instalacao", id: 10, codigo: "IE-100", tipo: "Instalação", cliente: "Maria Silva", cliente_id: 1, data: "2026-12-01", valor: 30000, status: "Em instalação" },
  { tab: "manutencao", id: 11, codigo: "IM-200", tipo: "Manutenção", cliente: "Maria Silva", cliente_id: 1, data: "2026-12-10", valor: 1500, status: "Aberto" },
  { tab: "seguros", id: 12, codigo: "IMS-300", tipo: "Monitoramento", cliente: "João Souza", cliente_id: 2, data: "2026-11-01", valor: 1200, status: "", proxima_data: "2027-11-01" },
  { tab: "instalacao", id: 13, codigo: "IE-400", tipo: "Instalação", cliente: "Cliente Solto", cliente_id: null, data: "2026-12-05", valor: 20000, status: "" },
  { tab: "preventiva", id: 14, codigo: "IP-500", tipo: "Manutenção Preventiva", cliente: "Fantasma", cliente_id: 999, data: "2026-12-06", valor: 900, status: "" },
];

test("cliente com 2+ projetos agrupados e contagem/total certos", () => {
  const r = agruparClientesServicos(clientes, projetos, {});
  const maria = r.clientes.find((c) => c.id === 1);
  assert.equal(maria.qtd_servicos, 2);
  assert.equal(maria.total_servicos, 31500);
  assert.deepEqual(maria.servicos.map((p) => p.codigo), ["IM-200", "IE-100"]);
  assert.equal(r.resumo.servicos, 3);
  assert.equal(r.resumo.clientes_com_servico, 2);
});

test("cliente sem projeto aparece com zero serviços", () => {
  const r = agruparClientesServicos(clientes, projetos, {});
  const ana = r.clientes.find((c) => c.id === 3);
  assert.equal(ana.qtd_servicos, 0);
  assert.deepEqual(ana.servicos, []);
  assert.equal(r.resumo.clientes_sem_servico, 1);
});

test("projeto sem cliente e cliente_id órfão vão para sem_cliente, sem dono inventado", () => {
  const r = agruparClientesServicos(clientes, projetos, {});
  assert.deepEqual(r.sem_cliente.map((p) => p.codigo).sort(), ["IE-400", "IP-500"]);
  assert.equal(r.resumo.sem_cliente, 2);
  for (const c of r.clientes)
    assert.ok(!c.servicos.some((p) => ["IE-400", "IP-500"].includes(p.codigo)));
});

test("busca acha por cliente, código do projeto e tipo de serviço", () => {
  assert.deepEqual(agruparClientesServicos(clientes, projetos, { q: "maria" }).clientes.map((c) => c.id), [1]);
  assert.deepEqual(agruparClientesServicos(clientes, projetos, { q: "IE-100" }).clientes.map((c) => c.id), [1]);
  assert.deepEqual(agruparClientesServicos(clientes, projetos, { q: "monitoramento" }).clientes.map((c) => c.id), [2]);
  assert.equal(agruparClientesServicos(clientes, projetos, { q: "solto" }).sem_cliente.length, 1);
  assert.equal(agruparClientesServicos(clientes, projetos, { q: "ninguem" }).clientes.length, 0);
});

test("sem permissão de valor, valor e total vão null", () => {
  const r = agruparClientesServicos(clientes, projetos, { podeValor: false });
  assert.equal(r.pode_ver_valor, false);
  for (const c of r.clientes) {
    assert.equal(c.total_servicos, null);
    for (const p of c.servicos) assert.equal(p.valor, null);
  }
  for (const p of r.sem_cliente) assert.equal(p.valor, null);
});

test("podeVerValorClientes: admin e abas comerciais/financeiras sim, resto não", () => {
  assert.equal(podeVerValorClientes({ tipo: "admin", abas: [] }), true);
  assert.equal(podeVerValorClientes({ tipo: "operacional", abas: ["clientes", "comercial"] }), true);
  assert.equal(podeVerValorClientes({ tipo: "operacional", abas: ["clientes", "financeiro"] }), true);
  assert.equal(podeVerValorClientes({ tipo: "operacional", abas: ["clientes"] }), false);
  assert.equal(podeVerValorClientes(null), false);
});

test("tela e rota de Clientes e serviços existem", () => {
  const tela = ler("src/v2/pages/Clientes.jsx");
  const rotas = ler("server/v2/api/fiscal.js");
  assert.match(tela, /Clientes e serviços/);
  assert.match(tela, /fiscal\/tomadores\/servicos/);
  assert.match(tela, /Nenhum serviço ou projeto ligado/);
  // cards por cliente estilo Estoque + janelinha de projetos (23/12/2026)
  const css = ler("src/v2/pages/Clientes.css");
  assert.match(tela, /cli-resumo/);
  assert.match(tela, /cli-grade/);
  assert.match(tela, /cli-card/);
  assert.match(tela, /JanelaCliente/);
  assert.match(tela, /cli-busca/);
  assert.match(css, /cli-card\.com-projetos/);
  assert.match(tela, /cli-servico/);
  assert.match(tela, /classeStatus/);
  assert.match(css, /tabular-nums/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.match(rotas, /a2 === "servicos"/);
  assert.match(rotas, /clientesServicos\(q\.q, usuario\)/);
});

test("selecionar projeto abre o acompanhamento dele, nos 4 tipos (23 e 29/12/2026)", () => {
  const tela = ler("src/v2/pages/Clientes.jsx");
  const app = ler("src/v2/V2App.jsx");
  const crud = ler("src/v2/components/CrudPage.jsx");
  // a rota leva o id do projeto, não só o nome da tela
  assert.match(tela, /export function rotaProjeto\(p\)/);
  // 29/12/2026: selecionar abre o acompanhamento sem financeiro; o
  // cadastro segue alcançável pelo botão dentro dele (rotaProjeto)
  assert.match(tela, /go\(rotaAcompanhamento\(p\)\)/);
  assert.doesNotMatch(tela, /go\(TELA\[p\.tab\]\)/);
  // monitoramento (IMS) abre na tela de Monitoramento, seguro na de Seguro
  assert.match(tela, /p\.tab === 'seguros' && p\.tipo === 'Monitoramento' \? 'monitoramento'/);
  // V2App entende 'instalacao/123' e entrega o id para a tela de destino
  assert.match(app, /\['instalacao', 'manutencao', 'continua', 'seguro', 'monitoramento'\]/);
  assert.match(app, /abrirId=\{abrirProjeto/);
  // CrudPage abre o registro certo ao carregar e oferece voltar aos clientes
  assert.match(crud, /rows\.find\(\(x\) => Number\(x\.id\) === Number\(abrirId\)\)/);
  assert.match(crud, /Voltar aos clientes/);
  // busca guardada para a volta à grade
  assert.match(tela, /buscaGuardada/);
});

test("busca acha pelo ID imutável L001 e a migração 011 trava a troca", () => {
  assert.deepEqual(agruparClientesServicos(clientes, projetos, { q: "L001" }).clientes.map((c) => c.id), [1]);
  assert.deepEqual(agruparClientesServicos(clientes, projetos, { q: "l002" }).clientes.map((c) => c.id), [2]);
  const mig = ler("server/v2/migrations/011_cliente_codigo_lumeris.sql");
  assert.match(mig, /ADD COLUMN IF NOT EXISTS codigo_lumeris/);
  assert.match(mig, /CREATE SEQUENCE IF NOT EXISTS fiscal_tomadores_codigo_seq/);
  assert.match(mig, /row_number\(\) OVER \(ORDER BY id\)/);
  assert.match(mig, /CREATE UNIQUE INDEX IF NOT EXISTS fiscal_tomadores_codigo_lumeris_idx/);
  assert.match(mig, /NEW\.codigo_lumeris := OLD\.codigo_lumeris/);
  assert.match(mig, /EXECUTE PROCEDURE fiscal_tomadores_codigo_imutavel/);
  assert.doesNotMatch(mig, /EXECUTE FUNCTION|CREATE OR REPLACE TRIGGER/);
  const tela = ler("src/v2/pages/Clientes.jsx");
  assert.match(tela, /cli-id/);
  assert.match(tela, /ID do cliente \(imutável\)/);
  assert.match(tela, /readOnly disabled/);
  const rotas = ler("server/v2/api/fiscal.js");
  assert.match(rotas, /casaCodigo\(q, r\.codigo_lumeris, legado\(r\)\)/);
  assert.match(rotas, /"codigo_lumeris"\]\.includes\(k\)/);
});
