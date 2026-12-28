"use strict";
/* Negociação futura no CRM + kits por PDF (28/12/2026, pedido do Rayan).
 * Etapa nova entre Negociação e Ganho; PDF de fornecedor preenche o kit para
 * conferência (nada grava sem salvar); excluir kit na lista; kits em Configurações. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");

// PDF sintético mínimo (1 página, texto WinAnsi) com as linhas dadas.
function pdfSintetico(linhas) {
  const esc = (t) => [...Buffer.from(t, "latin1")].map((b) =>
    b === 40 || b === 41 || b === 92 ? "\\" + String.fromCharCode(b)
      : b > 126 ? "\\" + b.toString(8).padStart(3, "0") : String.fromCharCode(b)).join("");
  const conteudo = "BT /F1 12 Tf 50 800 Td " +
    linhas.map((l, i) => `${i ? "0 -22 Td " : ""}(${esc(l)}) Tj`).join(" ") + " ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(conteudo, "latin1")} >>\nstream\n${conteudo}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf, "latin1")); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf, "latin1"));
}

async function linhasDoPdfSintetico(linhas) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await pdfjs.getDocument({ data: pdfSintetico(linhas) }).promise;
  const tc = await (await pdf.getPage(1)).getTextContent();
  // agrupa por y como o extrairTextoPdf do navegador
  const porY = new Map();
  for (const i of tc.items.filter((x) => x.str.trim())) {
    const y = Math.round(i.transform[5]);
    porY.set(y, [...(porY.get(y) || []), i.str]);
  }
  return [...porY.entries()].sort((a, b) => b[0] - a[0]).map(([, v]) => v.join(" "));
}

async function parser() {
  // kitPdf.js é ESM do front; o pacote é CommonJS, então importa pela cópia .mjs em memória
  const src = ler("src/v2/lib/kitPdf.js");
  const url = "data:text/javascript;base64," + Buffer.from(src).toString("base64");
  return import(url);
}

test("CRM: Negociação futura entre Negociação e Ganho, em todas as listas", () => {
  const crm = require("../v2/api/crm");
  assert.deepEqual(crm.ETAPAS, ["LEAD", "CONTATO", "VISITA", "PROPOSTA", "NEGOCIACAO", "NEGOCIACAO_FUTURA", "GANHO", "PERDIDO"]);
  assert.equal(crm.NOMES_ETAPA.NEGOCIACAO_FUTURA, "Negociação futura");
  assert.match(ler("src/v2/pages/Crm.jsx"), /NEGOCIACAO_FUTURA: 'Negociação futura'/);
  // kanban, filtro e seletor de etapa nascem de op.etapas (servidor): coluna, contador e busca acompanham
  assert.match(ler("src/v2/pages/Crm.jsx"), /colunas=\{op\.etapas\.map/);
  assert.match(ler("server/v2/api/crm.js"), /etapas: ETAPAS, nomes_etapa: NOMES_ETAPA/);
  // ponte do CRM antigo: negociacao_futura não achata mais em Negociação
  assert.match(ler("server/v2/pontes.js"), /negociacao_futura: "NEGOCIACAO_FUTURA"/);
  // Lumerinho entende "negociação futura" (duas palavras)
  assert.match(ler("server/v2/api/lumerinho.js"), /\(\?:\\s\+futura\)\?/);
  // etapa é texto sem CHECK: nenhuma migração necessária, cards existentes intactos
  assert.doesNotMatch(ler("server/v2/migrations/001_esquema.sql"), /etapa[^,]*CHECK/i);
});

test("kits: sidebar e acessos em Configurações, fora de Projetos", () => {
  const sidebar = ler("src/components/layout/Sidebar.jsx");
  const projetos = sidebar.split('["Projetos", [')[1].split("]],")[0];
  const configs = sidebar.split('["Configurações", [')[1].split("]],")[0];
  assert.doesNotMatch(projetos, /v2-kits/);
  assert.match(configs, /v2-kits.*Cadastro Kits Proposta/);
  const acessos = require("../../src/acessos.js");
  const grupo = (nome) => acessos.MODULOS.find(([g]) => g === nome)[1].map(([k]) => k);
  assert.ok(!grupo("Projetos").includes("v2-kits"));
  assert.ok(grupo("Configurações").includes("v2-kits"));
  // rota e permissão intactas
  const { rotaLiberada } = require("../v2/acessos-rotas");
  assert.equal(rotaLiberada(["v2-kits"], "DELETE", "kits/1"), true);
  assert.equal(rotaLiberada(["v2-crm"], "DELETE", "kits/1"), false);
});

test("kits: tela arrasta PDF, prévia editável, excluir na lista nomeando o kit", () => {
  const tela = ler("src/v2/pages/KitsProposta.jsx");
  assert.match(tela, /Arraste o PDF do kit aqui/);
  assert.match(tela, /onDrop=/);
  assert.match(tela, /accept="application\/pdf,\.pdf"/);
  assert.match(tela, /extrairTextoPdf/);
  assert.match(tela, /kitDoTexto\(linhasDoPdf\(paginas\)\)/);
  assert.match(tela, /Nada foi gravado ainda/);
  assert.match(tela, /Não achei: \$\{faltando\.join/);
  assert.match(tela, /excluirDaLista/);
  assert.match(tela, /Excluir o kit "\$\{k\.nome\}"/);
  // proposta salva guarda cópia (kit_snap): excluir o kit não muda proposta gerada
  assert.match(ler("src/v2/pages/Precificacao.jsx"), /kit_snap/);
  assert.match(ler("server/v2/migrations/010_kits_homologacoes.sql"), /kit_id bigint REFERENCES kits_proposta\(id\) ON DELETE SET NULL/);
});

test("PDF layout 1 (orçamento com itens): extrai composição, valores e garantias", async () => {
  const { kitDoTexto } = await parser();
  const linhas = await linhasDoPdfSintetico([
    "ORÇAMENTO KIT SOLAR 7,02 kWp",
    "12x Módulo DAH Solar 585Wp monocristalino",
    "1x Inversor Auxsol ASW5000 5kW",
    "Estrutura colonial para telha cerâmica",
    "Cabos 6mm² inclusos, string box e monitoramento",
    "Garantia do módulo: 15 anos / 30 anos",
    "Garantia do inversor: 10 anos",
    "Valor total do kit: R$ 18.450,00",
    "Preço promocional: R$ 16.900,00",
  ]);
  const { kit, faltando } = kitDoTexto(linhas);
  assert.equal(kit.modulo_marca, "DAH Solar");
  assert.equal(kit.modulo_wp, 585);
  assert.equal(kit.modulo_qtd, 12);
  assert.deepEqual(kit.inversores, [{ marca: "Auxsol", modelo: "ASW5000", tipo: "string", kw: 5, qtd: 1 }]);
  assert.equal(kit.estrutura, "Colonial");
  assert.equal(kit.custo, 18450);
  assert.equal(kit.preco_promocional, 16900);
  assert.equal(kit.garantia_modulo, "15 anos / 30 anos");
  assert.equal(kit.garantia_inversor, "10 anos");
  assert.deepEqual(faltando, []);
});

test("PDF layout 2 (proposta corrida, microinversor): extrai e aponta o que falta", async () => {
  const { kitDoTexto } = await parser();
  const linhas = await linhasDoPdfSintetico([
    "Proposta comercial",
    "Módulos fotovoltaicos: 8 unidades Jinko 550 W",
    "Microinversor Hoymiles 2kW - quantidade 2",
    "Estrutura: fibrocimento",
    "Investimento: R$ 12.300,00",
  ]);
  const { kit, faltando } = kitDoTexto(linhas);
  assert.equal(kit.modulo_marca, "Jinko");
  assert.equal(kit.modulo_wp, 550);
  assert.equal(kit.modulo_qtd, 8);
  assert.equal(kit.inversores[0].tipo, "micro");
  assert.equal(kit.inversores[0].qtd, 2);
  assert.equal(kit.estrutura, "Fibrocimento");
  assert.equal(kit.custo, 12300);
  assert.deepEqual(faltando, []);
  // sem texto nenhum: nada inventado, tudo apontado para completar na mão
  const vazio = kitDoTexto([]);
  assert.equal(vazio.achou, 0);
  assert.ok(vazio.faltando.includes("custo do kit"));
  assert.equal(vazio.kit.custo, "");
});

// Integração com banco de teste (mesmo padrão dos demais): mover card para
// Negociação futura e voltar, salvar kit e excluir sem quebrar proposta/homologação.
const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
test("integração: etapa nova persiste e kit exclui sem quebrar referência", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database");
  const { rotaCrm } = require("../v2/api/crm");
  const { rotaKitsHomologacoes } = require("../v2/api/kits-homologacoes");
  const { usuarioDe } = require("../v2/permissoes");
  t.after(() => v2.db().end());
  await v2.migrate();
  const admin = usuarioDe({ sub: "1", username: "chefe", name: "Chefe Teste", role: "administrador" });
  const op = (await rotaCrm("POST", "crm/oportunidades",
    { cliente_nome: "Cliente Futura", tipo: "instalacao", empresa: "LUMERIS" }, {}, admin.nome, "local", admin)).valor;
  const movida = (await rotaCrm("PUT", `crm/oportunidades/${op.id}`, { etapa: "NEGOCIACAO_FUTURA" }, {}, admin.nome, "local", admin)).valor;
  assert.equal(movida.etapa, "NEGOCIACAO_FUTURA");
  const volta = (await rotaCrm("PUT", `crm/oportunidades/${op.id}`, { etapa: "NEGOCIACAO" }, {}, admin.nome, "local", admin)).valor;
  assert.equal(volta.etapa, "NEGOCIACAO");

  const kit = (await rotaKitsHomologacoes("POST", "kits", {
    nome: "Kit PDF teste", modulo_marca: "DAH Solar", modulo_wp: 585, modulo_qtd: 12,
    inversores: [{ marca: "Auxsol", modelo: "ASW5000", tipo: "string", kw: 5, qtd: 1 }],
    estrutura: "Colonial", custo: 18450,
  }, {}, admin.nome, "local")).valor;
  assert.equal(kit.kwp, 7.02);
  await rotaKitsHomologacoes("DELETE", `kits/${kit.id}`, {}, {}, admin.nome, "local");
  assert.equal((await rotaKitsHomologacoes("GET", "kits", {}, {}, admin.nome, "local")).valor.length, 0);
});
