"use strict";
const fs = require("fs");
const path = require("path");
const engine = require("../server/api/_lib/syncEngine");

const root = path.resolve(__dirname, "..");
const required = [
  "package.json",
  "server/index.js",
  "server/api/sync.js",
  "server/api/_lib/syncEngine.js",
  "public/legacy/app.js",
  "src/App.jsx",
];
let failed = false;
for (const rel of required) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) { console.error(`ERRO: arquivo ausente: ${rel}`); failed = true; }
}
const pkg = require(path.join(root, "package.json"));
if (pkg.version !== "11.0.0") { console.error(`ERRO: package version inesperada: ${pkg.version}`); failed = true; }
if (engine.SYNC_PROTOCOL_VERSION !== 16) { console.error(`ERRO: protocolo inesperado: ${engine.SYNC_PROTOCOL_VERSION}`); failed = true; }
const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
if (!app.includes("const SYNC_PROTOCOL_VERSION = 16;")) { console.error("ERRO: frontend nao esta no protocolo 16"); failed = true; }
if (!app.includes('headers.set("Authorization", `Bearer ${token}`)')) { console.error("ERRO: sync autenticado nao encontrado"); failed = true; }
const index = fs.readFileSync(path.join(root, "server/index.js"), "utf8");
if (!index.includes("syncEngine.SYNC_PROTOCOL_VERSION")) { console.error("ERRO: socket/health nao usam protocolo central"); failed = true; }

const production = process.env.NODE_ENV === "production";
if (production) {
  for (const key of ["DATABASE_URL", "AUTH_SECRET", "ADMIN_TOKEN"]) {
    if (!String(process.env[key] || "").trim()) { console.error(`ERRO: ${key} ausente em producao`); failed = true; }
  }
}
if (failed) process.exit(1);
console.log("PREFLIGHT OK");
console.log(`Lumeris ERP ${pkg.version} | protocolo ${engine.SYNC_PROTOCOL_VERSION}`);
if (!production) console.log("Aviso: variaveis de producao nao foram exigidas porque NODE_ENV != production.");
