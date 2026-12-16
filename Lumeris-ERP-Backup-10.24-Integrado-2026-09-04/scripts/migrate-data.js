#!/usr/bin/env node
"use strict";

/**
 * Script de Migração de Dados - Lumeris ERP
 * Exporta dados de todas as entidades e oferece opções de destino
 */

const fs = require("fs");
const path = require("path");
const { readFileSync, writeFileSync, mkdirSync } = fs;

const dataPath = path.resolve(__dirname, "../server/data/realtime-store.json");
const auditLogPath = path.resolve(__dirname, "../server/data/audit-log.json");
const exportDir = path.resolve(__dirname, "../exports");

// Criar diretório de exportações
mkdirSync(exportDir, { recursive: true });

class DataMigrationManager {
  constructor() {
    this.data = this.loadData();
    this.timestamp = new Date().toISOString();
  }

  loadData() {
    try {
      // Verifica se arquivo existe
      if (!fs.existsSync(dataPath)) {
        console.log("⚠️  Arquivo de dados não encontrado. Usando estrutura vazia.");
        return {
          sync_state: {
            id: 1,
            revision: 0,
            version: "0:",
            updated_at: null,
            data: {},
          },
          sync_mutations: [],
          sync_state_backups: [],
          next_backup_id: 1,
        };
      }

      const rawData = readFileSync(dataPath, "utf8");
      return JSON.parse(rawData);
    } catch (error) {
      console.error("❌ Erro ao carregar dados:", error.message);
      process.exit(1);
    }
  }

  getAuditLog() {
    try {
      if (fs.existsSync(auditLogPath)) {
        return JSON.parse(readFileSync(auditLogPath, "utf8"));
      }
    } catch (error) {
      console.warn("⚠️  Não foi possível carregar audit log");
    }
    return [];
  }

  // Exporta em formato JSON puro (compatível com qualquer banco)
  exportAsJSON() {
    const exportData = {
      metadata: {
        exportDate: this.timestamp,
        applicationName: "Lumeris ERP Enterprise v5.0.0",
        revision: this.data.sync_state?.revision || 0,
        version: this.data.sync_state?.version || "0:",
      },
      entities: this.data.sync_state?.data || {},
      mutations: this.data.sync_mutations || [],
      backups: this.data.sync_state_backups || [],
      auditLog: this.getAuditLog(),
    };

    const filename = `lumeris-export-${Date.now()}.json`;
    const filepath = path.join(exportDir, filename);
    writeFileSync(filepath, JSON.stringify(exportData, null, 2));
    return { filepath, filename, size: fs.statSync(filepath).size };
  }

  // Exporta em formato SQL para PostgreSQL
  exportAsPostgresSQL() {
    const data = this.data.sync_state?.data || {};
    const lines = [];

    lines.push("-- Lumeris ERP Data Export to PostgreSQL");
    lines.push(`-- Generated: ${this.timestamp}\n`);
    lines.push("BEGIN TRANSACTION;\n");

    // Cria tabelas dinâmicas baseadas nas entidades
    for (const [entity, records] of Object.entries(data)) {
      lines.push(`-- Tabela: ${entity}`);
      lines.push(`DELETE FROM ${this.sanitizeTableName(entity)};`);

      if (Array.isArray(records) && records.length > 0) {
        const sample = records[0];
        const columns = Object.keys(sample);
        const columnDef = columns.map(col => this.sanitizeColumnName(col)).join(", ");
        lines.push(`-- Colunas: ${columnDef}`);

        records.forEach(record => {
          const values = columns.map(col => this.escapeValue(record[col])).join(", ");
          lines.push(`INSERT INTO ${this.sanitizeTableName(entity)} (${columnDef}) VALUES (${values});`);
        });
      }
      lines.push("");
    }

    lines.push("COMMIT;");
    const filename = `lumeris-export-${Date.now()}.sql`;
    const filepath = path.join(exportDir, filename);
    writeFileSync(filepath, lines.join("\n"));
    return { filepath, filename, size: fs.statSync(filepath).size };
  }

