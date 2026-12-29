"use strict";
// Acompanhamento do projeto sem financeiro (29/12/2026, pedido do Rayan):
// selecionar o projeto em Clientes abre etapa, linha do tempo, agenda,
// materiais, entrega, documentos e histórico — sem nenhum valor, preço,
// custo, comissão, conta, parcela ou saldo, para qualquer perfil.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { montarAcompanhamento, permissoesBotoes, semValorTexto } =
  require("../v2/api/acompanhamento");
const { podeOperacional } = require("../v2/core/auth-util");
const { rotaLiberada } = require("../v2/acessos-rotas");

const FINANCEIRO = /valor|preco|preço|custo|comissao|comissão|parcela|saldo|receber|pagar|margem|lucro|venda_valor|compra_kit|mod_pagto/i;
function semFinanceiro(obj, caminho = "") {
  if (Array.isArray(obj)) return obj.forEach((v, i) => semFinanceiro(v, `${caminho}[${i}]`));
  if (obj && typeof obj === "object")
    for (const [k, v] of Object.entries(obj)) {
      assert.ok(!FINANCEIRO.test(k), `campo financeiro vazou: ${caminho}.${k}`);
      semFinanceiro(v, `${caminho}.${k}`);
    }
  if (typeof obj === "string")
    assert.ok(!/R\$\s*\d/.test(obj), `valor em texto vazou em ${caminho}: ${obj}`);
}

const baseLE = {
  tab: "instalacao", hoje: "2026-12-29",
  projeto: { id: 7, id_projeto: "LE 1429-12-26", cliente: "Cliente Teste",
    cliente_id: 3, inicio: "2026-12-01", status_projeto: "EM ANDAMENTO",
    equipe: "Própria", empresa: "LUMERIS", vendedor: "Rayan", modulos: 8,
    homologado: "Não", observacao: "Cliente pagou R$ 5.000,00 de entrada",
    // campos financeiros na linha NÃO podem atravessar a montagem
    venda_valor: 10912.65, compra_kit: 6000, comissao: 436.51 },
  cliente: { id: 3, codigo_lumeris: "L1094", nome: "Cliente Teste",
    municipio: "Sorocaba", uf: "SP", telefone: "11999999999", email: "a@b.c" },
  etapaObra: "EM INSTALAÇÃO",
  detalhes: { kit_fornecedor: "BelEnergy", kit_data_compra: "2026-12-05",
    kit_entrega: "2026-12-10", inst_agendada: "2026-12-30", inst_equipe: "Equipe A" },
  servicos: [{ tipo: "Instalação", status: "programada", responsavel: "Rayan",
    data_prevista: "2026-12-30" }],
  protocolos: [{ numero_interno: "PROT-1", tipo: "Homologação", status: "ABERTO",
    abertura: "2026-12-15", prazo: "2027-01-15", responsavel: "Engenharia" }],
  materiais: [{ data: "2026-12-20", item: "Conector MC4 (par)", qtd: 1,
    devolvido: 0, quem: "Rayan", custo_unit: 5.85, valor: 5.85 }],
  equipe: [{ nome: "Instalador Um", de: "2026-12-30", ate: "2026-12-31" }],
  entrega: null,
  agenda: [{ titulo: "Instalação LE 1429-12-26", data: "2026-12-30",
    hora_ini: "09:00", responsavel: "Rayan" }],
  propostas: [{ codigo: "LE 1429-12-26", modelo: "LE", status: "FECHADO",
    criado_em: "2026-11-28" }],
  contratos: [{ numero: "CTR-0002-12-26", modelo: "LE", status: "GERADO",
    criado_em: "2026-11-29" }],
  historico: [{ quando: "2026-12-20T10:00:00", papel: "rayan", acao: "status",
    detalhe: "→ EM INSTALAÇÃO" }],
  pode: { cadastro: true, agenda: true, estoque: true, entregas: true, status: true, crm: true },
};

test("LE: processo inteiro sem financeiro", () => {
  const d = montarAcompanhamento(baseLE);
  assert.equal(d.projeto.codigo, "LE 1429-12-26");
  assert.equal(d.cliente.codigo, "L1094");
  assert.equal(d.projeto.etapa_atual, "EM INSTALAÇÃO");
  assert.deepEqual(d.fluxo.map((f) => f.estado),
    ["feita", "feita", "feita", "feita", "atual", "falta", "falta", "falta"]);
  assert.deepEqual(d.falta,
    ["INSTALAÇÃO CONCLUÍDA", "EM HOMOLOGAÇÃO", "HOMOLOGADO"]);
  assert.equal(d.entrega.estado, "pendente");
  assert.ok(d.linha_do_tempo.some((e) => e.titulo === "Kit entregue" && e.estado === "feito"));
  assert.ok(d.linha_do_tempo.some((e) => /Agenda:/.test(e.titulo) && e.estado === "previsto"));
  assert.equal(d.materiais[0].item, "Conector MC4 (par)");
  assert.equal(d.documentos.contratos[0].numero, "CTR-0002-12-26");
  assert.ok(!/5\.000/.test(d.projeto.observacao), "valor digitado na observação é redigido");
  semFinanceiro(d);
});

