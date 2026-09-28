"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);
const { generateProposalWorkbook } = require("../services/proposal-generator");

async function remoteWorkbookToPdf(buffer, filename) {
  const base = String(process.env.PROPOSAL_CONVERTER_URL || "").trim().replace(/\/+$/, "");
  if (!base) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    const headers = {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "X-Proposal-Filename": encodeURIComponent(filename || "proposta.xlsx"),
    };
    const key = String(process.env.PROPOSAL_CONVERTER_KEY || "").trim();
    if (key) headers.Authorization = `Bearer ${key}`;
    const response = await fetch(`${base}/convert`, { method: "POST", headers, body: buffer, signal: controller.signal });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Conversor remoto respondeu ${response.status}${detail ? `: ${detail.slice(0, 240)}` : ""}`);
    }
    const contentType = String(response.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("pdf")) throw new Error("Conversor remoto não retornou um PDF.");
    return Buffer.from(await response.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

async function workbookToPdf(buffer, filename) {
  if (String(process.env.PROPOSAL_CONVERTER_URL || "").trim()) {
    return remoteWorkbookToPdf(buffer, filename);
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-proposal-"));
  const xlsxPath = path.join(tempDir, filename || "proposta.xlsx");
  try {
    fs.writeFileSync(xlsxPath, buffer);
    const soffice = process.env.LIBREOFFICE_BIN || "soffice";
    await execFileAsync(soffice, ["--headless", "--convert-to", "pdf", "--outdir", tempDir, xlsxPath], { timeout: 120000 });
    const pdfPath = path.join(tempDir, `${path.basename(xlsxPath, path.extname(xlsxPath))}.pdf`);
    if (!fs.existsSync(pdfPath)) throw new Error("O conversor não gerou o PDF da proposta.");
    return fs.readFileSync(pdfPath);
  } catch (error) {
    const message = String(error?.message || error);
    if (/ENOENT|not found/i.test(message)) throw new Error("Conversor PDF não disponível. Configure PROPOSAL_CONVERTER_URL na Vercel ou use um servidor com LibreOffice.");
    throw error;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

module.exports = async function proposalHandler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok:false, error:"method_not_allowed" });
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const result = generateProposalWorkbook(body.type, body);
    const wantsPdf = String(body.output || body.format || "").toLowerCase() === "pdf";
    if (wantsPdf) {
      const pdf = await workbookToPdf(result.buffer, result.filename);
      const pdfName = result.filename.replace(/\.xlsx$/i, ".pdf");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(pdfName)}`);
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).send(pdf);
    }
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(result.buffer);
  } catch (error) {
    console.error("Falha ao gerar proposta:", error);
    return res.status(400).json({ ok:false, error:error.message || "proposal_generation_failed" });
  }
};
