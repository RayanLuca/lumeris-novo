"use strict";

const fs = require("fs");
const path = require("path");
const PDFLib = require(path.resolve(__dirname, "../../public/assets/vendor/pdf-lib.min.js"));
const proposalPdf = require(path.resolve(__dirname, "../../public/legacy/proposal-pdf.js"));
const proposalEngine = require(path.resolve(__dirname, "../../public/legacy/proposal-engine.js"));

const TEMPLATE_PATH = path.resolve(__dirname, "../../public/assets/proposals/lev-template.pdf");
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;

function average(values) {
  const valid = (Array.isArray(values) ? values : []).map(Number).filter((value) => Number.isFinite(value) && value > 0);
  return valid.length ? valid.reduce((sum, value) => sum + value, 0) / valid.length : 0;
}

function dateLong(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return String(value || "");
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function toLevPdfData(body) {
  const p = body?.proposal || {};
  const consumption = Array.isArray(p.monthlyConsumption) ? p.monthlyConsumption.slice(0, 12).map(Number) : [];
  const generation = Array.isArray(p.monthlyGeneration) ? p.monthlyGeneration.slice(0, 12).map(Number) : [];
  const avgConsumption = average(consumption);
  const avgGeneration = average(generation);
  const investment = Number(p.investment ?? body.value ?? 0) || 0;
  const annualGenerationKwh = avgGeneration * 12;
  const payback = proposalEngine.calculatePayback({
    annualGenerationKwh,
    tariff: Number(p.tariff || 0),
    investment,
    years: 25,
  });

  return {
    proposalCode: p.code || body.opportunityNumber || "",
    proposalDateLong: dateLong(p.date),
    validity: p.validity || "",
    client: p.clientName || body.clientName || "",
    clientDocument: p.clientDocument || body.document || "",
    clientAddress: p.clientAddress || p.installationAddress || body.address || "",
    clientCity: p.clientCityState || p.cityState || body.cityState || "",
    address: p.clientAddress || p.installationAddress || body.address || "",
    city: p.city || p.clientCityState || p.cityState || body.cityState || "",
    powerKwp: Number(p.powerKwp || 0),
    moduleBrand: p.moduleBrand || "",
    modulePowerWp: Number(p.modulePowerWp || 0),
    moduleQuantity: Number(p.moduleQuantity || 0),
    inverterBrand: p.inverterBrand || "",
    inverterPower: p.inverterPower || p.inverterPowerKw || "",
    inverterQuantity: Number(p.inverterQuantity || 0),
    inverterWarranty: p.inverterWarranty || "",
    roofType: p.roofType || "",
    cableGauge: p.cableGauge || "",
    cableKit: p.cableKit || "",
    included: p.included || "",
    serviceEntrance: p.serviceEntrance || p.electricalStandard || "",
    serviceEntranceNotes: p.serviceEntranceNotes || "",
    latitude: p.latitude || "",
    availability: p.availability || "",
    monthlyConsumption: consumption,
    monthlyGeneration: generation,
    avgConsumption,
    avgGeneration,
    investment,
    paymentTerms: p.paymentTerms || "",
    deliveryDeadline: p.deliveryDeadline || "",
    installationScope: p.installationScope || "",
    notIncluded: p.notIncluded || "",
    extraEquipment: Array.isArray(p.extraEquipment) ? p.extraEquipment : [],
    notes: p.notes || "",
    paybackProjection: payback.projection,
    paybackMilestones: payback.milestones,
    paybackYearExact: payback.paybackYearExact,
  };
}

async function generateLevProposalPdf(body) {
  if (!PDFLib?.PDFDocument || typeof proposalPdf?.createLevPdf !== "function") {
    throw new Error("Gerador PDF oficial LE indisponível.");
  }
  if (!fs.existsSync(TEMPLATE_PATH)) throw new Error("Template PDF oficial LE não encontrado.");
  const templateBytes = fs.readFileSync(TEMPLATE_PATH);
  const bytes = await proposalPdf.createLevPdf({
    PDFLib,
    templateBytes,
    data: toLevPdfData(body),
  });

  // O template oficial legado está em Letter. Ajusta o conteúdo completo para A4,
  // mantendo a proporção e centralizando sem cortar cabeçalhos, rodapés ou assinaturas.
  const document = await PDFLib.PDFDocument.load(bytes);
  document.getPages().forEach((page) => {
    const { width, height } = page.getSize();
    const scale = Math.min(A4_WIDTH / width, A4_HEIGHT / height);
    page.scaleContent(scale, scale);
    page.translateContent((A4_WIDTH - width * scale) / 2, (A4_HEIGHT - height * scale) / 2);
    page.setSize(A4_WIDTH, A4_HEIGHT);
  });
  document.setTitle(`${String(body?.proposal?.code || body?.opportunityNumber || "LE")} - ${String(body?.clientName || body?.proposal?.clientName || "Cliente")}`);
  document.setAuthor("Lumeris Engenharia");
  document.setSubject("Proposta comercial de sistema fotovoltaico");
  document.setCreator("ERP Lumeris");
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

module.exports = { generateLevProposalPdf, toLevPdfData };
