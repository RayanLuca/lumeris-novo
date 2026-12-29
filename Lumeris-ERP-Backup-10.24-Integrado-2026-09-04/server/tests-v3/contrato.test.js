"use strict";
/* Contrato de instalação pelo CRM e pelo Lumerinho (28/12/2026, pedido
 * do Rayan): modelo LE preenchido da proposta/cliente/empresa, faltante
 * nunca inventado, PDF e DOCX gerados. Dados sintéticos. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const { montarDados, textoContrato, gerarPdf, gerarDocx, valorExtenso } =
  require("../v2/api/contrato");
const { interpretar } = require("../v2/api/lumerinho");
const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");

const prec = {
  id: 11, cliente: "Cliente Teste", empresa: "LUMERIS", opcao: "completa",
  preco: 22078.81, numero_proposta: "LE 0001-12-26", oportunidade_id: 7,
  entrada: { cliente: "Cliente Teste", modulos: 8, wp: 550, forma: "avista",
    kit_snap: { modulo_marca: "MarcaTeste", modulo_wp: 550, modulo_qtd: 8,
      inversores: [{ tipo: "micro", marca: "InvTeste", modelo: "MT-2.5", kw: 2.5, qtd: 2 }],
      estrutura: "colonial", cabos: "4mm", inclusos: ["monitoramento", "aterramento"] } },
  resultado: { forma: "avista", opcoes: { completa: { preco: 22078.81 } } },
};
const op = { id: 7, cliente_nome: "Cliente Teste", cliente_id: 3,
  cpf_cnpj: "12345678901", cidade: "Sorocaba", tipo: "instalacao", empresa: "LUMERIS" };
const tom = { nome: "Cliente Teste", cpf_cnpj: "12345678901",
  logradouro: "Rua Exemplo", numero: "100", bairro: "Centro",
  cep: "18000-000", municipio: "Sorocaba", uf: "SP" };
const emp = { razao: "LUMERIS ENGENHARIA LTDA", cnpj: "11222333000144",
  logradouro: "Rua da Empresa", numero: "200", cep: "18000-001",
  municipio: "Sorocaba", uf: "SP" };
const extraCompleto = {
  fornecedor_nome: "Fornecedora Teste LTDA",
  fornecedor_documento: "22333444000155",
  fornecedor_endereco: "Av. Industrial, 300 - Cidade Teste/SP",
  representante_nome: "Representante Teste",
  representante_rg: "12.345.678",
  representante_documento: "98765432100",
  representante_endereco: "Rua do Representante, 400",
  representante_cep: "18000-002",
  representante_cidade: "Sorocaba",
  representante_uf: "SP",
  data: "2026-12-28",
};

test("mapeamento: proposta, cliente e empresa preenchem; faltante não é inventado", () => {
  const { dados, faltantes } = montarDados({ prec, op, tom, emp });
  assert.equal(dados.contratante_nome, "Cliente Teste");
  assert.equal(dados.contratante_documento, "123.456.789-01");
  assert.equal(dados.contratante_endereco, "Rua Exemplo 100, Centro");
  assert.equal(dados.instalacao_endereco, dados.contratante_endereco);
  assert.equal(dados.valor_total, 22078.81);
  assert.match(dados.itens[0], /8 MÓDULO FOTOVOLTAICO 550 Watts MARCATESTE/);
  assert.match(dados.itens[1], /2 MICRO INVERSORES SOLARES \(2,5KW\) INVTESTE MT-2.5/);
  assert.match(dados.pagamento[0], /R\$ 22\.078,81/);
  const campos = faltantes.map((f) => f.campo);
  assert.ok(campos.includes("fornecedor_nome"));
  assert.ok(campos.includes("representante_nome"));
  assert.ok(!campos.includes("contratante_documento"));
  assert.ok(faltantes.every((f) => f.pergunta));
});

test("com os campos completos não falta nada e o texto é o do modelo", () => {
  const { dados, faltantes } = montarDados({ prec, op, tom, emp, extra: extraCompleto });
  assert.deepEqual(faltantes, []);
  const texto = textoContrato(dados);
  assert.match(texto, /INSTRUMENTO PARTICULAR DE INSTALAÇÃO E ACOMPANHAMENTO DE SISTEMA FOTOVOLTAICO/);
  assert.match(texto, /CLÁUSULA PRIMEIRA - DO OBJETO/);
  assert.match(texto, /CLÁUSULA NONA – DO FORO/);
  assert.match(texto, /Cliente Teste, pessoa Física, inscrito no CPF sob nº\.123\.456\.789-01/);
  assert.match(texto, /R\$ 22\.078,81 \(VINTE E DOIS MIL E SETENTA E OITO REAIS E OITENTA E UM CENTAVOS\)/);
  assert.match(texto, /Sorocaba, 28 de dezembro de 2026/);
  assert.match(texto, /CONTRATANTE/);
  assert.match(texto, /TESTEMUNHAS:/);
});

test("valor por extenso", () => {
  assert.equal(valorExtenso(17500), "DEZESSETE MIL E QUINHENTOS REAIS");
  assert.equal(valorExtenso(1), "UM REAL");
  assert.equal(valorExtenso(0.5), "CINQUENTA CENTAVOS");
  assert.equal(valorExtenso(100000), "CEM MIL REAIS");
});

test("PDF e DOCX gerados a partir dos dados", async () => {
  const { dados } = montarDados({ prec, op, tom, emp, extra: extraCompleto });
  const pdf = await gerarPdf(dados, "CTR-0001-12-26");
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.ok(pdf.length > 3000);
  const docx = gerarDocx(dados, "LE 1424-12-26");
  assert.equal(docx.subarray(0, 2).toString(), "PK");
  const { unzipSync, strFromU8 } = require("fflate");
  const partes = unzipSync(new Uint8Array(docx));
  const xml = strFromU8(partes["word/document.xml"]);
  assert.match(strFromU8(partes["word/header1.xml"]), /Contrato LE 1424-12-26/);
  assert.match(xml, /<w:jc w:val="both"\/>/);
  // negrito no que o sistema preenche e no começo das cláusulas; o texto fixo não
  const negrito = [...xml.matchAll(/<w:b\/>.*?<w:t[^>]*>([^<]*)/g)].map((m) => m[1]);
  for (const t of [dados.contratante_nome, dados.contratante_documento, dados.instalacao_endereco, dados.representante_nome.toUpperCase(), dados.itens[0], "CLÁUSULA PRIMEIRA - DO OBJETO:", "Parágrafo único:", "Item I -"]) {
    assert.ok(negrito.includes(t), `em negrito: ${t}`);
  }
  assert.ok(negrito.some((t) => /^R\$ 22\.078,81 \(/.test(t)));
  assert.ok(!negrito.some((t) => /pessoa Física|Constitui objeto/.test(t)));
  assert.ok(!/[\x01\x02]/.test(xml + textoContrato(dados)));
  const logo = fs.readFileSync(path.join(raiz, "server/v2/api/marca/logo-contrato.png"));
  assert.ok(Buffer.from(partes["word/media/logo.png"]).equals(logo), "o logo do modelo vai no Word");
  assert.match(strFromU8(partes["word/header1.xml"]), /r:embed="rId1"/);
  assert.match(xml, /headerReference/);
  assert.match(pdf.toString("latin1"), /\/Subtype\s*\/Image/, "o logo do modelo vai no PDF");
  assert.match(xml, /CLÁUSULA PRIMEIRA/);
  assert.match(xml, /Cliente Teste/);
});

test("Lumerinho entende gerar contrato", () => {
  let r = interpretar("gerar contrato para Maria Silva");
  assert.equal(r.intencao, "gerar_contrato");
  assert.equal(r.params.cliente, "Maria Silva");
  r = interpretar("contrato da Maria");
  assert.equal(r.intencao, "gerar_contrato");
  r = interpretar("gerar contrato");
  assert.equal(r.intencao, "gerar_contrato");
  assert.equal(r.params.cliente, null);
});

test("CRM, rotas e migração ligados", () => {
  const crm = ler("src/v2/pages/Crm.jsx");
  assert.match(crm, /Gerar contrato/);
  assert.match(crm, /ContratoModal/);
  const precJs = ler("server/v2/api/precificacao.js");
  assert.match(precJs, /partes\[3\] === "contrato"/);
  assert.match(precJs, /arquivoContrato/);
  const mig = ler("server/v2/migrations/013_contratos.sql");
  assert.match(mig, /CREATE TABLE IF NOT EXISTS contratos/);
  assert.match(mig, /contratos_precificacao_unico/);
  const lum = ler("server/v2/api/lumerinho.js");
  assert.match(lum, /gerar_contrato: \{/);
  assert.match(lum, /acoesContrato/);
});
