"use strict";

const fs = require("node:fs");
const path = require("node:path");
const PDFLib = require("../assets/vendor/pdf-lib.min.js");
const { createLevPdf } = require("../proposal-pdf");
const { calculatePayback } = require("../proposal-engine");

async function main() {
 const root = path.resolve(__dirname, "..");
 const templateBytes = fs.readFileSync(path.join(root, "assets", "proposals", "lev-template.pdf"));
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
   latitude: "24,00 graus",
   powerKwp: 5,
   moduleBrand: "DAH Full Screen",
   modulePowerWp: 560,
   moduleQuantity: 8,
   inverterBrand: "Growatt",
   inverterPower: "2 kW",
   inverterQuantity: 1,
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
 const outputDir = path.join(root, "output", "pdf");
 fs.mkdirSync(outputDir, { recursive: true });
 const output = path.join(outputDir, "LEV-0016-08-26 - Eduardo Teste - v10.8.pdf");
 fs.writeFileSync(output, pdfBytes);
 process.stdout.write(output);
}

main().catch((error) => {
 console.error(error);
 process.exitCode = 1;
});
