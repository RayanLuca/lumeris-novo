#!/usr/bin/env node
"use strict";
const { db, migrate } = require("../server/core/database");
(async()=>{
  try {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL nao definida. Cole a connection string do NOVO Neon na variavel DATABASE_URL.");
    console.log("Conectando ao novo PostgreSQL/Neon...");
    await db().query("select 1 as ok");
    console.log("OK - conexao PostgreSQL.");
    await migrate();
    console.log("OK - schema lumeris_realtime_v2 criado/verificado.");
    const r = await db().query("select revision from lumeris_realtime_v2.app_meta where id=1");
    console.log(`OK - banco pronto. Revisao atual: ${r.rows[0]?.revision ?? 0}`);
    console.log("Agora voce pode restaurar o backup e, somente depois de conferir os dados, usar esta DATABASE_URL no Render.");
    process.exit(0);
  } catch (e) {
    console.error("ERRO -", e.message);
    process.exit(1);
  }
})();
