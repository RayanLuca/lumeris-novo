"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const PDFLib = require("../../public/assets/vendor/pdf-lib.min.js");
const { generateLevProposalPdf, toLevPdfData } = require("../services/proposal-pdf");
const { generateLmnProposalPdf, generateLssProposalPdf } = require("../services/proposal-pdf-lmn-lss");

const body = {
  type: "LE",
  opportunityNumber: "OP-0099",
  value: 32100,
  clientName: "CLIENTE TESTE",
  document: "123.456.789-00",
  address: "RUA TESTE 123",
  cityState: "SOROCABA-SP",
  proposal: {
    code: "OP-0099",
    date: "2026-10-06",
    validity: "3 dias",
    clientName: "CLIENTE TESTE",
    clientDocument: "123.456.789-00",
    clientAddress: "RUA TESTE 123",
    clientCityState: "SOROCABA-SP",
    city: "SOROCABA",
    powerKwp: 8.8,
    moduleBrand: "MODULO TESTE",
    modulePowerWp: 550,
    moduleQuantity: 16,
    inverterBrand: "INV TESTE",
    inverterPower: "4.4 kW",
    inverterQuantity: 2,
    roofType: "telha_colonial",
    serviceEntrance: "2X63A",
    latitude: "-23.50",
    monthlyConsumption: Array(12).fill(750),
    monthlyGeneration: Array(12).fill(880),
    investment: 32100,
    tariff: 0.95,
    paymentTerms: "50% + 50%",
    deliveryDeadline: "20 dias úteis",
    installationScope: "Instalação completa",
    notIncluded: "Obras civis não inclusas",
  },
};

test("gera PDF LE oficial com 8 páginas A4 e dados do CRM", async () => {
  const bytes = await generateLevProposalPdf(body);
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString("ascii"), "%PDF-");
  const pdf = await PDFLib.PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 8);
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    assert.ok(Math.abs(width - 595.28) < 0.1);
    assert.ok(Math.abs(height - 841.89) < 0.1);
  }
});

test("mapeia os dados do CRM e calcula médias de consumo e geração", () => {
  const data = toLevPdfData(body);
  assert.equal(data.client, "CLIENTE TESTE");
  assert.equal(data.proposalCode, "OP-0099");
  assert.equal(data.avgConsumption, 750);
  assert.equal(data.avgGeneration, 880);
  assert.equal(data.paybackProjection.length, 25);
});

test("gera PDF LMN direto com dados, serviços e totais", async () => {
  const lmn = {
    ...body,
    type: "LMN",
    proposal: {
      ...body.proposal,
      lmn: {
        services: [{ description: "MANUTENCAO TESTE", quantity: 2, value: 500 }],
        materials: [{ description: "MODULO 550W", quantity: 3, value: 100 }],
        distanceKm: 10,
        tollQuantity: 2,
        tollValue: 12,
        payment1: 666.80,
        payment1Label: "NO ACEITE",
        payment2: 666.80,
        payment2Label: "APOS FINALIZAR",
      },
    },
  };
  const bytes = await generateLmnProposalPdf(lmn);
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString("ascii"), "%PDF-");
  const pdf = await PDFLib.PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 1);
});

test("gera PDF LSS direto em duas paginas com tres planos", async () => {
  const lss = {
    ...body,
    type: "LSS",
    proposal: {
      ...body.proposal,
      lss: { price1Year: 1000, price2Years: 1800, price3Years: 2500 },
    },
  };
  const bytes = await generateLssProposalPdf(lss);
  assert.equal(Buffer.from(bytes).subarray(0, 5).toString("ascii"), "%PDF-");
  const pdf = await PDFLib.PDFDocument.load(bytes);
  assert.equal(pdf.getPageCount(), 2);
});
