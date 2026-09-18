"use strict";
// API serverless oficial: Vercel Functions -> Neon/PostgreSQL.
// Nao abre porta nem WebSocket. A sincronizacao multiusuario usa /api/sync incremental.
const { app, initialize } = require("../server/index");
module.exports = async function handler(req, res) {
  try {
    await initialize();
    return app(req, res);
  } catch (error) {
    console.error("Vercel initialization failed:", { message:error?.message, code:error?.code });
    const message=String(error?.message||"");
    const errorCode = /DATABASE_URL|POSTGRES_URL/i.test(message) ? "database_not_configured" : "service_initialization_failed";
    return res.status(503).json({ ok:false, error:errorCode, message:errorCode==="database_not_configured" ? "Configure DATABASE_URL na Vercel com a connection string do Neon e faca Redeploy." : "Falha ao inicializar a API. Consulte os Function Logs da Vercel." });
  }
};
