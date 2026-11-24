"use strict";

const fs = require("fs");
const path = require("path");
const { unzipSync } = require("fflate");
const PDFLib = require(path.resolve(__dirname, "../../public/assets/vendor/pdf-lib.min.js"));

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const TEMPLATE_DIR = path.resolve(__dirname, "..", "templates", "proposals");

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

function dateBr(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : safeText(value);
}

function proposalIdentity(body) {
  const p = body?.proposal || {};
  return {
    code: p.code || body?.opportunityNumber || "",
    date: p.date || "",
    validity: p.validity || "",
    client: p.clientName || body?.clientName || "",
    document: p.clientDocument || body?.document || "",
    phone: p.clientPhone || body?.phone || "",
    address: p.clientAddress || p.installationAddress || body?.address || "",
    cityState: p.clientCityState || p.cityState || body?.cityState || "",
  };
}

function identityTable(page, data, fonts, PDFLib, y) {
  const black = PDFLib.rgb(0.06, 0.06, 0.06);
  const blue = PDFLib.rgb(0.05, 0.22, 0.39);
  const gray = PDFLib.rgb(0.94, 0.96, 0.98);
  const rows = [
    ["Cliente", data.client],
    ["CPF/CNPJ", data.document],
    ["Endereco", data.address],
    ["Cidade/Estado", data.cityState],
    ["Telefone", data.phone],
  ];
  page.drawRectangle({ x: 42, y: y - 112, width: 511, height: 112, color: gray, borderColor: blue, borderWidth: 0.8 });
  rows.forEach((row, index) => {
    const rowY = y - 18 - index * 20;
    page.drawText(row[0], { x: 52, y: rowY, size: 8.5, font: fonts.bold, color: blue });
    page.drawText(safeText(row[1], "-"), { x: 145, y: rowY, size: 9.5, font: fonts.regular, color: black });
  });
}

async function embedTemplateMedia(document, templateName) {
  const buffer = fs.readFileSync(path.join(TEMPLATE_DIR, templateName));
  const files = unzipSync(new Uint8Array(buffer));
  const images = {};
  for (const [name, bytes] of Object.entries(files)) {
    if (!name.startsWith("xl/media/")) continue;
    const base = path.basename(name);
    const lower = base.toLowerCase();
    try {
      images[lower] = lower.endsWith(".png")
        ? await document.embedPng(Buffer.from(bytes))
        : lower.endsWith(".jpg") || lower.endsWith(".jpeg")
          ? await document.embedJpg(Buffer.from(bytes))
          : null;
    } catch (_) {}
  }
  return images;
}

function drawWrapped(page, text, font, size, x, y, width, lineHeight, color) {
  const words = safeText(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  words.forEach((word) => {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) line = candidate;
    else { if (line) lines.push(line); line = word; }
  });
  if (line) lines.push(line);
  lines.forEach((item, index) => page.drawText(item, { x, y: y - index * lineHeight, size, font, color }));
  return lines.length;
}

function drawTable(page, x, y, widths, headers, rows, fonts, PDFLib) {
  const blue = PDFLib.rgb(0.05, 0.22, 0.39);
  const navy = PDFLib.rgb(0.10, 0.22, 0.34);
  const line = PDFLib.rgb(0.72, 0.76, 0.80);
  const black = PDFLib.rgb(0.05, 0.05, 0.05);
  let cx = x;
  headers.forEach((header, index) => {
    page.drawRectangle({ x: cx, y: y - 22, width: widths[index], height: 22, color: blue });
    page.drawText(header, { x: cx + 5, y: y - 15, size: 8, font: fonts.bold, color: PDFLib.rgb(1, 1, 1) });
    cx += widths[index];
  });
  let rowY = y - 22;
  rows.forEach((row, rowIndex) => {
    const height = 24;
    cx = x;
    page.drawRectangle({ x, y: rowY - height, width: widths.reduce((a, b) => a + b, 0), height, color: rowIndex % 2 ? PDFLib.rgb(0.97, 0.98, 0.99) : PDFLib.rgb(1, 1, 1), borderColor: line, borderWidth: 0.35 });
    row.forEach((value, index) => {
      const text = safeText(value);
      const maxWidth = widths[index] - 10;
      let size = 8;
      while (size > 6 && fonts.regular.widthOfTextAtSize(text, size) > maxWidth) size -= 0.5;
      page.drawText(text, { x: cx + 5, y: rowY - 16, size, font: fonts.regular, color: black });
      cx += widths[index];
    });
    rowY -= height;
  });
  page.drawRectangle({ x, y: y - 22, width: widths.reduce((a, b) => a + b, 0), height: 22, borderColor: navy, borderWidth: 0.8 });
  return rowY;
}

