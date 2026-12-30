"use strict";
/* Correções da simulação LE+LMN (29/12/2026): busca global por ID/nome,
 * Lumerinho projetos do cliente e "apagar" no nome, comissão zero da
 * proposta, proposta fechada/vinculada na venda, cronograma com
 * compromisso único e filtro da equipe, cache de tela das listas. */
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { interpretar } = require("../v2/api/lumerinho");

const ler = (rel) => fs.readFileSync(path.join(__dirname, "..", "..", rel), "utf8");

test("Lumerinho: ver projetos do cliente L1094 é consulta de projetos", () => {
  const r = interpretar("ver projetos do cliente L1094");
  assert.equal(r.intencao, "projetos_lista");
});

test("Lumerinho: 'apagar' dentro do nome não bloqueia consulta", () => {
  assert.equal(interpretar("ver projetos do cliente TESTE FLUXO COMPLETO - apagar").intencao, "projetos_lista");
  assert.equal(interpretar("busca TESTE FLUXO COMPLETO - apagar").intencao, "busca_universal");
  assert.notEqual(interpretar("ficha do cliente TESTE - apagar").intencao, "bloqueado");
});

test("Lumerinho: comando claro de exclusão continua bloqueado", () => {
  for (const c of ["apaga o lead João", "excluir o projeto LE 1429-12-26",
    "quero apagar esse cliente", "remover a proposta da Maria", "apagar"])
    assert.equal(interpretar(c).intencao, "bloqueado", c);
});

test("Lumerinho: projetos do cliente resolve ID e varre LE/LMN/LSS", () => {
  const src = ler("server/v2/api/lumerinho.js");
  const bloco = src.slice(src.indexOf("async projetos_lista"), src.indexOf("async projeto_resumo"));
  assert.match(bloco, /clientePorCodigo/);
  assert.match(bloco, /cliente_id=\$2/);
  for (const tab of ["instalacao", "manutencao", "preventiva", "seguros"])
    assert.ok(bloco.includes(`"${tab}"`), tab);
});

test("busca global do topo consulta o cadastro v2 e abre Clientes filtrado", () => {
  const top = ler("src/components/layout/Topbar.jsx");
  assert.match(top, /\/api\/v2\/fiscal\/tomadores\?q=/);
  assert.match(top, /client-v2/);
  assert.match(top, /lumeris:abrir-cliente/);
  const cli = ler("src/v2/pages/Clientes.jsx");
  assert.match(cli, /lumeris:abrir-cliente/);
  assert.match(cli, /__lumerisClienteBusca/);
});

test("venda: comissão da proposta (inclusive zero) grava em instalacao", () => {
  const src = ler("server/v2/api/crm.js");
  assert.match(src, /dest\.campos\.comissao = round2\(pct \* valor\)/);
  assert.match(src, /comissao_pct/);
  // zero explícito não cai no padrão: pct só fica null sem proposta/campo
  assert.match(src, /if \(pct !== null\) dest\.campos\.comissao/);
});

test("venda: proposta fecha e vincula ao projeto (LE/LMN/LSS)", () => {
  const src = ler("server/v2/api/crm.js");
  assert.match(src, /UPDATE precificacoes SET status='FECHADO', projeto_id=\$1/);
  assert.match(src, /UPDATE precificacoes SET status='FECHADO' WHERE id=\$1/);
});

test("simulações: IDs normalizados no mapa de oportunidades", () => {
  const src = ler("server/v2/api/precificacao.js");
  assert.match(src, /ops\.set\(Number\(r\.id\)/);
  assert.match(src, /ops\.get\(Number\(d\.oportunidade_id\)\)/);
});

test("agenda: cronograma desenha compromisso único e filtro fica claro", () => {
  const src = ler("src/v2/pages/Agenda.jsx");
  assert.match(src, /unicosSem/);
  assert.match(src, /compromisso único/);
  // 30/12/2026: por pedido do usuário, abre sempre na própria agenda, com a escolha de quem ver no alto
  assert.match(src, /Ver a agenda de/);
  assert.doesNotMatch(src, /prefVerSalva/);
});

test("listas: cache da última leitura e guarda de resposta fora de ordem", () => {
  assert.match(ler("src/v2/lib.js"), /cacheTela/);
  const crud = ler("src/v2/components/CrudPage.jsx");
  assert.match(crud, /cacheTela\.get\('crud:' \+ tabela\)/);
  assert.match(crud, /loadSeq/);
  for (const f of ["src/v2/pages/Instalacoes.jsx", "src/v2/pages/Projeto360.jsx", "src/v2/pages/Estoque.jsx"])
    assert.match(ler(f), /cacheTela/, f);
  assert.match(ler("src/v2/pages/Instalacoes.jsx"), /\[sub, refreshKey\]/);
});
