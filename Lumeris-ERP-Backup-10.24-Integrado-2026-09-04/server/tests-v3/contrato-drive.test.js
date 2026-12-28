"use strict";
/* Contrato -> Google Drive (28/12/2026, pedido do Rayan): PDF e DOCX
 * sobem para a pasta da oportunidade pela integração Apps Script
 * existente; falha do Drive não perde o contrato. Gateway mockado,
 * dados sintéticos, nenhuma credencial. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const contrato = require("../v2/api/contrato");
const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");

const { dados } = contrato.montarDados({
  prec: { id: 11, cliente: "Cliente Teste", empresa: "LUMERIS", opcao: "completa",
    preco: 22078.81, numero_proposta: "LE 0001-12-26", oportunidade_id: 7,
    entrada: { modulos: 8, wp: 550, forma: "avista" },
    resultado: { forma: "avista", opcoes: { completa: { preco: 22078.81 } } } },
  op: { id: 7, cliente_nome: "Cliente Teste", numero: "OP-7" },
  tom: { nome: "Cliente Teste", cpf_cnpj: "12345678901", logradouro: "Rua Exemplo",
    numero: "100", cep: "18000-000", municipio: "Sorocaba", uf: "SP" },
  emp: { razao: "LUMERIS ENGENHARIA LTDA", cnpj: "11222333000144",
    logradouro: "Rua da Empresa", numero: "200", cep: "18000-001",
    municipio: "Sorocaba", uf: "SP" },
  extra: { fornecedor_nome: "Fornecedora Teste LTDA",
    fornecedor_documento: "22333444000155",
    fornecedor_endereco: "Av. Industrial, 300",
    representante_nome: "Representante Teste", representante_rg: "12.345.678",
    representante_documento: "98765432100",
    representante_endereco: "Rua do Representante, 400",
    representante_cep: "18000-002", representante_cidade: "Sorocaba",
    representante_uf: "SP", data: "2026-12-28" },
});
const info = { numero: "CTR-0001-12-26", clienteNome: "Cliente Teste",
  oportunidadeNumero: "OP-7", pastaUrl: "", dados };

test("envio ok: cria a pasta da oportunidade e sobe PDF e DOCX", async () => {
  const chamadas = [];
  contrato._setGatewayDriveTeste({
    async post(action, payload) {
      chamadas.push({ action, payload });
      if (action === "crm.createLeadFolder") {
        return { ok: true, folderId: "pasta1",
          folderUrl: "https://drive.exemplo/pasta1" };
      }
      return { ok: true, fileId: "arq-" + payload.fileName.split(".").pop(),
        fileUrl: "https://drive.exemplo/" + payload.fileName,
        folderUrl: payload.folderUrl };
    },
  });
  try {
    const r = await contrato.enviarArquivosDrive(info);
    assert.equal(r.estado, "ENVIADO");
    assert.equal(r.pastaUrl, "https://drive.exemplo/pasta1");
    assert.match(r.pdfUrl, /CTR-0001-12-26.*\.pdf$/);
    assert.match(r.docxUrl, /CTR-0001-12-26.*\.docx$/);
    assert.deepEqual(chamadas.map((c) => c.action),
      ["crm.createLeadFolder", "crm.uploadLeadFile", "crm.uploadLeadFile"]);
    assert.equal(chamadas[0].payload.folderName, "Cliente Teste - OP-7");
    const pdf = chamadas[1].payload;
    assert.equal(pdf.folderUrl, "https://drive.exemplo/pasta1");
    assert.equal(pdf.mimeType, "application/pdf");
    assert.equal(pdf.replaceSameName, true);
    assert.equal(Buffer.from(pdf.base64, "base64").subarray(0, 4).toString(), "%PDF");
    const docx = chamadas[2].payload;
    assert.match(docx.mimeType, /wordprocessingml/);
    assert.equal(Buffer.from(docx.base64, "base64").subarray(0, 2).toString(), "PK");
    assert.ok(!JSON.stringify(chamadas).includes("authToken"));
  } finally { contrato._setGatewayDriveTeste(null); }
});

test("regerar reusa a pasta guardada, sem criar outra", async () => {
  const chamadas = [];
  contrato._setGatewayDriveTeste({
    async post(action, payload) {
      chamadas.push(action);
      return { ok: true, fileId: "x", fileUrl: "https://drive.exemplo/x",
        folderUrl: payload.folderUrl };
    },
  });
  try {
    const r = await contrato.enviarArquivosDrive(
      { ...info, pastaUrl: "https://drive.exemplo/pasta1" });
    assert.equal(r.estado, "ENVIADO");
    assert.deepEqual(chamadas, ["crm.uploadLeadFile", "crm.uploadLeadFile"]);
  } finally { contrato._setGatewayDriveTeste(null); }
});

test("Drive sem configuração (503): estado ERRO claro, sem lançar", async () => {
  contrato._setGatewayDriveTeste({
    async post() {
      const e = new Error("apps_script_url_not_configured");
      e.code = "apps_script_url_not_configured"; e.statusCode = 503;
      throw e;
    },
  });
  try {
    const r = await contrato.tentarEnviarDrive(info);
    assert.equal(r.estado, "ERRO");
    assert.match(r.erro, /não configurado no servidor/);
    assert.equal(r.pdfUrl, "");
  } finally { contrato._setGatewayDriveTeste(null); }
});

test("falha genérica do Drive também vira ERRO sem lançar", async () => {
  contrato._setGatewayDriveTeste({
    async post() { throw new Error("apps_script_http_500"); },
  });
  try {
    const r = await contrato.tentarEnviarDrive(
      { ...info, pastaUrl: "https://drive.exemplo/pasta1" });
    assert.equal(r.estado, "ERRO");
    assert.equal(r.pastaUrl, "https://drive.exemplo/pasta1");
  } finally { contrato._setGatewayDriveTeste(null); }
});

test("migração, rota de reenvio, prévia e Lumerinho ligados", () => {
  const mig = ler("server/v2/migrations/014_contratos_drive.sql");
  assert.match(mig, /ADD COLUMN IF NOT EXISTS drive_estado/);
  assert.match(mig, /ADD COLUMN IF NOT EXISTS drive_pdf_url/);
  const precJs = ler("server/v2/api/precificacao.js");
  assert.match(precJs, /reenviar-drive/);
  assert.match(precJs, /reenviarContratoDrive/);
  const tela = ler("src/v2/pages/Contrato.jsx");
  assert.match(tela, /Enviar ao Drive/);
  assert.match(tela, /drive\.pdfUrl/);
  const lum = ler("server/v2/api/lumerinho.js");
  assert.match(lum, /pasta da oportunidade no Google Drive/);
  assert.match(lum, /Abrir contrato no Drive/);
  const gs = ler("AppsScript_Code.gs");
  assert.match(gs, /replaceSameName/);
  assert.match(gs, /setTrashed\(true\)/);
});
