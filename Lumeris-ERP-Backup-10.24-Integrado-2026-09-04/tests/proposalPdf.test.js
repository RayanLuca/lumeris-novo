"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const PDFLib = require("../assets/vendor/pdf-lib.min.js");
const { createLevPdf } = require("../proposal-pdf");
const { calculatePayback } = require("../proposal-engine");

async function run() {
 const templateBytes = fs.readFileSync(path.join(__dirname, "..", "assets", "proposals", "lev-template.pdf"));
 const rawTemplate = templateBytes.toString("latin1");
 assert.doesNotMatch(rawTemplate, /Francisco Edson|318\.673\.008-62/, "o template versionado não pode conter dados do cliente de referência");
 const payback = calculatePayback({ annualGenerationKwh: 5 * 105 * 12, tariff: 0.92, investment: 20000 });
 const pdfBytes = await createLevPdf({
  PDFLib,
  templateBytes,
  data: {
   proposalCode: "LEV-0016-08-26",
   proposalDateLong: "25 de agosto de 2026",
   validity: "3 dias",
   client: "Eduardo Teste",
   clientDocument: "CPF/CNPJ a informar",
   address: "Endereço de teste, 100",
   city: "Sorocaba-SP",
   serviceEntrance: "3 x 63A",
   serviceEntranceNotes: "Alteração do padrão sob avaliação",
   latitude: "24,00 graus",
   powerKwp: 5,
   moduleBrand: "DAH Full Screen",
   modulePowerWp: 560,
   moduleQuantity: 8,
   inverterBrand: "Growatt",
   inverterPower: "2 kW",
   inverterQuantity: 1,
   extraEquipment: [
    { name: "OTIMIZADOR", detail: "MODELO X", extra: "600 W", quantity: "2" },
    { name: "BATERIA", detail: "MODELO Y", extra: "5 kWh", quantity: "1" },
   ],
   inverterWarranty: "15 anos",
   roofType: "Telha colonial",
   monthlyConsumption: [500, 560, 600, 400, 380, 690, 790, 500, 900, 390, 400, 560],
   monthlyGeneration: [567, 541, 593, 509, 483, 420, 462, 473, 488, 583, 604, 588],
   avgConsumption: 555.83,
   avgGeneration: 525.92,
   investment: 20000,
   paybackMilestones: payback.milestones,
   paybackProjection: payback.projection,
   paybackYearExact: payback.paybackYearExact,
   availability: "Disponível em 11/09/26",
   paymentTerms: "À vista",
   deliveryDeadline: "Até 15 dias úteis após chegada do kit",
   installationScope: "Instalação dos painéis / Passagem dos cabos / Ligação das caixas de proteção / Apresentação do projeto para a concessionária.",
   notIncluded: "Instalação no telhado metálico informado.",
  },
 });
 assert.ok(pdfBytes.length > templateBytes.length, "o PDF preenchido deve conter o template e as sobreposições");
 const result = await PDFLib.PDFDocument.load(pdfBytes);
 assert.equal(result.getPageCount(), 8);
 result.getPages().forEach((page) => {
  const { width, height } = page.getSize();
  assert.equal(width, 612);
  assert.equal(height, 792);
 });
 assert.match(result.getTitle() || "", /LEV-0016-08-26/);
 const generatorSource = fs.readFileSync(path.join(__dirname, "..", "proposal-pdf.js"), "utf8");
 assert.doesNotMatch(generatorSource, /data\.sellerName|Assinatura do responsável comercial/, "o vendedor não pode substituir o signatário oficial da Lumeris");
 assert.match(generatorSource, /O serviço compreende:/, "o descritivo oficial do serviço deve ser preservado");
 assert.match(generatorSource, /7\. Garantia Contra Defeitos de Fabricação/);
 assert.match(generatorSource, /8\. Estimativa de Payback/);
 assert.match(generatorSource, /9\. Preço, Entrega e Condições de Pagamento/);
 assert.match(generatorSource, /10\. Aceite da Proposta/);
 assert.match(generatorSource, /start: \{ x: 52, y: 196 \}.*end: \{ x: 534, y: 196 \}/);
 assert.match(generatorSource, /start: \{ x: 285\.5, y: 196 \}.*end: \{ x: 285\.5, y: 238 \}/);
 console.log("proposalPdf: template oficial, 8 páginas Carta e metadados validados");
}

run().catch((error) => {
 console.error(error);
 process.exitCode = 1;
});
