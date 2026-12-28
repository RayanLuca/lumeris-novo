"use strict";

(function exposeProposalPdf(root, factory) {
 const api = factory();
 if (typeof module === "object" && module.exports) module.exports = api;
 if (root) root.LumerisProposalPdf = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createProposalPdfApi() {
 const ORANGE = [1, 0.57, 0.05];
 const LIGHT_GRAY = [0.72, 0.72, 0.72];
 const BLUE = [0.357, 0.608, 0.835];
 const GREEN = [0.439, 0.678, 0.278];

 function safeText(value, fallback = "") {
  return String(value == null ? fallback : value)
   .replace(/[–—]/g, "-")
   .replace(/\u00a0/g, " ")
   .replace(/[^\u0009\u000a\u000d\u0020-\u00ff]/g, "")
   .trim();
 }

 function money(value) {
  return Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
 }

 function number(value, decimals = 0) {
  return Number(value || 0).toLocaleString("pt-BR", {
   minimumFractionDigits: decimals,
   maximumFractionDigits: decimals,
  });
 }

 function color(rgb, PDFLib) {
  return PDFLib.rgb(rgb[0], rgb[1], rgb[2]);
 }

 function wrapText(text, font, size, maxWidth, maxLines = 3) {
  const words = safeText(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  words.forEach((word) => {
   const candidate = line ? `${line} ${word}` : word;
   if (!line || font.widthOfTextAtSize(candidate, size) <= maxWidth) {
    line = candidate;
   } else {
    lines.push(line);
    line = word;
   }
  });
  if (line) lines.push(line);
  if (lines.length > maxLines) {
   const visible = lines.slice(0, maxLines);
   let last = `${visible[maxLines - 1]}...`;
   while (last.length > 3 && font.widthOfTextAtSize(last, size) > maxWidth) {
    last = `${last.slice(0, -4).trim()}...`;
   }
   visible[maxLines - 1] = last;
   return visible;
  }
  return lines;
 }

 function drawWrapped(page, text, options) {
  const {
   x, y, width, font, size = 10, lineHeight = size * 1.2, maxLines = 3,
   pdfColor, align = "left",
  } = options;
  const lines = wrapText(text, font, size, width, maxLines);
  lines.forEach((line, index) => {
   const lineWidth = font.widthOfTextAtSize(line, size);
   const lineX = align === "center" ? x + (width - lineWidth) / 2 : align === "right" ? x + width - lineWidth : x;
   page.drawText(line, { x: lineX, y: y - index * lineHeight, font, size, color: pdfColor });
  });
  return lines.length;
 }

 function cover(page, PDFLib, x, y, width, height) {
  page.drawRectangle({ x, y, width, height, color: color([1, 1, 1], PDFLib) });
 }

 function drawCentered(page, text, x, y, width, font, size, pdfColor) {
  const value = safeText(text);
  const textWidth = font.widthOfTextAtSize(value, size);
  page.drawText(value, { x: x + Math.max(0, (width - textWidth) / 2), y, font, size, color: pdfColor });
 }

function drawPageTwo(page, data, fonts, PDFLib) {
 const black = color([0, 0, 0], PDFLib);
 const orange = color(ORANGE, PDFLib);
 const gray = color([0.67, 0.67, 0.67], PDFLib);
 const frame = { x: 52, y: 491.5, width: 482, height: 115.5, middle: 285.5 };
 cover(page, PDFLib, 50, 488, 486, 122);
 page.drawRectangle({ x: frame.x, y: frame.y, width: frame.width, height: frame.height, borderColor: orange, borderWidth: 0.75 });
 page.drawLine({ start: { x: frame.middle, y: frame.y }, end: { x: frame.middle, y: frame.y + frame.height }, thickness: 0.75, color: orange });
 const fields = [
  [54, 597, 225, "Número da Proposta", data.proposalCode],
  [287.5, 597, 242, "Cliente", data.client],
  [54, 558.5, 225, "Data da Proposta", data.proposalDateLong],
  [287.5, 558.5, 242, "Localidade", data.address],
  [54, 520, 225, "Validade da Proposta", data.validity || "3 dias"],
  [287.5, 520, 242, "Cidade", data.city],
 ];
 fields.forEach(([x, labelY, width, label, value]) => {
  page.drawText(label, { x, y: labelY, font: fonts.regular, size: 8.2, color: gray });
  drawWrapped(page, value || "Não informado", {
   x, y: labelY - 17, width, font: fonts.bold, size: 10.5, maxLines: 1, pdfColor: black,
  });
 });
 }

function drawPageThree(page, data, fonts, PDFLib) {
 const black = color([0, 0, 0], PDFLib);
 const orange = color(ORANGE, PDFLib);
 cover(page, PDFLib, 393, 421, 126, 18);
 page.drawText("a Lumeris Engenharia", { x: 395, y: 425, font: fonts.regular, size: 10.5, color: black });
 cover(page, PDFLib, 263, 577, 92, 20);
  drawWrapped(page, `${number(data.powerKwp, 2)} kWp`, { x: 288, y: 584, width: 68, font: fonts.bold, size: 11, maxLines: 1, pdfColor: black });
  [
   [54, 274, 230, 20, data.city || "Não informado"],
   [54, 218, 230, 20, data.serviceEntrance || "A confirmar"],
   [287, 218, 230, 20, data.latitude || "A confirmar"],
  ].forEach(([x, y, width, height, value]) => {
   cover(page, PDFLib, x, y, width, height);
   drawWrapped(page, value, { x, y: y + 6, width, font: fonts.bold, size: 10.5, maxLines: 1, pdfColor: black });
  });
 cover(page, PDFLib, 53, 197, 229, 13);
 if (data.serviceEntranceNotes) {
  drawWrapped(page, data.serviceEntranceNotes, { x: 58, y: 202, width: 220, font: fonts.bold, size: 7.4, maxLines: 1, pdfColor: black });
 }
 page.drawLine({ start: { x: 52, y: 196 }, end: { x: 534, y: 196 }, thickness: 0.75, color: orange });
 page.drawLine({ start: { x: 52, y: 238 }, end: { x: 534, y: 238 }, thickness: 0.75, color: orange });
 page.drawLine({ start: { x: 285.5, y: 196 }, end: { x: 285.5, y: 238 }, thickness: 0.75, color: orange });
 }

 function drawProjectTable(page, data, fonts, PDFLib) {
  const orange = color(ORANGE, PDFLib);
  const black = color([0, 0, 0], PDFLib);
  const frame = { x: 52, y: 443.5, width: 482, height: 166.5, quantityX: 413 };
  cover(page, PDFLib, 50, 441, 486, 172);
  page.drawRectangle({ x: frame.x, y: frame.y, width: frame.width, height: frame.height, borderColor: orange, borderWidth: 0.75 });
  [586, 562, 538, 514.5, 491.5, 467.5].forEach((y) => page.drawLine({
   start: { x: frame.x, y }, end: { x: frame.x + frame.width, y }, thickness: 0.75, color: orange,
  }));
  page.drawLine({ start: { x: frame.quantityX, y: frame.y }, end: { x: frame.quantityX, y: frame.y + frame.height }, thickness: 0.75, color: orange });
  const rows = [
   [`MÓDULO FOTOVOLTAICO`, safeText(data.moduleBrand || "A DEFINIR"), data.modulePowerWp ? `${number(data.modulePowerWp, 0)} WATTS` : "", number(data.moduleQuantity, 0), 594],
   [`INVERSOR SOLAR`, safeText(data.inverterBrand || "A DEFINIR"), data.inverterPower || "", number(data.inverterQuantity, 0), 570],
   [safeText(data.extraEquipment?.[0]?.name || ""), safeText(data.extraEquipment?.[0]?.detail || ""), safeText(data.extraEquipment?.[0]?.extra || ""), safeText(data.extraEquipment?.[0]?.quantity || ""), 546],
   [safeText(data.extraEquipment?.[1]?.name || ""), safeText(data.extraEquipment?.[1]?.detail || ""), safeText(data.extraEquipment?.[1]?.extra || ""), safeText(data.extraEquipment?.[1]?.quantity || ""), 522],
   [`ESTRUTURA DE FIXAÇÃO EM TELHADO`, "", safeText(data.roofType || "A DEFINIR").toUpperCase(), "1", 498],
   [`CABOS SOLAR`, safeText(data.cableGauge || "6MM²"), safeText(data.cableKit || "KIT"), "1", 474],
   [safeText(data.included || `MONITORAMENTO / ATERRAMENTO / STRING BOX OU PROTEÇÃO / HOMOLOGAÇÃO`), "", "", "INCLUSO", 450],
  ];
  rows.forEach(([label, detail, extra, quantity, y], index) => {
   const size = index === 6 ? 6.4 : 8.1;
   const contentWidth = frame.quantityX - frame.x;
   if (index === 6) {
    drawWrapped(page, label, { x: frame.x + 5, y, width: contentWidth - 10, font: fonts.regular, size, maxLines: 1, pdfColor: black, align: "left" });
   } else {
    drawWrapped(page, label, { x: frame.x + 5, y, width: 188, font: fonts.regular, size: index === 4 ? 7.1 : size, maxLines: 1, pdfColor: black, align: "left" });
    if (detail) drawWrapped(page, detail, { x: frame.x + 140, y, width: 148, font: fonts.regular, size, maxLines: 1, pdfColor: black, align: "center" });
    // estrutura com nome comprido usa também o espaço do meio
    const largo = !detail && fonts.regular.widthOfTextAtSize(safeText(extra), size) > 68;
    if (extra) drawWrapped(page, extra, { x: frame.x + (largo ? 175 : 289), y, width: largo ? 180 : 70, font: fonts.regular, size, maxLines: 1, pdfColor: black, align: "center" });
   }
   drawCentered(page, quantity, frame.quantityX, y, frame.x + frame.width - frame.quantityX, fonts.bold, size === 6.6 ? 7.5 : 8.5, black);
  });
 }

 function drawConsumptionChart(page, data, fonts, PDFLib) {
  const black = color([0.25, 0.25, 0.25], PDFLib);
  const gray = color([0.87, 0.87, 0.87], PDFLib);
  const blue = color(BLUE, PDFLib);
  const green = color(GREEN, PDFLib);
  const consumption = (data.monthlyConsumption || []).map(Number).slice(0, 12);
  const generation = (data.monthlyGeneration || []).map(Number).slice(0, 12);
  while (consumption.length < 12) consumption.push(0);
  while (generation.length < 12) generation.push(0);
  const avgConsumption = Number(data.avgConsumption || 0);
  const avgGeneration = Number(data.avgGeneration || 0);
  const allConsumption = consumption.concat(avgConsumption);
  const allGeneration = generation.concat(avgGeneration);
  const maxValue = Math.max(100, ...allConsumption, ...allGeneration);
  const tickStep = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000].find((step) => step * 10 >= maxValue * 1.05) || Math.ceil(maxValue / 9);
  const tickCount = Math.ceil((maxValue * 1.05) / tickStep);
  const axisMax = tickStep * tickCount;
  const months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez", "média"];
  cover(page, PDFLib, 53, 164, 478, 390);
  page.drawRectangle({ x: 58, y: 178, width: 450, height: 362, borderColor: gray, borderWidth: 0.8 });
  drawCentered(page, "Consumo x Geração", 126, 514, 377, fonts.regular, 12.5, color([0.38, 0.38, 0.38], PDFLib));
  const plot = { x: 129, y: 255, width: 369, height: 245 };
  for (let i = 0; i <= tickCount; i += 1) {
   const y = plot.y + (plot.height * i) / tickCount;
   page.drawLine({ start: { x: plot.x, y }, end: { x: plot.x + plot.width, y }, thickness: 0.5, color: gray });
   const axisLabel = number((axisMax * i) / tickCount, 0);
   const axisLabelWidth = fonts.regular.widthOfTextAtSize(axisLabel, 6.5);
   page.drawText(axisLabel, { x: 121 - axisLabelWidth, y: y - 2, font: fonts.regular, size: 6.5, color: black });
  }
  const groupWidth = plot.width / 13;
  allConsumption.forEach((value, index) => {
   const heightC = (Number(value || 0) / axisMax) * plot.height;
   const heightG = (Number(allGeneration[index] || 0) / axisMax) * plot.height;
   const x = plot.x + index * groupWidth + (groupWidth - 21) / 2;
   page.drawRectangle({ x, y: plot.y, width: 10, height: heightC, color: blue });
   page.drawRectangle({ x: x + 11, y: plot.y, width: 10, height: heightG, color: green });
  });
  const table = { x: 80, y: 216, width: 418, height: 39, labelWidth: 49, rowHeight: 13 };
  page.drawRectangle({ x: table.x, y: table.y, width: table.width, height: table.height, borderColor: gray, borderWidth: 0.5 });
  [table.y + table.rowHeight, table.y + table.rowHeight * 2].forEach((y) => page.drawLine({
   start: { x: table.x, y }, end: { x: table.x + table.width, y }, thickness: 0.5, color: gray,
  }));
  page.drawLine({
   start: { x: plot.x, y: table.y }, end: { x: plot.x, y: table.y + table.height }, thickness: 0.5, color: gray,
  });
  for (let index = 1; index <= 13; index += 1) {
   const x = plot.x + index * groupWidth;
   page.drawLine({ start: { x, y: table.y }, end: { x, y: table.y + table.height }, thickness: 0.5, color: gray });
  }
  months.forEach((month, index) => drawCentered(page, month, plot.x + index * groupWidth, 246.2, groupWidth, fonts.regular, 6.3, black));
  page.drawRectangle({ x: 83.5, y: 233.2, width: 4.5, height: 4.5, color: blue });
  page.drawRectangle({ x: 83.5, y: 220.2, width: 4.5, height: 4.5, color: green });
  page.drawText("En. Consumida", { x: 89.5, y: 232.7, font: fonts.regular, size: 5.7, color: black });
  page.drawText("En. Gerada", { x: 89.5, y: 219.7, font: fonts.regular, size: 5.7, color: black });
  allConsumption.forEach((value, index) => drawCentered(page, number(value, 0), plot.x + index * groupWidth, 232.5, groupWidth, fonts.regular, 6.2, black));
  allGeneration.forEach((value, index) => drawCentered(page, number(value, 0), plot.x + index * groupWidth, 219.5, groupWidth, fonts.regular, 6.2, black));
 }

 function drawPayback(page, data, fonts, PDFLib) {
  const orange = color(ORANGE, PDFLib);
  const gray = color([0.87, 0.87, 0.87], PDFLib);
  const darkGray = color([0.45, 0.45, 0.45], PDFLib);
  const black = color([0, 0, 0], PDFLib);
  const projection = Array.isArray(data.paybackProjection) ? data.paybackProjection : [];
  const investment = Math.max(0, Number(data.investment || 0));
  const cumulativeAt = (year) => {
   const item = projection.find((entry) => Number(entry?.year) === year) || projection[year - 1];
   if (!item) return Number(data.paybackMilestones?.[year] || 0);
   if (Number.isFinite(Number(item.cumulativeSavings))) return Number(item.cumulativeSavings);
   return Number(item.netReturn || 0) + investment;
  };
  cover(page, PDFLib, 50, 220, 486, 450);
  cover(page, PDFLib, 50, 670, 440, 100);
  page.drawText("7. Garantia Contra Defeitos de Fabricação", { x: 54, y: 638, font: fonts.bold, size: 16, color: black });
  page.drawRectangle({ x: 52, y: 568, width: 482, height: 52, borderColor: orange, borderWidth: 0.75 });
  page.drawLine({ start: { x: 52, y: 594 }, end: { x: 534, y: 594 }, thickness: 0.75, color: orange });
  page.drawLine({ start: { x: 285.5, y: 568 }, end: { x: 285.5, y: 620 }, thickness: 0.75, color: orange });
  drawCentered(page, "Garantia Serviço", 52, 605, 233.5, fonts.regular, 9, color(LIGHT_GRAY, PDFLib));
  drawCentered(page, "Garantia de Painel Fotovoltaico", 285.5, 605, 248.5, fonts.regular, 9, color(LIGHT_GRAY, PDFLib));
  drawCentered(page, "12 Meses", 52, 579, 233.5, fonts.bold, 10.5, black);
  drawCentered(page, "15 anos / 30 anos", 285.5, 579, 248.5, fonts.bold, 10.5, black);
  page.drawRectangle({ x: 52, y: 514, width: 482, height: 44, borderColor: orange, borderWidth: 0.75 });
  page.drawLine({ start: { x: 285.5, y: 514 }, end: { x: 285.5, y: 558 }, thickness: 0.75, color: orange });
  drawCentered(page, "Garantia de Inversor", 52, 543, 233.5, fonts.regular, 9, color(LIGHT_GRAY, PDFLib));
  drawCentered(page, "Outras Observações", 285.5, 543, 248.5, fonts.regular, 9, color(LIGHT_GRAY, PDFLib));
  drawCentered(page, data.inverterWarranty || "15 anos", 52, 522, 233.5, fonts.bold, 10.5, black);
  drawCentered(page, data.availability || "A confirmar", 285.5, 522, 248.5, fonts.bold, 8, black);

  page.drawText("8. Estimativa de Payback", { x: 54, y: 485, font: fonts.bold, size: 16, color: black });
  page.drawText("Retorno sobre o investimento", { x: 54, y: 467, font: fonts.bold, size: 10.5, color: black });
  page.drawRectangle({ x: 52, y: 428, width: 482, height: 24, borderColor: orange, borderWidth: 0.75 });
  drawCentered(page, "Economia Gerada Entre o 1º e 25º Ano", 52, 434.5, 482, fonts.bold, 12, black);
  const milestones = [1, 5, 10, 25];
  const boxTop = 416;
  milestones.forEach((year, index) => {
   const y = boxTop - index * 42;
   page.drawRectangle({ x: 52, y: y - 34, width: 138, height: 34, borderColor: orange, borderWidth: 0.75 });
   page.drawLine({ start: { x: 52, y: y - 17 }, end: { x: 190, y: y - 17 }, thickness: 0.75, color: orange });
   drawCentered(page, `${year}º Ano`, 52, y - 14, 138, fonts.bold, 10.5, black);
   drawCentered(page, money(cumulativeAt(year)), 52, y - 30, 138, fonts.bold, 9.5, black);
  });
  const graph = { x: 192.5, y: 248, width: 341.5, height: 168 };
  page.drawRectangle({ x: graph.x, y: graph.y, width: graph.width, height: graph.height, borderColor: gray, borderWidth: 0.75 });
  drawCentered(page, "Retorno do Investimento", graph.x, 399, graph.width, fonts.regular, 11, darkGray);
  const values = [-investment].concat(projection.map((item) => Number(item.netReturn || 0)));
  const minValue = Math.min(0, ...values);
  const maxValue = Math.max(1, ...values);
  const niceStep = (rawStep) => {
   const exponent = Math.floor(Math.log10(Math.max(rawStep, 1)));
   const fraction = rawStep / (10 ** exponent);
   const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
   return niceFraction * (10 ** exponent);
  };
  const step = niceStep((maxValue - minValue) / 6);
  const axisMin = Math.floor(minValue / step) * step;
  const axisMax = Math.ceil(maxValue / step) * step || step;
  const plot = { x: 239.5, y: 267, width: 279, height: 116 };
  const range = axisMax - axisMin || 1;
  const point = (value, index) => ({
   x: plot.x + (plot.width * index) / Math.max(1, values.length - 1),
   y: plot.y + ((value - axisMin) / range) * plot.height,
  });
  const tickCount = Math.round(range / step);
  for (let i = 0; i <= tickCount; i += 1) {
   const tickValue = axisMin + step * i;
   const y = point(tickValue, 0).y;
   page.drawLine({ start: { x: plot.x, y }, end: { x: plot.x + plot.width, y }, thickness: 0.45, color: gray });
   drawWrapped(page, number(tickValue, 0), { x: 197, y: y - 2, width: 35, font: fonts.regular, size: 6.2, maxLines: 1, pdfColor: darkGray, align: "right" });
  }
  const zeroY = point(0, 0).y;
  page.drawLine({ start: { x: plot.x, y: zeroY }, end: { x: plot.x + plot.width, y: zeroY }, thickness: 1.15, color: darkGray });
  values.forEach((value, index) => {
   if (!index) return;
   const currentPoint = point(value, index);
   page.drawLine({ start: { x: currentPoint.x, y: zeroY }, end: currentPoint, thickness: 0.35, color: gray });
  });
  values.forEach((value, index) => {
   if (!index) return;
   page.drawLine({ start: point(values[index - 1], index - 1), end: point(value, index), thickness: 1.4, color: orange });
  });
  values.forEach((_, index) => drawCentered(page, String(index), point(0, index).x - 4, 257, 8, fonts.regular, 5.2, darkGray));

  let paybackExact = Number(data.paybackYearExact);
  if (!Number.isFinite(paybackExact)) {
   const crossingIndex = values.findIndex((value, index) => index > 0 && value >= 0 && values[index - 1] < 0);
   if (crossingIndex > 0) {
    const previous = values[crossingIndex - 1];
    const current = values[crossingIndex];
    paybackExact = (crossingIndex - 1) + ((0 - previous) / (current - previous));
   }
  }
  if (Number.isFinite(paybackExact) && paybackExact >= 0 && paybackExact <= values.length - 1) {
   const paybackX = plot.x + (plot.width * paybackExact) / Math.max(1, values.length - 1);
   page.drawLine({
    start: { x: paybackX, y: plot.y }, end: { x: paybackX, y: plot.y + plot.height },
    thickness: 0.9, color: orange, dashArray: [3, 2],
   });
   page.drawCircle({ x: paybackX, y: zeroY, size: 2.4, color: orange });
   const labelX = Math.min(plot.x + plot.width - 72, Math.max(plot.x + 4, paybackX + 5));
   cover(page, PDFLib, labelX - 2, zeroY + 3, 74, 11);
   page.drawText(`Payback: ${number(paybackExact, 1)} anos`, { x: labelX, y: zeroY + 6, font: fonts.bold, size: 6.5, color: orange });
  }

  if (safeText(data.notes)) {
   page.drawText("Observações da proposta", { x: 54, y: 207, font: fonts.bold, size: 10.5, color: black });
   drawWrapped(page, data.notes, {
    x: 54, y: 191, width: 478, font: fonts.regular, size: 8.5, lineHeight: 10.5, maxLines: 6, pdfColor: black,
   });
  }

 }

 function drawPageEight(page, data, fonts, PDFLib) {
  const black = color([0, 0, 0], PDFLib);
  const orange = color(ORANGE, PDFLib);
  const gray = color([0.67, 0.67, 0.67], PDFLib);
  const frame = { x: 52, width: 441, right: 493, middle: 285.5 };
  cover(page, PDFLib, 50, 630, 440, 145);
  page.drawText("9. Preço, Entrega e Condições de Pagamento", { x: 54, y: 735, font: fonts.bold, size: 16, color: black });
  page.drawText("Considerando o sistema proposto, o preço, prazo de entrega e condições são:", { x: 54, y: 700, font: fonts.regular, size: 10.5, color: black });
  cover(page, PDFLib, 50, 439, 446, 193);
  page.drawRectangle({ x: frame.x, y: 587, width: frame.width, height: 42, borderColor: orange, borderWidth: 0.75 });
  drawCentered(page, "Valor Total do Sistema", frame.x, 615, frame.width, fonts.regular, 9, gray);
  drawCentered(page, money(data.investment), frame.x, 590, frame.width, fonts.bold, 15, black);

  page.drawRectangle({ x: frame.x, y: 484.5, width: frame.width, height: 93, borderColor: orange, borderWidth: 0.75 });
  page.drawLine({ start: { x: frame.middle, y: 484.5 }, end: { x: frame.middle, y: 577.5 }, thickness: 0.75, color: orange });
  page.drawLine({ start: { x: frame.x, y: 531 }, end: { x: frame.right, y: 531 }, thickness: 0.75, color: orange });
  drawCentered(page, "Potência Total", frame.x, 558.5, frame.middle - frame.x, fonts.regular, 9, gray);
  drawCentered(page, "Geração Média kWh/Mês *", frame.middle, 558.5, frame.right - frame.middle, fonts.regular, 9, gray);
  drawCentered(page, `${number(data.powerKwp, 2)} kWp`, frame.x, 538.5, frame.middle - frame.x, fonts.bold, 10.5, black);
  drawCentered(page, `${number(data.avgGeneration, 0)} kWh`, frame.middle, 538.5, frame.right - frame.middle, fonts.bold, 10.5, black);
  drawCentered(page, "Forma de Pagamento", frame.x, 514, frame.middle - frame.x, fonts.regular, 9, gray);
  drawCentered(page, "Prazo de Entrega **", frame.middle, 514, frame.right - frame.middle, fonts.regular, 9, gray);
  drawWrapped(page, data.paymentTerms || "A negociar", {
   x: frame.x + 4, y: 491, width: frame.middle - frame.x - 8, font: fonts.bold, size: 10.5, maxLines: 1, pdfColor: black, align: "center",
  });
  drawWrapped(page, data.deliveryDeadline || "A confirmar", {
   x: frame.middle + 5, y: 494, width: frame.right - frame.middle - 10, font: fonts.bold, size: 7.1, lineHeight: 8.3, maxLines: 2, pdfColor: black, align: "center",
  });

  cover(page, PDFLib, 50, 404, 512, 36);
  page.drawRectangle({ x: frame.x, y: 440.5, width: frame.width, height: 44, borderColor: orange, borderWidth: 0.75 });
  drawCentered(page, "Preço do Serviço de Instalação", frame.x, 470, frame.width, fonts.regular, 9, gray);
  const installationScope = data.installationScope || "Instalação dos painéis / Passagem dos cabos / Ligação das caixas de proteção / Apresentação do projeto para a concessionária.";
  drawWrapped(page, `O serviço compreende: ${installationScope.replace(/^O serviço compreende:\s*/i, "")}`, {
   x: frame.x + 14, y: 454, width: frame.width - 28, font: fonts.bold, size: 7.8, lineHeight: 9.2, maxLines: 2, pdfColor: black, align: "center",
  });

  page.drawText("Não estão cobertos na proposta:", { x: 54, y: 427, font: fonts.bold, size: 8.7, color: black });
  drawWrapped(page, data.notIncluded || "Qualquer outro item não incluso neste documento.", {
   x: 204, y: 427, width: 328, font: fonts.regular, size: 8.7, maxLines: 1, pdfColor: black,
  });
  page.drawText("* Geração Média KW/Mês:", { x: 54, y: 411, font: fonts.bold, size: 8.7, color: black });
  page.drawText("Podendo variar conforme as condições climáticas do local.", { x: 183, y: 411, font: fonts.regular, size: 8.7, color: black });
  page.drawText("** Prazo:", { x: 54, y: 400, font: fonts.bold, size: 8.2, color: black });
  drawWrapped(page, "Sujeito à aprovação de projeto na concessionária, assinatura de contrato e disponibilidade no ato da compra com a importadora.", {
   x: 102, y: 400, width: 430, font: fonts.regular, size: 8.2, lineHeight: 9.5, maxLines: 2, pdfColor: black,
  });

  // The supplier column is part of the approved official template, including
  // Eduardo Saar Caetano's signature. Only client data is overlaid here.
  cover(page, PDFLib, 50, 300, 486, 90);
  page.drawText("10. Aceite da Proposta", { x: 54, y: 365, font: fonts.bold, size: 16, color: black });
  drawWrapped(page, "Esta proposta foi aceita de acordo com as especificações acima, a mesma tem valor de ordem de compra e parte integrante do contrato de prestação de serviços que será assinado após a assinatura desta.", {
   x: 54, y: 335, width: 478, font: fonts.regular, size: 10, lineHeight: 12.2, maxLines: 3, pdfColor: black,
  });
  // Keep every pixel of the official supplier signature. The template's client
  // label is moved to the same left edge as the client identification block.
  cover(page, PDFLib, 245, 240, 105, 60);
  page.drawText("CLIENTE", { x: 350, y: 254, font: fonts.regular, size: 10, color: gray });
  // Only the old client details below the signature area are cleared.
  cover(page, PDFLib, 315, 82, 221, 150);
  drawWrapped(page, data.client || "Cliente", { x: 350, y: 184, width: 180, font: fonts.bold, size: 11.5, maxLines: 2, pdfColor: black });
  const clientDocument = safeText(data.clientDocument).replace(/^CPF\/CNPJ(?::)?\s*/i, "") || "a informar";
  drawWrapped(page, `CPF/CNPJ: ${clientDocument}`, { x: 350, y: 156, width: 180, font: fonts.regular, size: 10, maxLines: 1, pdfColor: black });
  drawWrapped(page, data.clientAddress || "Endereço a informar", { x: 350, y: 130, width: 180, font: fonts.regular, size: 10, lineHeight: 11, maxLines: 2, pdfColor: black });
  drawWrapped(page, data.clientCity || data.city || "Cidade a informar", { x: 350, y: 104, width: 180, font: fonts.regular, size: 10, maxLines: 1, pdfColor: black });
 }

 function drawPageSixTitle(page, fonts, PDFLib) {
  const black = color([0, 0, 0], PDFLib);
  cover(page, PDFLib, 50, 570, 486, 150);
  page.drawText("6. Capacidade de Geração do Sistema Proposto x Consumo", { x: 54, y: 731, font: fonts.bold, size: 15, color: black });
  page.drawText("Médio Atual", { x: 54, y: 711, font: fonts.bold, size: 15, color: black });
  page.drawText("Com base no sistema proposto, composto por painéis fotovoltaicos, e considerando", { x: 54, y: 682, font: fonts.regular, size: 10, color: black });
  page.drawText("temperatura, inclinação e radiação no local, o gráfico abaixo apresenta uma relação de", { x: 54, y: 664, font: fonts.regular, size: 10, color: black });
  page.drawText("média de consumo e média de geração.", { x: 54, y: 646, font: fonts.regular, size: 10, color: black });
  page.drawText("*A geração pode alterar conforme condições climáticas, dados informados pelo fabricante.", { x: 54, y: 628, font: fonts.regular, size: 10, color: black });
 }

 async function createLevPdf({ PDFLib, templateBytes, data }) {
  if (!PDFLib?.PDFDocument) throw new Error("Biblioteca de PDF indisponível.");
  const pdf = await PDFLib.PDFDocument.load(templateBytes);
  const pages = pdf.getPages();
  if (pages.length !== 8) throw new Error("O template oficial LEV deve possuir exatamente 8 páginas.");
  const fonts = {
   regular: await pdf.embedFont(PDFLib.StandardFonts.Helvetica),
   bold: await pdf.embedFont(PDFLib.StandardFonts.HelveticaBold),
  };
  drawPageTwo(pages[1], data, fonts, PDFLib);
  drawPageThree(pages[2], data, fonts, PDFLib);
  drawProjectTable(pages[4], data, fonts, PDFLib);
  drawPageSixTitle(pages[5], fonts, PDFLib);
  drawConsumptionChart(pages[5], data, fonts, PDFLib);
  drawPayback(pages[6], data, fonts, PDFLib);
  drawPageEight(pages[7], data, fonts, PDFLib);
  pdf.setTitle(`${safeText(data.proposalCode || "LEV")} - ${safeText(data.client || "Cliente")}`);
  pdf.setAuthor("Lumeris Engenharia");
  pdf.setSubject("Proposta comercial de sistema fotovoltaico");
  pdf.setCreator("ERP Lumeris");
  pdf.setProducer("ERP Lumeris - template oficial LEV");
  return pdf.save({ useObjectStreams: false });
 }

 return { createLevPdf, money, number, safeText };
});
