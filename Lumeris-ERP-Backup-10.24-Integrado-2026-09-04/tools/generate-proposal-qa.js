"use strict";

const fs = require("node:fs");
const path = require("node:path");
const PDFLib = require("../assets/vendor/pdf-lib.min.js");
const { createLevPdf } = require("../proposal-pdf");
const { calculatePayback } = require("../proposal-engine");

async function main() {
 const root = path.resolve(__dirname, "..");
 const templateBytes = fs.readFileSync(path.join(root, "assets", "proposals", "lev-template.pdf"));
 const payback = calculatePayback({ annualGenerationKwh: 6300, tariff: 0.95, investment: 28000 });
 const output = await createLevPdf({
  PDFLib,
  templateBytes,
  data: {
   proposalCode: "LEV-VALIDACAO-08-26",
   proposalDateLong: "29 de agosto de 2026",
   validity: "3 dias",
   client: "Cliente de Validação",
   clientDocument: "CPF/CNPJ a informar",
   clientAddress: "Rua de Validação, 100 - Centro",
   clientCity: "Sorocaba - SP",
   address: "Endereço de validação, 100",
   city: "Sorocaba - SP",
   serviceEntrance: "2 x 63A",
   latitude: "24,00 Graus",
   serviceEntranceNotes: "Alteração de padrão não inclusa",
   powerKwp: 5,
   moduleBrand: "DAH Full Screen",
   modulePowerWp: 590,
   moduleQuantity: 8,
   inverterBrand: "Growatt",
   inverterPower: "2 kW",
   inverterQuantity: 2,
   inverterWarranty: "15 anos",
   roofType: "Telha colonial",
   extraEquipment: [
    { name: "OTIMIZADOR", detail: "MODELO X", extra: "600 W", quantity: "2" },
    { name: "BATERIA", detail: "MODELO Y", extra: "5 kWh", quantity: "1" },
   ],
   monthlyConsumption: [500, 560, 600, 400, 380, 690, 790, 500, 900, 390, 400, 560],
   monthlyGeneration: [567, 541, 593, 509, 483, 420, 462, 473, 488, 583, 604, 588],
   avgConsumption: 556,
   avgGeneration: 526,
   investment: 28000,
   paybackMilestones: payback.milestones,
   paybackProjection: payback.projection,
   paybackYearExact: payback.paybackYearExact,
   availability: "A confirmar",
   paymentTerms: "A negociar",
   deliveryDeadline: "Até 15 dias úteis após chegada do kit",
   installationScope: "Instalação dos painéis / Passagem dos cabos / Ligação das caixas de proteção / Apresentação do projeto para a concessionária.",
   notIncluded: "Qualquer outro item não incluso neste documento.",
   notes: "Observação de validação: confirmar o posicionamento dos equipamentos antes da instalação.",
  },
 });
 const outputDir = path.join(root, "output", "pdf");
 fs.mkdirSync(outputDir, { recursive: true });
 fs.writeFileSync(path.join(outputDir, "LEV-VALIDACAO-v10.21.pdf"), output);
}

main().catch((error) => {
 console.error(error);
 process.exitCode = 1;
});
