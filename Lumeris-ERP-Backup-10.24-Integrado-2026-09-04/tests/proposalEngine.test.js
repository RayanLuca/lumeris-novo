"use strict";

const assert = require("node:assert/strict");
const {
 DEFAULT_GENERATION_FACTOR,
 averageFilled,
 distributeMonthlyAverage,
 calculateSystemPowerKwp,
 calculateRecommendedPowerKwp,
 calculateMonthlyGeneration,
 calculatePricing,
 calculatePayback,
 formatProposalCode,
} = require("../proposal-engine");

function near(actual, expected, tolerance = 0.01) {
 assert.ok(Math.abs(actual - expected) <= tolerance, `esperado ${expected}, recebido ${actual}`);
}

assert.equal(DEFAULT_GENERATION_FACTOR, 105);
near(averageFilled([400, 400, 380, "", 500]), 420);
near(averageFilled([0, 100]), 50);
assert.equal(averageFilled(["", null, undefined]), null);
assert.deepEqual(distributeMonthlyAverage(576), Array(12).fill(576));
assert.deepEqual(distributeMonthlyAverage(""), []);
assert.deepEqual(distributeMonthlyAverage(-1), []);
near(calculateSystemPowerKwp(98, 550), 53.9);
near(calculateRecommendedPowerKwp(500, 105), 4.77);
near(calculateRecommendedPowerKwp(6963, 105), 66.32);
assert.equal(calculateRecommendedPowerKwp(500, 0), 0);

const generation = calculateMonthlyGeneration({ powerKwp: 6.6 });
assert.deepEqual(generation.monthlyGeneration, [748, 711, 785, 671, 635, 554, 609, 624, 644, 766, 794, 777]);
near(generation.averageGenerationKwh, 693.17, 0.01);

const officialSpreadsheetGeneration = calculateMonthlyGeneration({ powerKwp: 53.9, generationFactor: 105 });
assert.deepEqual(officialSpreadsheetGeneration.monthlyGeneration, [6105, 5806, 6407, 5478, 5185, 4524, 4975, 5099, 5260, 6255, 6488, 6347]);
near(officialSpreadsheetGeneration.averageGenerationKwh, 5660.75, 0.01);

const pricingInput = {
 kitValue: 10221.9,
 distanceKm: 100,
 laborPerPanel: 80,
 installMaterialCost: 550,
 taxPercent: 5,
 commissionPercent: 5,
 targetMarginPercent: 20,
};
const approvedPricing = calculatePricing(pricingInput, 17500, 12);
near(approvedPricing.fixedCost, 11906.9);
near(approvedPricing.totalCost, 13656.9);
near(approvedPricing.profit, 3843.1);
near(approvedPricing.margin, 0.2196057, 0.000001);
near(approvedPricing.index, 1.098028, 0.000001);
near(approvedPricing.minimumPrice, 17009.86);
assert.equal(approvedPricing.status, "ok");

const belowTarget = calculatePricing(pricingInput, 17000, 12);
assert.ok(belowTarget.index < 1);
assert.equal(belowTarget.status, "revisar", "qualquer índice abaixo de 100% deve exigir revisão");

const suggestedAt120 = calculatePricing({ ...pricingInput, priceAdjustmentPercent: 20, projectExtraCost: 600 }, 0, 12);
near(suggestedAt120.projectExtraCost, 600);
near(suggestedAt120.suggestedPrice, suggestedAt120.minimumPrice * 1.2);
const approvedAtSuggested = calculatePricing({ ...pricingInput, priceAdjustmentPercent: 20, projectExtraCost: 600 }, suggestedAt120.suggestedPrice, 12);
assert.equal(approvedAtSuggested.status, "ok", "o preço sugerido de 120% deve liberar a proposta");

const invalidRules = calculatePricing({ ...pricingInput, taxPercent: 50, commissionPercent: 30, targetMarginPercent: 20 }, 17500, 12);
assert.equal(invalidRules.status, "incompleto");
assert.match(invalidRules.configurationError, /100%/);

const payback = calculatePayback({
 annualGenerationKwh: 693 * 12,
 tariff: 0.92,
 investment: 17500,
});
near(payback.milestones[1], 7459.45, 0.02);
near(payback.milestones[5], 39017.78, 0.05);
near(payback.milestones[10], 82601.99, 0.05);
near(payback.milestones[25], 245560.99, 0.10);
assert.equal(payback.paybackYear, 3);
near(payback.paybackYearExact, 2.3093, 0.0001);

const aboveConsumption = calculatePayback({
 annualGenerationKwh: 12000,
 annualConsumptionKwh: 6000,
 tariff: 1,
 investment: 10000,
 years: 1,
});
near(aboveConsumption.projection[0].savings, 11700, 0.01);

assert.equal(formatProposalCode({ sequence: 222, date: "2026-08-08" }), "LEV-0222-08-26");
assert.equal(formatProposalCode({ sequence: 222, date: "2026-08-08", revision: 2 }), "LEV-0222-08-26-R2");
assert.throws(() => formatProposalCode({ sequence: 0, date: "2026-08-08" }), /Sequência/);

console.log("proposalEngine: geração, margem, payback e identificação LEV aprovados");