  // Exporta em formato CSV (para importação em Excel/Sheets)
  exportAsCSV() {
    const data = this.data.sync_state?.data || {};
    const files = {};

    for (const [entity, records] of Object.entries(data)) {
      if (!Array.isArray(records) || records.length === 0) continue;

      const headers = Object.keys(records[0]);
      const csvLines = [headers.join(",")];

      records.forEach(record => {
        const values = headers.map(header => {
          const val = record[header];
          if (val === null || val === undefined) return "";
          if (typeof val === "string") return `"${val.replace(/"/g, '""')}"`;
          return String(val);
        });
        csvLines.push(values.join(","));
      });

      const filename = `${entity}-${Date.now()}.csv`;
      const filepath = path.join(exportDir, filename);
      writeFileSync(filepath, csvLines.join("\n"));
      files[entity] = { filepath, filename, records: records.length };
    }

    return files;
  }

  // Analisa a integridade dos dados
  analyzeData() {
    const data = this.data.sync_state?.data || {};
    const analysis = {
      timestamp: this.timestamp,
      totalEntities: Object.keys(data).length,
      totalRecords: 0,
      entitiesBreakdown: {},
      stats: {
        mutations: this.data.sync_mutations?.length || 0,
        backups: this.data.sync_state_backups?.length || 0,
        auditEntries: this.getAuditLog().length,
      },
    };

    for (const [entity, records] of Object.entries(data)) {
      const count = Array.isArray(records) ? records.length : Object.keys(records).length;
      analysis.entitiesBreakdown[entity] = count;
      analysis.totalRecords += count;
    }

    return analysis;
  }

  // Utilitários
  sanitizeTableName(name) {
    return `"${name.toLowerCase()}"`;
  }

  sanitizeColumnName(name) {
    return `"${name.toLowerCase()}"`;
  }

  escapeValue(value) {
    if (value === null || value === undefined) return "NULL";
    if (typeof value === "boolean") return value ? "true" : "false";
    if (typeof value === "number") return String(value);
    return `'${String(value).replace(/'/g, "''")}'`;
  }
}

// Função principal
async function main() {
  console.log("\n🚀 MIGRADOR DE DADOS - Lumeris ERP Enterprise\n");
  console.log("================================\n");

  const manager = new DataMigrationManager();

  // Análise
  const analysis = manager.analyzeData();
  console.log("📊 ANÁLISE DE DADOS:");
  console.log(`   • Entidades: ${analysis.totalEntities}`);
  console.log(`   • Total de Registros: ${analysis.totalRecords}`);
  console.log(`   • Mutations: ${analysis.stats.mutations}`);
  console.log(`   • Backups: ${analysis.stats.backups}`);
  console.log(`   • Auditoria: ${analysis.stats.auditEntries}\n`);

  console.log("📋 BREAKDOWN POR ENTIDADE:");
  Object.entries(analysis.entitiesBreakdown).forEach(([entity, count]) => {
    console.log(`   • ${entity}: ${count} registros`);
  });
  console.log("");

  // Exportações
  console.log("💾 GERANDO EXPORTAÇÕES...\n");

  try {
    // JSON
    const jsonResult = manager.exportAsJSON();
    console.log(`✅ JSON Export`);
    console.log(`   Arquivo: ${jsonResult.filename}`);
    console.log(`   Tamanho: ${(jsonResult.size / 1024).toFixed(2)} KB\n`);

    // PostgreSQL SQL
    const sqlResult = manager.exportAsPostgresSQL();
    console.log(`✅ PostgreSQL SQL Export`);
    console.log(`   Arquivo: ${sqlResult.filename}`);
    console.log(`   Tamanho: ${(sqlResult.size / 1024).toFixed(2)} KB\n`);

    // CSV
    const csvResults = manager.exportAsCSV();
    console.log(`✅ CSV Exports (${Object.keys(csvResults).length} arquivos)`);
    Object.entries(csvResults).forEach(([entity, info]) => {
      console.log(`   • ${info.filename}: ${info.records} registros`);
    });
    console.log("");

    // Salva análise
    const analysisPath = path.join(exportDir, `analysis-${Date.now()}.json`);
    writeFileSync(analysisPath, JSON.stringify(analysis, null, 2));
    console.log(`✅ Análise Salva: ${path.basename(analysisPath)}\n`);

    console.log("================================");
    console.log(`📂 Arquivos em: ${exportDir}\n`);

    console.log("📖 PRÓXIMAS ETAPAS:");
    console.log("   1. Use o arquivo JSON para importar em qualquer plataforma");
    console.log("   2. Use o SQL para importar diretamente no PostgreSQL");
    console.log("   3. Use os CSVs para editar/validar os dados em Excel\n");

  } catch (error) {
    console.error("❌ Erro durante exportação:", error.message);
    process.exit(1);
  }
}

main().catch(console.error);
