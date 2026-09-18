"use strict";
// Vercel serverless: React fica no CDN da Vercel e esta função executa a API Express,
// usando Neon/PostgreSQL como fonte autoritativa. Não abre porta nem Socket.IO.
const { app, initialize } = require("../server/index");

module.exports = async function handler(req, res) {
  try {
    if (!String(process.env.DATABASE_URL || process.env.POSTGRES_URL || "").trim()) {
      return res.status(503).json({ ok:false, error:"database_not_configured", message:"DATABASE_URL não configurada no ambiente deste deployment." });
    }
    if (!String(process.env.AUTH_SECRET || "").trim()) {
      return res.status(503).json({ ok:false, error:"auth_secret_not_configured", message:"AUTH_SECRET não configurado no ambiente deste deployment." });
    }
    await initialize();
    return app(req, res);
  } catch (error) {
    const requestId = `vercel-${Date.now().toString(36)}`;
    console.error(`[${requestId}] Vercel initialization failed`, { message:error?.message, code:error?.code, stack:error?.stack });
    return res.status(503).json({ ok:false, error:"service_initialization_failed", requestId, message:"Falha ao inicializar a API. Consulte os logs da Vercel usando o requestId." });
  }
};
