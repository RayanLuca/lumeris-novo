"use strict";

// Modo de templates oficiais (compatível com o fluxo antigo):
// o servidor NÃO reconstrói nem reserializa a planilha. Ele entrega uma cópia
// byte-a-byte do arquivo mestre escolhido. Isso preserva 100% do visual,
// fórmulas, imagens, mesclagens, áreas de impressão e configurações do Excel.
const fs = require("fs");
const path = require("path");

const TEMPLATE_DIR = path.resolve(__dirname, "..", "templates", "proposals");
const TYPE_ALIASES = Object.freeze({
  LE: "LE",
  IE: "LE",       // compatibilidade histórica
  LSS: "LSS",
  IEP: "LSS",     // compatibilidade histórica
  LMS: "LMS",
  LMN: "LMS",     // compatibilidade com versões recentes
  MN: "LMS",      // compatibilidade histórica
});
const TEMPLATE_FILES = Object.freeze({ LE: "LE.xlsx", LSS: "LSS.xlsx", LMS: "LMS.xlsx" });

function clean(value, fallback) {
  const out = String(value ?? "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return out || fallback;
}
function proposalCode(type, data) {
  const raw = String(data?.opportunityNumber || data?.proposalNumber || data?.title || "").trim();
  if (!raw) return type;
  return raw.toUpperCase().startsWith(type) ? clean(raw, type) : `${type}-${clean(raw, "PROPOSTA")}`;
}

function generateProposalWorkbook(type, data = {}) {
  const requested = String(type || "").trim().toUpperCase();
  const normalized = TYPE_ALIASES[requested];
  if (!normalized) throw new Error("Tipo de proposta inválido. Use LE, LSS ou LMS.");
  const templatePath = path.join(TEMPLATE_DIR, TEMPLATE_FILES[normalized]);
  if (!fs.existsSync(templatePath)) throw new Error(`Template ${normalized} não encontrado.`);

  // Importante: não usar ExcelJS/openpyxl/XML aqui. A cópia exata é deliberada.
  const buffer = fs.readFileSync(templatePath);
  const client = clean(data.clientName, "Cliente");
  return { buffer, filename: `${proposalCode(normalized, data)}-${client}.xlsx`, type: normalized };
}

module.exports = { generateProposalWorkbook, TEMPLATE_FILES, TYPE_ALIASES };
