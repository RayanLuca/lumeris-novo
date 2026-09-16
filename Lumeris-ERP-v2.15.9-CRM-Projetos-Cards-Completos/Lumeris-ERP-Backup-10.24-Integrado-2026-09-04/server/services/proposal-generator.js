"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const TEMPLATE_DIR = path.resolve(__dirname, "..", "templates", "proposals");
const TEMPLATE_FILES = Object.freeze({ IE: "IE.xlsx", IEP: "LSS.xlsx", IEV: "IEV.xlsx", MN: "MN.xlsx" });

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function readZip(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 0x10016); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Arquivo XLSX inválido (diretório ZIP não encontrado).");
  const total = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < total; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("Arquivo XLSX inválido (entrada ZIP corrompida).");
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const modTime = buffer.readUInt16LE(offset + 12);
    const modDate = buffer.readUInt16LE(offset + 14);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const externalAttrs = buffer.readUInt32LE(offset + 38);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Entrada ZIP inválida: ${name}`);
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = zlib.inflateRawSync(compressed);
    else throw new Error(`Compressão ZIP não suportada (${method}) em ${name}.`);
    entries.push({ name, data, flags, modTime, modDate, externalAttrs });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
function writeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const isDir = entry.name.endsWith("/");
    const method = isDir ? 0 : 8;
    const data = Buffer.from(entry.data || Buffer.alloc(0));
    const compressed = method === 8 ? zlib.deflateRawSync(data, { level: 6 }) : data;
    const crc = crc32(data);
    const flags = 0x0800;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8); local.writeUInt16LE(entry.modTime || 0, 10); local.writeUInt16LE(entry.modDate || 0, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10); central.writeUInt16LE(entry.modTime || 0, 12); central.writeUInt16LE(entry.modDate || 0, 14);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(compressed.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32); central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36); central.writeUInt32LE(entry.externalAttrs || (isDir ? 0x10 : 0), 38); central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuffer, eocd]);
}
function xmlEscape(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function entryMap(entries) { return new Map(entries.map((entry) => [entry.name, entry])); }
function findSheetPath(entries, sheetName) {
  const map = entryMap(entries);
  const workbook = map.get("xl/workbook.xml")?.data.toString("utf8") || "";
  const rels = map.get("xl/_rels/workbook.xml.rels")?.data.toString("utf8") || "";
  const sheetRe = new RegExp(`<sheet[^>]*name=["']${sheetName.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}["'][^>]*r:id=["']([^"']+)["'][^>]*/?>`, "i");
  const match = workbook.match(sheetRe);
  if (!match) throw new Error(`Aba ${sheetName} não encontrada no template.`);
  const id = match[1];
  const relRe = new RegExp(`<Relationship[^>]*Id=["']${id}["'][^>]*Target=["']([^"']+)["'][^>]*/?>`, "i");
  const rel = rels.match(relRe);
  if (!rel) throw new Error(`Relacionamento da aba ${sheetName} não encontrado.`);
  let target = rel[1].replace(/\\/g, "/");
  if (target.startsWith("/")) target = target.slice(1);
  return target.startsWith("xl/") ? target : `xl/${target.replace(/^\.\//, "")}`;
}
function setCell(xml, address, value, kind = "text") {
  const escapedAddress = address.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&");
  const re = new RegExp(`<c\\b([^>]*\\br=["']${escapedAddress}["'][^>]*)>([\\s\\S]*?)<\\/c>`, "i");
  const selfRe = new RegExp(`<c\\b([^>]*\\br=["']${escapedAddress}["'][^>]*)\\s*\\/>`, "i");
  const match = xml.match(selfRe) || xml.match(re);
  let attrs = match ? match[1].replace(/\s+t=["'][^"']*["']/gi, "").replace(/\s*\/\s*$/, "") : ` r="${address}"`;
  let body;
  if (kind === "number") {
    const num = Number(value);
    body = `<v>${Number.isFinite(num) ? num : 0}</v>`;
  } else {
    attrs += ` t="inlineStr"`;
    body = `<is><t xml:space="preserve">${xmlEscape(value)}</t></is>`;
  }
  const replacement = `<c${attrs}>${body}</c>`;
  if (match) return xml.replace(match[0], replacement);
  const rowNumber = String(address).match(/\d+$/)?.[0];
  if (!rowNumber) throw new Error(`Endereço de célula inválido: ${address}`);
  const rowRe = new RegExp(`(<row\\b[^>]*\\br=["']${rowNumber}["'][^>]*>)([\\s\\S]*?)(<\\/row>)`, "i");
  const rowMatch = xml.match(rowRe);
  if (!rowMatch) {
    if (value === "" || value == null || (kind === "number" && Number(value) === 0)) return xml;
    throw new Error(`Linha ${rowNumber} não encontrada para criar a célula ${address}.`);
  }
  return xml.replace(rowMatch[0], `${rowMatch[1]}${rowMatch[2]}${replacement}${rowMatch[3]}`);
}
function setCells(entries, sheetName, changes) {
  const map = entryMap(entries);
  const sheetPath = findSheetPath(entries, sheetName);
  const entry = map.get(sheetPath);
  if (!entry) throw new Error(`XML da aba ${sheetName} não encontrado (${sheetPath}).`);
  let xml = entry.data.toString("utf8");
  for (const [address, value, kind] of changes) xml = setCell(xml, address, value, kind);
  entry.data = Buffer.from(xml, "utf8");
}
function enableFullRecalc(entries) {
  const map = entryMap(entries);
  const entry = map.get("xl/workbook.xml");
  if (!entry) return;
  let xml = entry.data.toString("utf8");
  const calc = '<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>';
  if (/<calcPr\b[^>]*\/?\s*>/i.test(xml)) xml = xml.replace(/<calcPr\b[^>]*\/?\s*>/i, calc);
  else xml = xml.replace(/<\/workbook>/i, `${calc}</workbook>`);
  entry.data = Buffer.from(xml, "utf8");
}
function text(value) { return String(value ?? "").trim(); }
function num(value, fallback = 0) { const n = Number(value); return Number.isFinite(n) ? n : fallback; }
function proposalNumber(type, data) {
  const raw = text(data.proposalNumber || data.opportunityNumber || data.title);
  if (!raw) return `${type}-${new Date().toISOString().slice(0,10).replace(/-/g, "")}`;
  return raw.toUpperCase().startsWith(type) ? raw : `${type} ${raw}`;
}
function roofMarker(roofType) {
  if (roofType === "fibrocimento") return "fibrocimento";
  if (roofType === "metalico") return "metalico";
  if (roofType === "solo") return "carport";
  return "colonial";
}
function solarCommon(data) {
  const proposal = data.proposal || {};
  const monthlyConsumption = Array.isArray(proposal.monthlyConsumption) ? proposal.monthlyConsumption : [];
  const monthlyGeneration = Array.isArray(proposal.monthlyGeneration) ? proposal.monthlyGeneration : [];
  return {
    client: text(data.clientName), document: text(proposal.clientDocument || data.document), phone: text(data.phone || proposal.clientContact),
    address: text(proposal.installationAddress || data.address), city: text(proposal.cityState || data.cityState), standard: text(proposal.electricalStandard),
    seller: text(data.sellerName), sellerContact: text(proposal.sellerContact), tariff: num(proposal.tariff),
    power: num(proposal.powerKwp), moduleQty: num(proposal.moduleQuantity), moduleBrand: text(proposal.moduleBrand), modulePower: num(proposal.modulePowerWp),
    generation: num(proposal.generationKwh), inverterBrand: text(proposal.inverterBrand), inverterQty: num(proposal.inverterQuantity || 1, 1),
    inverterPower: num(proposal.inverterPowerKw || (num(proposal.powerKwp) && num(proposal.inverterQuantity || 1) ? num(proposal.powerKwp) / num(proposal.inverterQuantity || 1) : 0)),
    roof: roofMarker(proposal.roofType), value: num(proposal.investment || data.value), monthlyConsumption, monthlyGeneration,
  };
}
function solarChanges(type, data) {
  const c = solarCommon(data); const n = proposalNumber(type, data); const changes = [];
  if (type === "IE") {
    changes.push(["G1",n,"text"],["G2",c.seller,"text"],["G3",c.sellerContact,"text"],["G5",c.tariff,"number"],["G6",c.client,"text"],["G7",c.address,"text"],["G8",c.city,"text"],["H8",c.standard,"text"],["G9",c.document,"text"],["G10",c.phone,"text"],
      ["F13",c.inverterBrand,"text"],["G13",c.inverterPower,"number"],["H13",c.inverterQty,"number"],["G16",c.roof.toUpperCase(),"text"],
      ["B19",c.moduleBrand,"text"],["B20",c.moduleQty,"number"],["B21",c.modulePower,"number"],["B22",c.power,"number"],["B23",c.generation,"number"],["B36",c.value,"number"]);
    [["H17","colonial"],["H18","fibrocimento"],["H19","carport"],["H20","metalico"]].forEach(([cell,key])=>changes.push([cell,c.roof===key?"X":"","text"]));
    for (let i=0;i<12;i+=1) { if (c.monthlyConsumption[i] != null) changes.push([`B${i+2}`,num(c.monthlyConsumption[i]),"number"]); if (c.monthlyGeneration[i] != null) changes.push([`C${i+2}`,num(c.monthlyGeneration[i]),"number"]); }
  } else {
    changes.push(["B1",n,"text"],["B2",c.seller,"text"],["B3",c.sellerContact,"text"],["B4",c.tariff,"number"],["B5",c.client,"text"],["B6",c.address,"text"],["B7",c.city,"text"],["C7",c.standard,"text"],["B8",c.document,"text"],["B9",c.phone,"text"],
      ["G2",c.inverterBrand,"text"],["H2",c.inverterPower,"number"],["I2",c.inverterQty,"number"],["H5",c.roof.toUpperCase(),"text"],
      ["B14",c.moduleBrand,"text"],["B15",c.moduleQty,"number"],["B16",c.modulePower,"number"],["B17",c.power,"number"],["B18",c.generation,"number"],["B20",c.value,"number"]);
    [["I6","colonial"],["I7","fibrocimento"],["I8","carport"],["I9","metalico"]].forEach(([cell,key])=>changes.push([cell,c.roof===key?"X":"","text"]));
    for (let i=0;i<12;i+=1) { if (c.monthlyConsumption[i] != null) changes.push([`L${i+2}`,num(c.monthlyConsumption[i]),"number"]); if (c.monthlyGeneration[i] != null) changes.push([`M${i+2}`,num(c.monthlyGeneration[i]),"number"]); }
  }
  return changes;
}
function mnChanges(data) {
  const p=data.proposal||{}; const client=text(data.clientName); const document=text(p.clientDocument||data.document); const address=text(p.installationAddress||data.address); const city=text(p.cityState||data.cityState); const phone=text(data.phone||p.clientContact);
  const serviceItems=Array.isArray(p.serviceItems)&&p.serviceItems.length?p.serviceItems:[{description:text(p.serviceDescription||p.notes||data.title||"SERVIÇO DE MANUTENÇÃO"),quantity:num(p.serviceQuantity,1),value:num(p.investment||data.value)}];
  const materialItems=Array.isArray(p.materialItems)&&p.materialItems.length?p.materialItems:[{description:text(p.materialDescription),quantity:num(p.materialQuantity,0),value:num(p.materialValue,0)}];
  const payment=text(p.paymentTerms); const distance=num(p.travelDistanceKm,0); const tolls=num(p.tolls,0);
  const entryPercent=num(p.paymentEntryPercent,50); const finalPercent=num(p.paymentFinalPercent,100-entryPercent);
  const changes=[];
  for (const prefix of ["C","P"]) { changes.push([`${prefix}5`,client,"text"],[`${prefix}6`,document,"text"],[`${prefix}7`,address,"text"],[`${prefix}8`,city,"text"],[`${prefix}9`,phone,"text"]); }
  for(let index=0;index<5;index+=1){const item=serviceItems[index]||{}; const row=14+index; changes.push([`O${row}`,text(item.description),"text"],[`X${row}`,num(item.quantity),"number"],[`Y${row}`,num(item.value),"number"]);}
  for(let index=0;index<7;index+=1){const item=materialItems[index]||{}; const row=23+index; changes.push([`O${row}`,num(item.quantity),"number"],[`R${row}`,text(item.description),"text"],[`Y${row}`,num(item.value),"number"]);}
  changes.push(["O32",distance,"number"],["O33",tolls,"number"],["Y33",tolls,"number"],["Q39",entryPercent,"number"],["Q40",finalPercent,"number"]);
  if (payment) changes.push(["U39",payment,"text"]);
  return changes;
}
function lssChanges(data) {
  const proposal = data.proposal || {};
  const insurance = proposal.insurance || {};
  const client = text(data.clientName);
  const document = text(proposal.clientDocument || data.document);
  const address = text(proposal.installationAddress || data.address);
  const city = text(proposal.cityState || data.cityState);
  const power = num(proposal.powerKwp);
  const modules = num(proposal.moduleQuantity);
  const inverter = [text(proposal.inverterBrand), num(proposal.inverterQuantity), num(proposal.inverterPowerKw)].filter(Boolean).join(" - ");
  const dateRange = [text(insurance.startDate), text(insurance.endDate)].filter(Boolean).join(" a ");
  return [
    ["C29", text(insurance.plan || "Seguro Fotovoltaico"), "text"],
    ["C30", text(insurance.provider), "text"],
    ["C31", text(insurance.coverage), "text"],
    ["C32", num(insurance.coverageValue), "number"],
    ["C33", num(insurance.monthlyPremium), "number"],
    ["C34", num(insurance.annualPremium), "number"],
    ["C35", text(insurance.deductible), "text"],
    ["C36", dateRange, "text"],
    ["C37", text(insurance.contact), "text"],
    ["C38", client, "text"],
    ["C39", document, "text"],
    ["C40", address, "text"],
    ["C41", city, "text"],
    ["C42", power, "number"],
    ["C43", modules, "number"],
    ["C44", inverter, "text"],
    ["C48", text(insurance.notes || proposal.notes), "text"],
  ];
}
function generateProposalWorkbook(type, data={}) {
  const normalized = String(type || "").toUpperCase();
  const template = TEMPLATE_FILES[normalized];
  if (!template) throw new Error("Tipo de proposta inválido. Use IE, IEP, IEV ou MN.");
  const templatePath = path.join(TEMPLATE_DIR, template);
  if (!fs.existsSync(templatePath)) throw new Error(`Template ${normalized} não encontrado.`);
  const entries = readZip(fs.readFileSync(templatePath));
  if (normalized === "MN") setCells(entries, "ORÇAMENTO", mnChanges(data));
  else if (normalized === "IEP") setCells(entries, "Planilha1", lssChanges(data));
  else setCells(entries, "Dados", solarChanges(normalized, data));
  enableFullRecalc(entries);
  const buffer = writeZip(entries);
  const cleanClient = text(data.clientName || "Cliente").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "Cliente";
  const cleanNumber = proposalNumber(normalized,data).replace(/[^a-zA-Z0-9_-]+/g,"-");
  return { buffer, filename: `${cleanNumber}-${cleanClient}.xlsx`, type: normalized };
}
module.exports = { generateProposalWorkbook, readZip, writeZip, findSheetPath, setCell };
