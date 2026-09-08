"use strict";
const { generateProposalWorkbook } = require("../services/proposal-generator");
module.exports = async function proposalHandler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok:false, error:"method_not_allowed" });
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const result = generateProposalWorkbook(body.type, body);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(result.buffer);
  } catch (error) {
    console.error("Falha ao gerar proposta Excel:", error);
    return res.status(400).json({ ok:false, error:error.message || "proposal_generation_failed" });
  }
};