async function generateLmnProposalPdf(body) {
  const document = await PDFLib.PDFDocument.create();
  const regular = await document.embedFont(PDFLib.StandardFonts.Helvetica);
  const bold = await document.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const fonts = { regular, bold };
  const page = document.addPage([A4_WIDTH, A4_HEIGHT]);
  const data = proposalIdentity(body);
  const lm = body?.proposal?.lmn || {};
  const images = await embedTemplateMedia(document, "LMN.xlsx");
  const logo = images["image1.png"];
  if (logo) page.drawImage(logo, { x: 185, y: 748, width: 225, height: 131 * 225 / 654 });

  const dark = PDFLib.rgb(0.04, 0.10, 0.16);
  const blue = PDFLib.rgb(0.05, 0.22, 0.39);
  page.drawText("PROPOSTA DE MANUTENCAO - LMN", { x: 42, y: 718, size: 16, font: bold, color: dark });
  page.drawText(`Codigo: ${data.code || "-"}`, { x: 42, y: 698, size: 9, font: regular, color: blue });
  page.drawText(`Data: ${dateBr(data.date) || "-"}  |  Validade: ${data.validity || "-"}`, { x: 355, y: 698, size: 9, font: regular, color: blue });
  identityTable(page, data, fonts, PDFLib, 668);

  const serviceRows = (Array.isArray(lm.services) ? lm.services : []).filter((row) => safeText(row?.description)).map((row) => [
    safeText(row.description),
    String(Number(row.quantity || 0)),
    money(Number(row.value || 0)),
    money(Number(row.quantity || 0) * Number(row.value || 0)),
  ]);
  page.drawText("DESCRITIVO DO ORCAMENTO DE SERVICO", { x: 42, y: 528, size: 11, font: bold, color: blue });
  let rowY = drawTable(page, 42, 516, [250, 55, 96, 110], ["Descricao", "Qtd.", "Valor unitario", "Total"], serviceRows, fonts, PDFLib);

  const materialRows = (Array.isArray(lm.materials) ? lm.materials : []).filter((row) => safeText(row?.description)).map((row) => [
    "UN",
    String(Number(row.quantity || 0)),
    safeText(row.description),
    money(Number(row.quantity || 0) * Number(row.value || 0)),
  ]);
  page.drawText("DESCRITIVO DO MATERIAL UTILIZADO", { x: 42, y: rowY - 20, size: 11, font: bold, color: blue });
  rowY = drawTable(page, 42, rowY - 32, [55, 55, 291, 110], ["Item", "Qtd.", "Descricao", "Total"], materialRows, fonts, PDFLib);

  const distance = Math.max(0, Number(lm.distanceKm || 0));
  const tollQty = Math.max(0, Number(lm.tollQuantity || 0));
  const tollValue = Math.max(0, Number(lm.tollValue || 0));
  const tollTotal = tollQty * tollValue;
  page.drawRectangle({ x: 42, y: rowY - 92, width: 511, height: 70, borderColor: blue, borderWidth: 0.8 });
  page.drawText("DESLOCAMENTO", { x: 52, y: rowY - 36, size: 9, font: bold, color: blue });
  page.drawText(`${distance.toLocaleString("pt-BR")} km x R$ 0,98`, { x: 52, y: rowY - 55, size: 9, font: regular, color: dark });
  page.drawText(`PEDAGIOS: ${tollQty} x ${money(tollValue)} = ${money(tollTotal)}`, { x: 52, y: rowY - 74, size: 9, font: regular, color: dark });

  const services = (Array.isArray(lm.services) ? lm.services : []).reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0)) * Math.max(0, Number(row.value || 0)), 0);
  const materials = (Array.isArray(lm.materials) ? lm.materials : []).reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0)) * Math.max(0, Number(row.value || 0)), 0);
  const grossTotal = Math.round((services + materials + distance * 0.98 + tollTotal + Number.EPSILON) * 100) / 100;
  const discount = Math.max(0, Number(lm.discount || 0));
  const netTotal = Math.max(0, grossTotal - discount);

  page.drawRectangle({ x: 42, y: 82, width: 511, height: 78, color: PDFLib.rgb(0.95, 0.97, 0.99), borderColor: blue, borderWidth: 0.8 });
  page.drawText(discount > 0 ? "TOTAL FINAL" : "TOTAL", { x: 52, y: 137, size: 10, font: bold, color: blue });
  page.drawText(money(netTotal), { x: 52, y: 112, size: 18, font: bold, color: dark });
  if (discount > 0) page.drawText(`Desconto aplicado: ${money(discount)} (total bruto: ${money(grossTotal)})`, { x: 225, y: 119, size: 8.5, font: regular, color: dark });
  page.drawText("FORMA DE PAGAMENTO", { x: 52, y: 75, size: 9, font: bold, color: blue });
  page.drawText(`1: ${money(lm.payment1)} - ${safeText(lm.payment1Label, "-")}`, { x: 52, y: 58, size: 8.5, font: regular, color: dark });
  page.drawText(`2: ${money(lm.payment2)} - ${safeText(lm.payment2Label, "-")}`, { x: 52, y: 43, size: 8.5, font: regular, color: dark });
  if (lm.notes || body?.proposal?.notes) drawWrapped(page, `OBS: ${safeText(lm.notes || body?.proposal?.notes)}`, regular, 8, 52, 28, 500, 9, dark);
  page.drawText("LUMERIS ENGENHARIA", { x: 415, y: 20, size: 7.5, font: bold, color: blue });

  document.setTitle(`${data.code || "LMN"} - ${data.client || "Cliente"}`);
  document.setAuthor("Lumeris Engenharia");
  document.setSubject("Proposta comercial LMN");
  document.setCreator("ERP Lumeris");
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

