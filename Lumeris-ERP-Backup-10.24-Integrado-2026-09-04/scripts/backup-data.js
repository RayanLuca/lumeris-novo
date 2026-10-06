#!/usr/bin/env node
"use strict";

/**
 * Script de Backup de Dados - Lumeris ERP
 * Cria backup completo dos dados do sistema
 * teste
 */

const fs = require("fs");
const path = require("path");
const { readFileSync, writeFileSync, copyFileSync, mkdirSync } = fs;

const dataPath = path.resolve(__dirname, "../server/data/realtime-store.json");
const auditLogPath = path.resolve(__dirname, "../server/data/audit-log.json");
const backupDir = path.resolve(__dirname, "../backups");

// Criar diretório de backups
mkdirSync(backupDir, { recursive: true });

async function createBackup() {
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupSubDir = path.join(backupDir, `backup-${timestamp}`);
    mkdirSync(backupSubDir, { recursive: true });

    console.log("\n💾 CRIANDO BACKUP DE DADOS\n");
    console.log("================================\n");

    let fileCount = 0;

    // Backup de realtime-store.json
    if (fs.existsSync(dataPath)) {
      const backupFile = path.join(backupSubDir, "realtime-store.json");
      copyFileSync(dataPath, backupFile);
      const size = fs.statSync(backupFile).size;
      console.log(`✅ realtime-store.json`);
      console.log(`   Tamanho: ${(size / 1024 / 1024).toFixed(2)} MB`);
      fileCount++;
    } else {
      console.log(`⚠️  realtime-store.json não encontrado`);
    }

    // Backup de audit-log.json
    if (fs.existsSync(auditLogPath)) {
      const backupFile = path.join(backupSubDir, "audit-log.json");
      copyFileSync(auditLogPath, backupFile);
      const size = fs.statSync(backupFile).size;
      console.log(`✅ audit-log.json`);
      console.log(`   Tamanho: ${(size / 1024).toFixed(2)} KB`);
      fileCount++;
    } else {
      console.log(`⚠️  audit-log.json não encontrado`);
    }

    console.log("");

    // Criar arquivo de metadados
    const metadata = {
      backupDate: new Date().toISOString(),
      filesCount: fileCount,
      totalSize: 0,
      dataVersion: "",
    };

    // Calcular tamanho total
    const files = fs.readdirSync(backupSubDir);
    let totalSize = 0;
    files.forEach((file) => {
      totalSize += fs.statSync(path.join(backupSubDir, file)).size;
    });

    metadata.totalSize = totalSize;

    // Tentar obter versão dos dados
    try {
      const data = JSON.parse(readFileSync(dataPath, "utf8"));
      metadata.dataVersion = data.sync_state?.version || "desconhecido";
    } catch (e) {
      metadata.dataVersion = "erro ao ler";
    }

    writeFileSync(path.join(backupSubDir, "backup-metadata.json"), JSON.stringify(metadata, null, 2));

    console.log("📊 RESUMO DO BACKUP:");
    console.log(`   • Data: ${new Date(metadata.backupDate).toLocaleString("pt-BR")}`);
    console.log(`   • Arquivos: ${metadata.filesCount}`);
    console.log(`   • Tamanho Total: ${(metadata.totalSize / 1024 / 1024).toFixed(2)} MB`);
    console.log(`   • Versão dos Dados: ${metadata.dataVersion}`);
    console.log("");

    console.log("================================");
    console.log(`📂 Backup criado em:`);
    console.log(`   ${backupSubDir}\n`);

    // Criar arquivo de resumo com link para restauração
    const restoreScript = `# Restaurar Backup

Para restaurar este backup, execute:

\`\`\`bash
cp ${path.join(backupSubDir, "realtime-store.json")} ./server/data/realtime-store.json
cp ${path.join(backupSubDir, "audit-log.json")} ./server/data/audit-log.json
npm run dev
\`\`\`

Metadata:
${JSON.stringify(metadata, null, 2)}
`;

    writeFileSync(path.join(backupSubDir, "README.md"), restoreScript);

    console.log("✨ Backup concluído com sucesso!");
    console.log("📄 Para restaurar, veja: README.md no diretório do backup\n");

    return backupSubDir;
  } catch (error) {
    console.error("❌ Erro ao criar backup:", error.message);
    process.exit(1);
  }
}

createBackup().catch(console.error);
