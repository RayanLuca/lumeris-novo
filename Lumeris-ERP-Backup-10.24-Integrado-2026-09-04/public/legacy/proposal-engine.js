"use strict";

(function exposeProposalEngine(root, factory) {
 const api = factory();
 if (typeof module === "object" && module.exports) module.exports = api;
 if (root) root.LumerisProposalEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createProposalEngine() {
 const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
 const DEFAULT_GENERATION_FACTOR = 105;
 const DEFAULT_MONTHLY_FACTORS = [
  1.07876016260163,
  1.02591463414634,
  1.13211382113821,
  0.967987804878049,
  0.916158536585366,
  0.799288617886179,
  0.879065040650406,
  0.900914634146341,
  0.929369918699187,
  1.10518292682927,
  1.14634146341463,
  1.12144308943089,
 ];
 const DEFAULT_PRICING_RULES = Object.freeze({
  distanceRatePerKm: 0.95,
  distanceFixedCost: 80,
  laborPerPanel: 80,
  taxPercent: 5,
  commissionPercent: 5,
  targetMarginPercent: 20,
 });
 const DEFAULT_PAYBACK_RULES = Object.freeze({
  years: 25,
  initialPanelYield: 0.975,
  annualPanelDegradation: 0.007,
  annualTariffEscalation: 0.03,
 });

 function numberOr(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
 }

 function averagePositive(values = []) {
  const valid = values.map(Number).filter((value) => Number.isFinite(value) && value > 0);
  return valid.length ? valid.reduce((total, value) => total + value, 0) / valid.length : 0;
 }

 function averageFilled(values = []) {
  const valid = values
   .filter((value) => String(value ?? "").trim() !== "")
   .map(Number)
   .filter((value) => Number.isFinite(value) && value >= 0);
  return valid.length ? valid.reduce((total, value) => total + value, 0) / valid.length : null;
 }

 function distributeMonthlyAverage(value, monthCount = MONTHS.length) {
  if (String(value ?? "").trim() === "") return [];
  const average = Number(value);
  const count = Math.max(0, Math.trunc(Number(monthCount)));
  if (!Number.isFinite(average) || average < 0 || count === 0) return [];
  return Array.from({ length: count }, () => average);
 }

 function calculateSystemPowerKwp(moduleQuantity, modulePowerWp) {
  const quantity = Math.max(0, numberOr(moduleQuantity));
  const powerWp = Math.max(0, numberOr(modulePowerWp));
  return Math.round(((quantity * powerWp) / 1000) * 1000) / 1000;
 }

 function calculateRecommendedPowerKwp(consumptionKwh, generationFactor = DEFAULT_GENERATION_FACTOR) {
  const consumption = Math.max(0, numberOr(consumptionKwh));
  const factor = Math.max(0, numberOr(generationFactor, DEFAULT_GENERATION_FACTOR));
  if (consumption <= 0 || factor <= 0) return 0;
  return Math.ceil((consumption / factor) * 100) / 100;
 }

 function defaultInstallMaterialCost(moduleQuantity, materials = {}) {
  const quantity = Math.max(0, numberOr(moduleQuantity));
  if (quantity <= 0) return 0;
  const small = Math.max(0, numberOr(materials.materialSmall, 550));
  const medium = Math.max(0, numberOr(materials.materialMedium, 1455));
  const large = Math.max(0, numberOr(materials.materialLarge, 6100));
  if (quantity <= 14) return small;
  if (quantity <= 40) return medium;
  return large;
 }

 function calculateMonthlyGeneration(input = {}) {
  const powerKwp = Math.max(0, numberOr(input.powerKwp));
  const generationFactor = Math.max(0, numberOr(input.generationFactor, DEFAULT_GENERATION_FACTOR));
  const factors = Array.isArray(input.monthlyFactors) && input.monthlyFactors.length === 12
   ? input.monthlyFactors.map((value) => Math.max(0, numberOr(value)))
   : DEFAULT_MONTHLY_FACTORS.slice();
  const averageGenerationKwh = powerKwp * generationFactor;
  const monthlyGeneration = factors.map((factor) => Math.round(averageGenerationKwh * factor));
  return {
   powerKwp,
   generationFactor,
   monthlyFactors: factors,
   averageGenerationKwh: averagePositive(monthlyGeneration),
   annualGenerationKwh: monthlyGeneration.reduce((total, value) => total + value, 0),
   monthlyGeneration,
  };
 }

 function calculatePricing(pricing = {}, saleValueInput = 0, moduleQuantityInput = 0) {
  const moduleQuantity = Math.max(0, numberOr(moduleQuantityInput));
  const distanceKm = Math.max(0, numberOr(pricing.distanceKm));
  const distanceRatePerKm = Math.max(0, numberOr(pricing.distanceRatePerKm, DEFAULT_PRICING_RULES.distanceRatePerKm));
  const distanceFixedCost = Math.max(0, numberOr(pricing.distanceFixedCost, DEFAULT_PRICING_RULES.distanceFixedCost));
  const laborPerPanel = Math.max(0, numberOr(pricing.laborPerPanel, DEFAULT_PRICING_RULES.laborPerPanel));
  const taxPercent = Math.max(0, numberOr(pricing.taxPercent, DEFAULT_PRICING_RULES.taxPercent));
  const commissionPercent = Math.max(0, numberOr(pricing.commissionPercent, DEFAULT_PRICING_RULES.commissionPercent));
  const targetMarginPercent = Math.max(0, numberOr(pricing.targetMarginPercent, DEFAULT_PRICING_RULES.targetMarginPercent));
  const distanceCost = distanceKm > 0 ? distanceKm * distanceRatePerKm + distanceFixedCost : 0;
  const laborCost = moduleQuantity * laborPerPanel;
  const materialCost = Math.max(0, numberOr(pricing.installMaterialCost));
  const projectExtraCost = Math.max(0, numberOr(pricing.projectExtraCost));
  const fixedCost = Math.max(0, numberOr(pricing.kitValue))
   + distanceCost
   + laborCost
   + materialCost
   + Math.max(0, numberOr(pricing.extraCost))
   + projectExtraCost;
  const variableRate = (taxPercent + commissionPercent) / 100;
  const targetMargin = targetMarginPercent / 100;
  const denominator = 1 - variableRate - targetMargin;
  const configurationError = denominator <= 0
   ? "Imposto, comissão e margem mínima não podem consumir 100% ou mais do preço."
   : "";
  const minimumPrice = fixedCost > 0 && !configurationError ? fixedCost / denominator : 0;
  const suggestedPrice = minimumPrice * (1 + numberOr(pricing.priceAdjustmentPercent) / 100);
  const saleValue = Math.max(0, numberOr(saleValueInput, suggestedPrice));
  const taxCost = saleValue * (taxPercent / 100);
  const commissionCost = saleValue * (commissionPercent / 100);
  const totalCost = fixedCost + taxCost + commissionCost;
  const profit = saleValue - totalCost;
  const margin = saleValue > 0 ? profit / saleValue : 0;
  const index = targetMargin > 0 ? margin / targetMargin : 0;
  const status = configurationError || saleValue <= 0 || fixedCost <= 0
   ? "incompleto"
   : index >= 1 ? "ok" : "revisar";
  return {
   distanceCost,
   laborCost,
   materialCost,
   projectExtraCost,
   fixedCost,
   taxCost,
   commissionCost,
   totalCost,
   minimumPrice,
   suggestedPrice,
   saleValue,
   profit,
   margin,
   index,
   status,
   configurationError,
  };
 }

 function calculatePayback(input = {}) {
  const annualGenerationKwh = Math.max(0, numberOr(input.annualGenerationKwh));
  const tariff = Math.max(0, numberOr(input.tariff));
  const investment = Math.max(0, numberOr(input.investment));
  const years = Math.max(1, Math.trunc(numberOr(input.years, DEFAULT_PAYBACK_RULES.years)));
  const initialPanelYield = Math.max(0, numberOr(input.initialPanelYield, DEFAULT_PAYBACK_RULES.initialPanelYield));
  const annualPanelDegradation = Math.max(0, numberOr(input.annualPanelDegradation, DEFAULT_PAYBACK_RULES.annualPanelDegradation));
  const annualTariffEscalation = numberOr(input.annualTariffEscalation, DEFAULT_PAYBACK_RULES.annualTariffEscalation);
  let cumulativeSavings = 0;
  let paybackYear = null;
  let paybackYearExact = null;
  const projection = [];
  for (let year = 1; year <= years; year += 1) {
   const panelYield = Math.max(0, initialPanelYield - annualPanelDegradation * (year - 1));
   const yearTariff = tariff * ((1 + annualTariffEscalation) ** (year - 1));
   const generationKwh = annualGenerationKwh * panelYield;
   const savings = generationKwh * yearTariff;
   const previousCumulativeSavings = cumulativeSavings;
   cumulativeSavings += savings;
   const netReturn = cumulativeSavings - investment;
   if (paybackYear == null && netReturn >= 0) {
    paybackYear = year;
    const fractionOfYear = savings > 0
     ? Math.max(0, Math.min(1, (investment - previousCumulativeSavings) / savings))
     : 1;
    paybackYearExact = (year - 1) + fractionOfYear;
   }
   projection.push({ year, panelYield, tariff: yearTariff, generationKwh, savings, cumulativeSavings, netReturn });
  }
  return {
   investment,
   annualGenerationKwh,
   paybackYear,
   paybackYearExact,
   projection,
   milestones: Object.fromEntries([1, 5, 10, 25]
    .filter((year) => year <= projection.length)
    .map((year) => [year, projection[year - 1].cumulativeSavings])),
  };
 }

 function formatProposalCode(input = {}) {
  const prefix = String(input.prefix || "LEV").trim().toUpperCase();
  const sequence = Math.trunc(numberOr(input.sequence));
  const date = String(input.date || "").slice(0, 10);
  const revision = Math.max(0, Math.trunc(numberOr(input.revision)));
  if (!/^[A-Z]{2,5}$/.test(prefix)) throw new Error("Prefixo da proposta inválido.");
  if (sequence <= 0) throw new Error("Sequência da proposta inválida.");
  const match = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error("Data da proposta inválida.");
  const base = `${prefix}-${String(sequence).padStart(4, "0")}-${match[2]}-${match[1].slice(-2)}`;
  return revision > 0 ? `${base}-R${revision}` : base;
 }

 return {
  MONTHS,
  DEFAULT_GENERATION_FACTOR,
  DEFAULT_MONTHLY_FACTORS,
  DEFAULT_PRICING_RULES,
  DEFAULT_PAYBACK_RULES,
  averagePositive,
  averageFilled,
  distributeMonthlyAverage,
  calculateSystemPowerKwp,
  calculateRecommendedPowerKwp,
  defaultInstallMaterialCost,
  calculateMonthlyGeneration,
  calculatePricing,
  calculatePayback,
  formatProposalCode,
 };
});
