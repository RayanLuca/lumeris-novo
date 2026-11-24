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
    seller: p.sellerName || body?.sellerName || "",
    sellerContact: p.sellerContact || "",
    sellerAddress: p.sellerAddress || "",
    sellerCityState: p.sellerCityState || "",
    sellerDocument: p.sellerDocument || "",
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
  const dark = PDFLib.rgb(0.04, 0.10, 0.16);
  const blue = PDFLib.rgb(0.96, 0.73, 0.08);
  const orange = PDFLib.rgb(0.92, 0.62, 0.08);
  const white = PDFLib.rgb(1, 1, 1);
  const light = PDFLib.rgb(0.97, 0.97, 0.95);
  const gray = PDFLib.rgb(0.72, 0.72, 0.72);
  const accent = PDFLib.rgb(0.92, 0.62, 0.08);

  if (logo) page.drawImage(logo, { x: 42, y: 778, width: 176, height: 102 });
  page.drawText("MANUTENÇÃO PREVENTIVA SISTEMA FOTOVOLTAICO", { x: 318, y: 807, size: 7.2, font: bold, color: dark });
  page.drawLine({ start: { x: 318, y: 802 }, end: { x: 553, y: 802 }, thickness: 0.7, color: accent });

  page.drawLine({ start: { x: 26, y: 708 }, end: { x: 26, y: 170 }, thickness: 2.2, color: accent });
  page.drawLine({ start: { x: 26, y: 708 }, end: { x: 26, y: 708 }, thickness: 2.2, color: accent });

  page.drawText("Dados", { x: 42, y: 738, size: 8.5, font: bold, color: orange });
  page.drawText(`Data: ${dateBr(data.date) || "-"}`, { x: 255, y: 738, size: 8.5, font: regular, color: dark });
  page.drawText("REV0", { x: 385, y: 738, size: 8.5, font: bold, color: dark });
  page.drawText(`VALIDADE: ${data.validity || "-"}`, { x: 430, y: 738, size: 8.5, font: bold, color: dark });
  page.drawText(data.code || "-", { x: 520, y: 738, size: 8.5, font: bold, color: dark });

  const leftX = 42;
  const rightX = 298;
  const boxWidth = 255;
  const boxY = 625;
  const boxHeight = 88;
  page.drawRectangle({ x: leftX, y: boxY, width: boxWidth, height: boxHeight, borderColor: gray, borderWidth: 0.55 });
  page.drawRectangle({ x: rightX, y: boxY, width: boxWidth, height: boxHeight, borderColor: gray, borderWidth: 0.55 });
  page.drawText("Dados", { x: leftX + 6, y: 704, size: 8.5, font: bold, color: orange });
  page.drawText("Dados", { x: rightX + 6, y: 704, size: 8.5, font: bold, color: orange });
  const clientRows = [
    ["NOME", data.client],
    ["CPF/CNPJ", data.document],
    ["ENDEREÇO", data.address],
    ["CIDADE/ESTADO", data.cityState],
    ["TELEFONE", data.phone],
  ];
  clientRows.forEach(([label, value], index) => {
    const y = 689 - index * 12;
    page.drawText(label, { x: leftX + 6, y, size: 7.2, font: bold, color: dark });
    page.drawText("-" + (index === 0 ? " " : " "), { x: leftX + 69, y, size: 7.2, font: regular, color: dark });
    drawWrapped(page, safeText(value, "-"), regular, 7.2, leftX + 82, y + 1, 205, 8, dark);
  });
  const sellerRows = [
    ["NOME", data.seller || "Lumeris Engenharia"],
    ["CPF/CNPJ", data.sellerDocument || "-"],
    ["ENDEREÇO", data.sellerAddress || "-"],
    ["CIDADE/ESTADO", data.sellerCityState || "-"],
    ["TELEFONE", data.sellerContact || "-"],
  ];
  sellerRows.forEach(([label, value], index) => {
    const y = 689 - index * 12;
    page.drawText(label, { x: rightX + 6, y, size: 7.2, font: bold, color: dark });
    page.drawText("-" + (index === 0 ? " " : " "), { x: rightX + 69, y, size: 7.2, font: regular, color: dark });
    drawWrapped(page, safeText(value, "-"), regular, 7.2, rightX + 82, y + 1, 205, 8, dark);
  });

  const serviceRows = (Array.isArray(lm.services) ? lm.services : []).filter((row) => safeText(row?.description)).slice(0, 6);
  const materialRows = (Array.isArray(lm.materials) ? lm.materials : []).filter((row) => safeText(row?.description)).slice(0, 7);

  page.drawText("DESCRITIVO DO ORCAMENTO", { x: 42, y: 608, size: 9, font: bold, color: dark });
  page.drawText("DESCRITIVO DO ORCAMENTO DE SERVICO:", { x: 298, y: 608, size: 8.8, font: bold, color: dark });

  const leftHeaderY = 594;
  page.drawRectangle({ x: 42, y: leftHeaderY - 18, width: 245, height: 18, color: blue });
  page.drawText("ITEM", { x: 48, y: leftHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("QTD", { x: 82, y: leftHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("DESCRICAO", { x: 112, y: leftHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("UNIT.", { x: 210, y: leftHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("TOTAL", { x: 252, y: leftHeaderY - 13, size: 7.5, font: bold, color: dark });

  const rightHeaderY = 594;
  page.drawRectangle({ x: 298, y: rightHeaderY - 18, width: 255, height: 18, color: blue });
  page.drawText("ITEM", { x: 304, y: rightHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("DESCRICAO DO SERVICO", { x: 338, y: rightHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("QTD", { x: 504, y: rightHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("VALOR", { x: 522, y: rightHeaderY - 13, size: 7.5, font: bold, color: dark });

  const serviceHeight = 18;
  let leftY = leftHeaderY - 18;
  for (let index = 0; index < 6; index += 1) {
    leftY -= serviceHeight;
    page.drawRectangle({ x: 42, y: leftY, width: 245, height: serviceHeight, borderColor: gray, borderWidth: 0.35, color: index % 2 ? light : white });
    const row = serviceRows[index];
    if (!row) continue;
    const quantity = Math.max(0, Number(row.quantity || 0));
    const unitValue = Math.max(0, Number(row.value || 0));
    page.drawText(String(index + 1), { x: 48, y: leftY + 5, size: 7.2, font: regular, color: dark });
    page.drawText(String(quantity), { x: 82, y: leftY + 5, size: 7.2, font: regular, color: dark });
    drawWrapped(page, safeText(row.description), regular, 6.8, 112, leftY + 11, 94, 7, dark);
    page.drawText(money(unitValue), { x: 210, y: leftY + 5, size: 6.4, font: regular, color: dark });
    page.drawText(money(quantity * unitValue), { x: 252, y: leftY + 5, size: 6.4, font: regular, color: dark });
  }
  let rightY = rightHeaderY - 18;
  for (let index = 0; index < 6; index += 1) {
    rightY -= serviceHeight;
    page.drawRectangle({ x: 298, y: rightY, width: 255, height: serviceHeight, borderColor: gray, borderWidth: 0.35, color: index % 2 ? light : white });
    const row = serviceRows[index];
    if (!row) continue;
    page.drawText(String(index + 1), { x: 304, y: rightY + 5, size: 7.2, font: regular, color: dark });
    drawWrapped(page, safeText(row.description), regular, 6.8, 338, rightY + 11, 160, 7, dark);
    page.drawText(String(Number(row.quantity || 0)), { x: 504, y: rightY + 5, size: 7.2, font: regular, color: dark });
    page.drawText(money(row.value), { x: 522, y: rightY + 5, size: 6.8, font: regular, color: dark });
  }

  page.drawText("DESCRITIVO DO MATERIAL UTILIZADO:", { x: 298, y: rightY - 16, size: 9.5, font: bold, color: dark });
  const materialHeaderY = rightY - 28;
  page.drawRectangle({ x: 298, y: materialHeaderY - 18, width: 255, height: 18, color: blue });
  page.drawText("ITEM", { x: 304, y: materialHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("QTD", { x: 338, y: materialHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("DESCRICAO", { x: 368, y: materialHeaderY - 13, size: 7.5, font: bold, color: dark });
  page.drawText("VALOR", { x: 522, y: materialHeaderY - 13, size: 7.5, font: bold, color: dark });
  let materialY = materialHeaderY - 18;
  for (let index = 0; index < 7; index += 1) {
    materialY -= 16;
    page.drawRectangle({ x: 298, y: materialY, width: 255, height: 16, borderColor: gray, borderWidth: 0.35, color: index % 2 ? light : white });
    const row = materialRows[index];
    if (!row) continue;
    const total = Number(row.quantity || 0) * Number(row.value || 0);
    page.drawText(String(index + 1), { x: 304, y: materialY + 4.5, size: 7, font: regular, color: dark });
    page.drawText(String(Number(row.quantity || 0)), { x: 338, y: materialY + 4.5, size: 7, font: regular, color: dark });
    drawWrapped(page, safeText(row.description), regular, 6.5, 368, materialY + 10, 145, 7, dark);
    page.drawText(money(total), { x: 522, y: materialY + 4.5, size: 6.8, font: regular, color: dark });
  }

  const distance = Math.max(0, Number(lm.distanceKm || 0));
  const tollQty = Math.max(0, Number(lm.tollQuantity || 0));
  const tollValue = Math.max(0, Number(lm.tollValue || 0));
  const tollTotal = tollQty * tollValue;
  const distanceTotal = distance * 0.98;
  const displacementY = materialY - 16;
  page.drawText("DESLOCAMENTO:", { x: 298, y: displacementY + 18, size: 9.5, font: bold, color: dark });
  page.drawRectangle({ x: 298, y: displacementY - 30, width: 255, height: 42, borderColor: gray, borderWidth: 0.45 });
  page.drawText(`${distance.toLocaleString("pt-BR")} KM`, { x: 304, y: displacementY - 5, size: 7.5, font: bold, color: dark });
  page.drawText("VALOR KM (R$ 0,98)", { x: 352, y: displacementY - 5, size: 7.5, font: regular, color: dark });
  page.drawText(money(distanceTotal), { x: 500, y: displacementY - 5, size: 7.5, font: bold, color: dark });
  page.drawText(`${tollQty} QTD`, { x: 304, y: displacementY - 20, size: 7.5, font: bold, color: dark });
  page.drawText("PEDAGIOS", { x: 352, y: displacementY - 20, size: 7.5, font: regular, color: dark });
  page.drawText(money(tollTotal), { x: 500, y: displacementY - 20, size: 7.5, font: bold, color: dark });

  const services = (Array.isArray(lm.services) ? lm.services : []).reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0)) * Math.max(0, Number(row.value || 0)), 0);
  const materials = (Array.isArray(lm.materials) ? lm.materials : []).reduce((sum, row) => sum + Math.max(0, Number(row.quantity || 0)) * Math.max(0, Number(row.value || 0)), 0);
  const grossTotal = Math.round((services + materials + distanceTotal + tollTotal + Number.EPSILON) * 100) / 100;
  const discount = Math.max(0, Number(lm.discount || 0));
  const netTotal = Math.max(0, grossTotal - discount);

  const totalY = displacementY - 58;
  page.drawRectangle({ x: 298, y: totalY, width: 255, height: 30, color: light, borderColor: orange, borderWidth: 0.8 });
  page.drawText(discount > 0 ? "TOTAL FINAL" : "TOTAL", { x: 304, y: totalY + 10, size: 9.5, font: bold, color: dark });
  page.drawText(money(netTotal), { x: 500, y: totalY + 10, size: 10.5, font: bold, color: dark });

  page.drawText("FORMA DE PAGAMENTO", { x: 298, y: totalY - 18, size: 9.5, font: bold, color: dark });
  page.drawRectangle({ x: 298, y: totalY - 58, width: 255, height: 32, borderColor: gray, borderWidth: 0.45 });
  page.drawText(money(lm.payment1), { x: 304, y: totalY - 38, size: 8.5, font: bold, color: dark });
  page.drawText(safeText(lm.payment1Label, "-"), { x: 382, y: totalY - 38, size: 7.5, font: regular, color: dark });
  page.drawText(money(lm.payment2), { x: 304, y: totalY - 50, size: 8.5, font: bold, color: dark });
  page.drawText(safeText(lm.payment2Label, "-"), { x: 382, y: totalY - 50, size: 7.5, font: regular, color: dark });

  const notes = safeText(lm.notes || body?.proposal?.notes);
  if (notes) {
    page.drawText("OBS:", { x: 298, y: totalY - 70, size: 8, font: bold, color: dark });
    drawWrapped(page, notes, regular, 7.5, 330, totalY - 69, 223, 9, dark);
  }

  page.drawRectangle({ x: 42, y: 58, width: 511, height: 48, borderColor: gray, borderWidth: 0.45 });
  page.drawText("ASSINATURA DO CLIENTE", { x: 48, y: 94, size: 8, font: bold, color: dark });
  page.drawLine({ start: { x: 48, y: 68 }, end: { x: 300, y: 68 }, thickness: 0.5, color: dark });
  page.drawText(safeText(data.client, "-"), { x: 48, y: 58, size: 7.5, font: regular, color: dark });
  page.drawText("DATA: ____/____/______", { x: 345, y: 68, size: 8, font: regular, color: dark });

  page.drawLine({ start: { x: 42, y: 42 }, end: { x: 553, y: 42 }, thickness: 0.45, color: gray });
  const footerCenter = 297.64;
  const footerUrl = "www.lumeris.eco.br";
  const footerAddress = "R. Atanazio Soares, 1680 - Vl. Olimpia - Sorocaba-SP";
  const footerPhone = "(15) 3327-3598";
  const footerUrlWidth = regular.widthOfTextAtSize(footerUrl, 8.5);
  const footerAddressWidth = regular.widthOfTextAtSize(footerAddress, 8);
  const footerPhoneWidth = regular.widthOfTextAtSize(footerPhone, 8);
  page.drawText(footerUrl, { x: footerCenter - footerUrlWidth / 2, y: 34, size: 8.5, font: bold, color: blue });
  page.drawText(footerAddress, { x: footerCenter - footerAddressWidth / 2, y: 24, size: 8, font: regular, color: dark });
  page.drawText(footerPhone, { x: footerCenter - footerPhoneWidth / 2, y: 14, size: 8, font: regular, color: dark });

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
  const dark = PDFLib.rgb(0.04, 0.10, 0.16);
  const gold = PDFLib.rgb(0.96, 0.73, 0.08);
  const gray = PDFLib.rgb(0.72, 0.72, 0.72);
  const light = PDFLib.rgb(0.97, 0.97, 0.95);
  const white = PDFLib.rgb(1, 1, 1);
  const lmnLogo = await embedTemplateMedia(document, "LMN.xlsx");
  const logo = lmnLogo["image1.png"];

  const drawFooterAndSignature = (page) => {
    page.drawRectangle({ x: 42, y: 58, width: 511, height: 48, borderColor: gray, borderWidth: 0.45 });
    page.drawText("ASSINATURA DO CLIENTE", { x: 48, y: 94, size: 8, font: bold, color: dark });
    page.drawLine({ start: { x: 48, y: 68 }, end: { x: 300, y: 68 }, thickness: 0.5, color: dark });
    page.drawText(safeText(data.client, "-"), { x: 48, y: 58, size: 7.5, font: regular, color: dark });
    page.drawText("DATA: ____/____/______", { x: 345, y: 68, size: 8, font: regular, color: dark });
    page.drawLine({ start: { x: 42, y: 42 }, end: { x: 553, y: 42 }, thickness: 0.45, color: gray });
    const footerUrl = "www.lumeris.eco.br";
    const footerAddress = "R. Atanazio Soares, 1680 - Vl. Olimpia - Sorocaba-SP";
    const footerPhone = "(15) 3327-3598";
    page.drawText(footerUrl, { x: 297.64 - regular.widthOfTextAtSize(footerUrl, 8.5) / 2, y: 34, size: 8.5, font: bold, color: gold });
    page.drawText(footerAddress, { x: 297.64 - regular.widthOfTextAtSize(footerAddress, 8) / 2, y: 24, size: 8, font: regular, color: dark });
    page.drawText(footerPhone, { x: 297.64 - regular.widthOfTextAtSize(footerPhone, 8) / 2, y: 14, size: 8, font: regular, color: dark });
  };

  const page = document.addPage([A4_WIDTH, A4_HEIGHT]);
  if (logo) page.drawImage(logo, { x: 42, y: 778, width: 176, height: 102 });
  page.drawText("SEGURO FOTOVOLTAICO", { x: 318, y: 807, size: 8.5, font: bold, color: dark });
  page.drawLine({ start: { x: 318, y: 797 }, end: { x: 553, y: 797 }, thickness: 0.7, color: gold });
  page.drawText("Dados", { x: 42, y: 738, size: 8.5, font: bold, color: gold });
  page.drawText(`Data: ${dateBr(data.date) || "-"}`, { x: 255, y: 738, size: 8.5, font: regular, color: dark });
  page.drawText("REV0", { x: 385, y: 738, size: 8.5, font: bold, color: dark });
  page.drawText(`VALIDADE: ${data.validity || "-"}`, { x: 430, y: 738, size: 8.5, font: bold, color: dark });
  page.drawText(data.code || "-", { x: 520, y: 738, size: 8.5, font: bold, color: dark });

  const boxY = 625;
  page.drawRectangle({ x: 42, y: boxY, width: 255, height: 88, borderColor: gray, borderWidth: 0.55 });
  page.drawRectangle({ x: 298, y: boxY, width: 255, height: 88, borderColor: gray, borderWidth: 0.55 });
  page.drawText("Dados", { x: 48, y: 704, size: 8.5, font: bold, color: gold });
  page.drawText("Dados", { x: 304, y: 704, size: 8.5, font: bold, color: gold });
  const clientRows = [["NOME", data.client], ["CPF/CNPJ", data.document], ["ENDEREÇO", data.address], ["CIDADE/ESTADO", data.cityState], ["TELEFONE", data.phone]];
  const sellerRows = [["NOME", data.seller || "Lumeris Engenharia"], ["CPF/CNPJ", data.sellerDocument || "-"], ["ENDEREÇO", data.sellerAddress || "-"], ["CIDADE/ESTADO", data.sellerCityState || "-"], ["TELEFONE", data.sellerContact || "-"]];
  clientRows.forEach(([label, value], index) => {
    const y = 689 - index * 12;
    page.drawText(label, { x: 48, y, size: 7.2, font: bold, color: dark });
    drawWrapped(page, safeText(value, "-"), regular, 7.2, 124, y + 1, 163, 8, dark);
  });
  sellerRows.forEach(([label, value], index) => {
    const y = 689 - index * 12;
    page.drawText(label, { x: 304, y, size: 7.2, font: bold, color: dark });
    drawWrapped(page, safeText(value, "-"), regular, 7.2, 380, y + 1, 163, 8, dark);
  });

  page.drawText("PLANOS DE COBERTURA", { x: 42, y: 608, size: 9.5, font: bold, color: dark });
  const plans = [["1 ANO", lss.price1Year], ["2 ANOS", lss.price2Years], ["3 ANOS", lss.price3Years]];
  plans.forEach(([label, value], index) => {
    const x = 42 + index * 171;
    page.drawRectangle({ x, y: 468, width: 155, height: 120, borderColor: gray, borderWidth: 0.55 });
    page.drawRectangle({ x, y: 558, width: 155, height: 30, color: gold });
    page.drawText(label, { x: x + (155 - bold.widthOfTextAtSize(label, 11)) / 2, y: 568, size: 11, font: bold, color: dark });
    const price = money(value);
    page.drawText(price, { x: x + (155 - bold.widthOfTextAtSize(price, 18)) / 2, y: 515, size: 18, font: bold, color: dark });
  });

  page.drawText("Seguro Fotovoltaico", { x: 42, y: 438, size: 13, font: bold, color: dark });
  drawWrapped(page, "A Lumeris acompanha sua instalação e oferece cobertura para incidentes como defeitos de fabricação, incêndio, explosão, queda de raio, vendaval, chuva de granizo, furacão, ciclone, inundação, alagamento, roubo/furto e danos elétricos.", regular, 8.5, 42, 418, 511, 11, dark);
  page.drawText("Produtos dentro dos planos", { x: 42, y: 352, size: 11, font: bold, color: dark });
  drawWrapped(page, "Proteção para módulos, inversores, cabos, estrutura e demais equipamentos especificados no plano contratado.", regular, 8.5, 42, 332, 511, 11, dark);
  if (images["image6.png"]) page.drawImage(images["image6.png"], { x: 42, y: 145, width: 511, height: 170 });
  drawFooterAndSignature(page);

  const page2 = document.addPage([A4_WIDTH, A4_HEIGHT]);
  if (logo) page2.drawImage(logo, { x: 42, y: 778, width: 176, height: 102 });
  page2.drawText("Cobertura e situações protegidas", { x: 318, y: 807, size: 9, font: bold, color: dark });
  page2.drawLine({ start: { x: 318, y: 797 }, end: { x: 553, y: 797 }, thickness: 0.7, color: gold });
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
  page2.drawText("Incidentes cobertos", { x: 42, y: 258, size: 11, font: bold, color: dark });
  drawWrapped(page2, "Alguns incidentes causados por raios, vendaval, chuva de granizo, furacão, ciclone e outros eventos podem danificar o sistema.", regular, 8.5, 42, 238, 511, 11, dark);
  drawWrapped(page2, "Em caso de sinistro, acione o seguro. Os produtos cobertos devem ser analisados conforme as condições contratuais.", regular, 8.5, 42, 210, 511, 11, dark);
  drawFooterAndSignature(page2);

  document.setTitle(`${data.code || "LSS"} - ${data.client || "Cliente"}`);
  document.setAuthor("Lumeris Engenharia");
  document.setSubject("Proposta comercial LSS");
  document.setCreator("ERP Lumeris");
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

module.exports = { generateLmnProposalPdf, generateLssProposalPdf };
