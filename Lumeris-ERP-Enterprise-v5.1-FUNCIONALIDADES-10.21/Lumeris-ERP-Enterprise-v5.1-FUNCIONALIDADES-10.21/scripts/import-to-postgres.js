#!/usr/bin/env node
"use strict";

/**
 * Script para importar dados do realtime-store.json para PostgreSQL
 * Isto popula o banco de dados do backend com os dados já exportados
 */

const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

// Configuração do banco
const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ||
    "postgresql://lumeris:lumeris_local_change_me@localhost:5432/lumeris",
});

async function importData() {
  const client = await pool.connect();

  try {
    console.log("📥 Importando dados do realtime-store.json para PostgreSQL...\n");

    // Ler arquivo de dados
    const dataPath = path.resolve(__dirname, "../server/data/realtime-store.json");
    if (!fs.existsSync(dataPath)) {
      console.error("❌ Arquivo não encontrado:", dataPath);
      process.exit(1);
    }

    const store = JSON.parse(fs.readFileSync(dataPath, "utf8"));
    const data = store.sync_state?.data || {};
    const revision = store.sync_state?.revision || 0;
    const version = store.sync_state?.version || "0:";
    const updatedAt = store.sync_state?.updated_at || new Date().toISOString();

    console.log(`✅ Dados carregados do arquivo`);
    console.log(`   Revisão: ${revision}`);
    console.log(`   Versão: ${version}`);
    console.log(`   Atualizado: ${updatedAt}\n`);

    // Iniciar transação
    await client.query("BEGIN");

    // Criar tabela sync_state se não existir
    const createTableSQL = `
      CREATE TABLE IF NOT EXISTS sync_state (
        id SERIAL PRIMARY KEY,
        revision INTEGER DEFAULT 0,
        version TEXT DEFAULT '0:',
        updated_at TIMESTAMP,
        data JSONB DEFAULT '{}'
      );
    `;

    await client.query(createTableSQL);
    console.log("✅ Tabela sync_state verificada/criada");

    // Limpar tabela sync_state (se existir)
    try {
      await client.query("DELETE FROM sync_state WHERE id = 1");
    } catch (e) {
      // Tabela pode não existir, é ok
      console.warn("⚠️  Não foi possível limpar sync_state (pode não existir)");
    }

    // Inserir dados na tabela sync_state
    const insertSyncState = `
      INSERT INTO sync_state (id, revision, version, updated_at, data)
      VALUES (1, $1, $2, $3, $4)
      ON CONFLICT (id) DO UPDATE SET 
        revision = $1, 
        version = $2, 
        updated_at = $3, 
        data = $4
    `;

    await client.query(insertSyncState, [revision, version, updatedAt, JSON.stringify(data)]);

    console.log("✅ Dados do sync_state inseridos com sucesso");

    // Mostrar resumo dos dados importados
    console.log("\n📊 Resumo dos dados importados:");
    Object.entries(data).forEach(([entity, records]) => {
      const count = Array.isArray(records) ? records.length : Object.keys(records).length;
      if (count > 0) {
        console.log(`   ✅ ${entity}: ${count} registros`);
      }
    });

    // Commit da transação
    await client.query("COMMIT");

    console.log("\n✨ Importação concluída com sucesso!");
    console.log("🎉 Os dados estão prontos para usar no frontend!\n");

  } catch (error) {
    await client.query("ROLLBACK");
    console.error("❌ Erro ao importar dados:", error.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

// Executar
importData().catch(console.error);
