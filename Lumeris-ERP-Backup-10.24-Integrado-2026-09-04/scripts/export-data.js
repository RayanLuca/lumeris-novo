#!/usr/bin/env node
"use strict";

/**
 * Script para exportar todos os dados do backend da aplicação Lumeris
 * Gera um arquivo JSON com todos os dados
 */

const fs = require("fs");
const path = require("path");

async function exportAllData() {
  try {
    console.log("📦 Iniciando exportação de dados...\n");

    // Carrega dados do storage local
    const dataPath = path.resolve(__dirname, "../server/data/realtime-store.json");
    
    let store = {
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

    if (fs.existsSync(dataPath)) {
      try {
        store = JSON.parse(fs.readFileSync(dataPath, "utf8"));
      } catch (e) {
        console.warn("⚠️  Erro ao carregar realtime-store.json, usando estrutura vazia");
      }
    }
    
    // Carrega auditoria
    const auditLogPath = path.resolve(__dirname, "../server/data/audit-log.json");
    let auditLog = [];
    if (fs.existsSync(auditLogPath)) {
      try {
        auditLog = JSON.parse(fs.readFileSync(auditLogPath, "utf8"));
      } catch (e) {
        console.warn("⚠️  Não foi possível carregar audit-log.json");
      }
    }

    // Estrutura de exportação completa
    const exportData = {
      metadata: {
        exportDate: new Date().toISOString(),
        version: "5.0.0",
        applicationName: "Lumeris ERP Enterprise",
        dataVersion: store.sync_state?.version || "0:",
        revision: store.sync_state?.revision || 0,
      },
      syncState: {
        revision: store.sync_state?.revision || 0,
        version: store.sync_state?.version || "0:",
        updatedAt: store.sync_state?.updated_at,
        data: store.sync_state?.data || {},
      },
      mutations: {
        total: store.sync_mutations?.length || 0,
        items: store.sync_mutations || [],
      },
      backups: {
        total: store.sync_state_backups?.length || 0,
        items: store.sync_state_backups || [],
        nextBackupId: store.next_backup_id || 1,
      },
      auditLog: {
        total: auditLog.length,
        items: auditLog,
      },
    };

    // Verifica se há dados principais
    if (exportData.syncState.data && Object.keys(exportData.syncState.data).length > 0) {
      console.log("✅ Dados principais encontrados");
      console.log(`   - Entidades: ${Object.keys(exportData.syncState.data).length}`);
      
      Object.entries(exportData.syncState.data).forEach(([entity, data]) => {
        const count = Array.isArray(data) ? data.length : Object.keys(data).length;
        console.log(`   - ${entity}: ${count} registros`);
      });
    } else {
      console.log("⚠️  Nenhum dado principal encontrado");
    }

    console.log(`\n📝 Mutations gravadas: ${exportData.mutations.total}`);
    console.log(`💾 Backups: ${exportData.backups.total}`);
    console.log(`📋 Registros de auditoria: ${exportData.auditLog.total}\n`);

    // Salva exportação completa
    const exportPath = path.resolve(__dirname, `../exports/lumeris-data-export-${Date.now()}.json`);
    fs.mkdirSync(path.dirname(exportPath), { recursive: true });
    fs.writeFileSync(exportPath, JSON.stringify(exportData, null, 2));

    console.log(`✨ Exportação concluída com sucesso!`);
    console.log(`📂 Arquivo: ${exportPath}`);
    console.log(`📊 Tamanho: ${(fs.statSync(exportPath).size / 1024 / 1024).toFixed(2)} MB\n`);

    // Também salva estrutura resumida para facilitar análise
    const summaryPath = path.resolve(__dirname, `../exports/lumeris-data-summary-${Date.now()}.json`);
    const summary = {
      exportDate: exportData.metadata.exportDate,
      version: exportData.metadata.version,
      totalRecords: {
        syncState: exportData.syncState.data ? Object.keys(exportData.syncState.data).length : 0,
        mutations: exportData.mutations.total,
        auditLog: exportData.auditLog.total,
      },
      entityBreakdown: {},
    };

    if (exportData.syncState.data) {
      Object.entries(exportData.syncState.data).forEach(([entity, data]) => {
        summary.entityBreakdown[entity] = {
          count: Array.isArray(data) ? data.length : Object.keys(data).length,
          sample: Array.isArray(data) ? data.slice(0, 1) : Object.entries(data).slice(0, 1),
        };
      });
    }

    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
    console.log(`📄 Resumo: ${summaryPath}\n`);

    return exportData;
  } catch (error) {
    console.error("❌ Erro ao exportar dados:", error.message);
    process.exit(1);
  }
}

exportAllData();