async function generateLssProposalPdf(body) {
  const document = await PDFLib.PDFDocument.create();
  const regular = await document.embedFont(PDFLib.StandardFonts.Helvetica);
  const bold = await document.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const fonts = { regular, bold };
  const data = proposalIdentity(body);
  const lss = body?.proposal?.lss || {};
  const images = await embedTemplateMedia(document, "LSS.xlsx");

  const page = document.addPage([A4_WIDTH, A4_HEIGHT]);
  const blue = PDFLib.rgb(0.08, 0.44, 0.67);
  const dark = PDFLib.rgb(0.05, 0.10, 0.14);
  const gold = PDFLib.rgb(0.93, 0.69, 0.10);
  if (images["image8.jpeg"]) page.drawImage(images["image8.jpeg"], { x: 42, y: 742, width: 511, height: 143 });
  page.drawText("SEGURO FOTOVOLTAICO", { x: 42, y: 710, size: 20, font: bold, color: dark });
  page.drawText(`Proposta: ${data.code || "-"}  |  Cliente: ${data.client || "-"}`, { x: 42, y: 690, size: 9.5, font: bold, color: blue });
  page.drawText(`Documento: ${data.document || "-"}  |  Contato: ${data.phone || "-"}`, { x: 42, y: 672, size: 8.5, font: regular, color: dark });

  const plans = [
    ["1 ANO", lss.price1Year],
    ["2 ANOS", lss.price2Years],
    ["3 ANOS", lss.price3Years],
  ];
  plans.forEach(([label, value], index) => {
    const x = 42 + index * 171;
    page.drawRectangle({ x, y: 490, width: 155, height: 150, borderColor: blue, borderWidth: 1.2 });
    page.drawRectangle({ x: x + 18, y: 535, width: 119, height: 119, color: PDFLib.rgb(1, 1, 1), borderColor: PDFLib.rgb(0.62, 0.78, 0.86), borderWidth: 8 });
    page.drawText(label, { x: x + 38, y: 615, size: 11, font: bold, color: blue });
    const price = money(value);
    const priceWidth = bold.widthOfTextAtSize(price, 16);
    page.drawText(price, { x: x + (155 - priceWidth) / 2, y: 575, size: 16, font: bold, color: dark });
    page.drawText(index === 0 ? "Plano anual" : index === 1 ? "Plano bienal" : "Plano trienal", { x: x + 43, y: 548, size: 8, font: regular, color: blue });
  });

  page.drawText("Seguro Fotovoltaico:", { x: 42, y: 455, size: 14, font: bold, color: blue });
  drawWrapped(page, "A Lumeris acompanha sua instalacao e oferece cobertura para incidentes como defeitos de fabricacao, incendio, explosao, queda de raio, vendaval, chuva de granizo, furacao, ciclone, inundacao, alagamento, roubo/furto e danos eletricos.", regular, 9, 42, 435, 511, 13, dark);
  page.drawText("Produtos dentro dos planos", { x: 42, y: 385, size: 11, font: bold, color: blue });
  drawWrapped(page, "Protecao para modulos, inversores, cabos, estrutura e demais equipamentos especificados no plano contratado.", regular, 9, 42, 365, 511, 13, dark);

  if (images["image6.png"]) page.drawImage(images["image6.png"], { x: 42, y: 178, width: 511, height: 291 });

  page.drawText(`Data da proposta: ${dateBr(data.date) || "-"}   |   Validade: ${data.validity || "-"}`, { x: 42, y: 150, size: 8.5, font: regular, color: dark });
  page.drawText(`Endereco: ${data.address || "-"} - ${data.cityState || "-"}`, { x: 42, y: 132, size: 8.5, font: regular, color: dark });
  page.drawText("LUMERIS ENGENHARIA", { x: 42, y: 30, size: 8, font: bold, color: blue });

  const page2 = document.addPage([A4_WIDTH, A4_HEIGHT]);
  if (images["image8.jpeg"]) page2.drawImage(images["image8.jpeg"], { x: 42, y: 742, width: 511, height: 143 });
  page2.drawText("Cobertura e situacoes protegidas", { x: 42, y: 710, size: 18, font: bold, color: dark });
  const incidentImages = ["image1.png", "image2.png", "image3.png", "image4.png", "image5.png"];
  incidentImages.forEach((name, index) => {
    const image = images[name];
    if (!image) return;
    const col = index % 3;
    const row = Math.floor(index / 3);
    const x = 42 + col * 171;
    const y = row === 0 ? 500 : 300;
    page2.drawImage(image, { x, y, width: 155, height: 170 });
  });
  page2.drawText("Alguns incidentes causados por raios, vendaval, chuva de granizo, furacao, ciclone e outros eventos podem danificar o sistema.", { x: 42, y: 258, size: 9, font: regular, color: dark });
  page2.drawText("Em caso de sinistro, acione o seguro; produtos cobertos pela apolice devem ser analisados conforme as condicoes contratuais.", { x: 42, y: 238, size: 9, font: regular, color: dark });
  if (images["image9.png"]) page2.drawImage(images["image9.png"], { x: 42, y: 80, width: 511, height: 140 });
  page2.drawText("LUMERIS ENGENHARIA", { x: 42, y: 30, size: 8, font: bold, color: blue });

  document.setTitle(`${data.code || "LSS"} - ${data.client || "Cliente"}`);
  document.setAuthor("Lumeris Engenharia");
  document.setSubject("Proposta comercial LSS");
  document.setCreator("ERP Lumeris");
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

module.exports = { generateLmnProposalPdf, generateLssProposalPdf };