test("LMN, preventiva e LSS: etapa e vigência sem financeiro", () => {
  const lmn = montarAcompanhamento({
    tab: "manutencao", hoje: "2026-12-29",
    projeto: { id: 9, id_projeto: "MN 0379-12-26", cliente: "Cliente Teste",
      data: "2026-12-02", status_fin: "EM ANDAMENTO", venda_valor: 819.8 },
    cliente: baseLE.cliente, entrega: { baixa_data: "2026-12-28",
      baixa_responsavel: "Equipe", baixa_em: "2026-12-28T09:00:00" },
    materiais: [{ data: "2026-12-21", item: "Conector MC4 (par)", qtd: 1 }],
  });
  assert.equal(lmn.projeto.codigo, "LMN 0379-12-26", "MN antigo aparece LMN");
  assert.equal(lmn.projeto.etapa_atual, "EM ANDAMENTO");
  assert.equal(lmn.entrega.estado, "ja_entregue");
  semFinanceiro(lmn);

  const prev = montarAcompanhamento({
    tab: "preventiva", hoje: "2026-12-29",
    projeto: { id: 4, id_contrato: "LMN 0100-01-26", cliente: "Cliente Teste",
      status_fin: "VIGENTE", vig_inicio: "2026-01-10", vig_fim: "2027-01-09" },
  });
  assert.equal(prev.projeto.etapa_atual, "RENOVACAO");
  assert.equal(prev.projeto.etapa_rotulo, "Renovação");
  semFinanceiro(prev);

  const lss = montarAcompanhamento({
    tab: "seguros", hoje: "2026-12-29",
    projeto: { id: 5, numero: "ISS-062-07-2026", cliente: "Cliente Teste",
      status_fin: "VIGENTE", vig_inicio: "2026-07-01", vig_fim: "2027-06-30",
      valor: 900 },
  });
  assert.equal(lss.projeto.codigo, "LSS 062-07-2026");
  assert.equal(lss.projeto.tipo, "Seguro");
  assert.equal(lss.projeto.etapa_atual, "VIGENTE");
  semFinanceiro(lss);

  const ims = montarAcompanhamento({
    tab: "seguros", hoje: "2026-12-29",
    projeto: { id: 6, numero: "IMS 001-01-26", cliente: "Cliente Teste",
      status_fin: "PROPOSTA" },
  });
  assert.equal(ims.projeto.tipo, "Monitoramento");
  assert.equal(ims.tela, "monitoramento");
});

test("permissão: quem vê clientes ou projeto abre; botões respeitam o acesso", async () => {
  assert.equal(await podeOperacional(
    { tipo: "operacional", abas: ["clientes"] }, "GET", "acompanhamento", {}, {}), true);
  assert.equal(await podeOperacional(
    { tipo: "operacional", abas: ["entregas"] }, "GET", "acompanhamento", {}, {}), true);
  assert.equal(await podeOperacional(
    { tipo: "operacional", abas: ["folha"] }, "GET", "acompanhamento", {}, {}), false);
  assert.equal(rotaLiberada(["v2-clientes-fiscais"], "GET", "acompanhamento"), true);
  assert.equal(rotaLiberada(["v2-folha"], "GET", "acompanhamento"), false);
  const p = permissoesBotoes({ tipo: "operacional", abas: ["clientes", "estoque"] },
    "instalacao", "instalacao");
  assert.deepEqual(p, { cadastro: false, agenda: true, estoque: true,
    entregas: false, status: false, crm: false });
  assert.equal(semValorTexto("pagou R$ 1.234,56 ontem"), "pagou R$ — ontem");
});

test("clique em Clientes abre o acompanhamento e a tela não mostra valor", () => {
  const clientes = fs.readFileSync(
    path.join(__dirname, "../../src/v2/pages/Clientes.jsx"), "utf8");
  assert.match(clientes, /rotaAcompanhamento\(p\)/);
  assert.match(clientes, /acompanhamento\/\$\{p\.tab\}\/\$\{p\.id\}/);
  const app = fs.readFileSync(path.join(__dirname, "../../src/v2/V2App.jsx"), "utf8");
  assert.match(app, /AcompanhamentoProjeto/);
  assert.match(app, /onVoltar=\{\(\) => setAcompanhamento\(null\)\}/);
  const tela = fs.readFileSync(
    path.join(__dirname, "../../src/v2/pages/AcompanhamentoProjeto.jsx"), "utf8");
  assert.ok(!/\bbrl\b|R\$/.test(tela), "tela de acompanhamento não formata nem mostra valor");
  assert.match(tela, /Voltar aos clientes/);
  const servidor = fs.readFileSync(
    path.join(__dirname, "../v2/api/acompanhamento.js"), "utf8");
  assert.ok(!/venda_valor|compra_kit|comissao|contas_parcelas|custo_unit/.test(
    servidor.replace(/\/\/[^\n]*/g, "")),
    "a consulta nem lê campo financeiro");
});
