"use strict";
// Entrada serverless da Vercel. Reutiliza a mesma API Express do ERP sem abrir porta/socket.
const { app, initialize } = require("../server/index");
module.exports = async function handler(req, res) {
  try {
    await initialize();
    return app(req, res);
  } catch (error) {
    console.error("Vercel initialization failed:", error);
    return res.status(503).json({ ok:false, error:"service_initialization_failed", message:String(error?.message||error) });
  }
};
