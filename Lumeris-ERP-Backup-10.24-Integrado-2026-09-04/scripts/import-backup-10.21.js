#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const projectRoot = path.resolve(__dirname, "..");
const storePath = path.join(projectRoot, "server", "data", "realtime-store.json");
const sourcePath = path.resolve(process.argv[2] || path.join(projectRoot, "migration", "dados-completos-producao-10.21.json"));
const archivePath = path.join(projectRoot, "migration", "estado-anterior-v5.json");
const reportPath = path.join(projectRoot, "RELATORIO-MIGRACAO-BACKUP-10.21.md");

function fail(message) {
  console.error(`ERRO: ${message}`);
  process.exit(1);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`nao foi possivel ler ${file}: ${error.message}`);
  }
}

function entityCount(data) {
  return Object.fromEntries(Object.entries(data).map(([name, value]) => [
    name,
    Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.keys(value).length : value == null ? 0 : 1,
  ]));
}

if (!fs.existsSync(sourcePath)) fail(`backup nao encontrado: ${sourcePath}`);
if (!fs.existsSync(storePath)) fail(`armazenamento da aplicacao nao encontrado: ${storePath}`);

const source = readJson(sourcePath);
const currentStore = readJson(storePath);
if (!source.ok || !source.data || typeof source.data !== "object" || Array.isArray(source.data)) {
  fail("o arquivo informado nao possui o formato de backup Lumeris 10.21 esperado");
}
if (Number(source.protocolVersion) !== 10 || source.syncMode !== "atomic-record-patch") {
  fail("o protocolo do backup nao e compativel com o backend da versao 5");
}

fs.mkdirSync(path.dirname(archivePath), { recursive: true });
fs.writeFileSync(archivePath, JSON.stringify(currentStore, null, 2));

const now = new Date().toISOString();
const importedRevision = Number(source.revision || 0);
const importedVersion = String(source.version || `${importedRevision}:${source.updatedAt || now}`);
const oldBackups = Array.isArray(currentStore.sync_state_backups) ? currentStore.sync_state_backups : [];
const nextBackupId = Math.max(1, Number(currentStore.next_backup_id || 1));
const previousSnapshot = currentStore.sync_state?.data ? [{
  id: nextBackupId,
  created_at: now,
  revision: Number(currentStore.sync_state.revision || 0),
  version: String(currentStore.sync_state.version || "0:"),
  updated_at: currentStore.sync_state.updated_at || null,
  data: currentStore.sync_state.data,
}] : [];

const migratedStore = {
  sync_state: {
    id: 1,
    revision: importedRevision,
    version: importedVersion,
    updated_at: source.updatedAt || now,
    data: source.data,
  },
  sync_mutations: [],
  sync_state_backups: [...oldBackups, ...previousSnapshot].slice(-576),
  next_backup_id: nextBackupId + previousSnapshot.length,
};

const tempPath = `${storePath}.tmp`;
fs.writeFileSync(tempPath, JSON.stringify(migratedStore, null, 2));
JSON.parse(fs.readFileSync(tempPath, "utf8"));
fs.renameSync(tempPath, storePath);

const counts = entityCount(source.data);
const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
const digest = crypto.createHash("sha256").update(JSON.stringify(source.data)).digest("hex");
const rows = Object.entries(counts).map(([entity, count]) => `| ${entity} | ${count} |`).join("\n");
const report = `# Relatorio de migracao do backup 10.21\n\n` +
  `Migracao concluida em: ${now}\n\n` +
  `- Origem: \`${path.basename(sourcePath)}\`\n` +
  `- Destino: \`server/data/realtime-store.json\`\n` +
  `- Revisao importada: ${importedRevision}\n` +
  `- Versao importada: \`${importedVersion}\`\n` +
  `- Entidades: ${Object.keys(counts).length}\n` +
  `- Registros/valores contabilizados: ${total}\n` +
  `- SHA-256 dos dados: \`${digest}\`\n` +
  `- Estado anterior preservado em: \`migration/estado-anterior-v5.json\`\n\n` +
  `| Entidade | Quantidade |\n|---|---:|\n${rows}\n\n` +
  `## Importacao no PostgreSQL\n\n` +
  `O pacote ja inicia com os dados migrados quando STORAGE_MODE=local. Para gravar o mesmo estado no PostgreSQL, configure DATABASE_URL e execute \`npm run import-data\`.\n`;
fs.writeFileSync(reportPath, report);

console.log(`Migracao concluida: ${Object.keys(counts).length} entidades e ${total} registros/valores.`);
console.log(`Revisao ${importedRevision}; integridade ${digest}.`);
console.log(`Estado anterior preservado em ${archivePath}.`);
