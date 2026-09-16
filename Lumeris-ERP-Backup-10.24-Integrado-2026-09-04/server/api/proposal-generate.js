"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { generateProposalWorkbook } = require("../services/proposal-generator");

function findLibreOffice() {
  const candidates = process.platform === "win32" ? [
    process.env.LIBREOFFICE_PATH,
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
    "C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe",
  ] : [process.env.LIBREOFFICE_PATH, "libreoffice", "soffice"];
  for (const candidate of candidates.filter(Boolean)) {
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 5000 });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return "";
}

function workbookToPdf(workbook) {
  const soffice = findLibreOffice();
  if (!soffice) throw new Error("Conversor PDF não está disponível no servidor. Configure LIBREOFFICE_PATH ou instale LibreOffice no ambiente de produção.");
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-proposal-"));
  try {
    const inputName = workbook.filename.replace(/[^a-zA-Z0-9._-]+/g, "-");
    const inputPath = path.join(tempDir, inputName);
    fs.writeFileSync(inputPath, workbook.buffer);
    const conversion = spawnSync(soffice, ["--headless", "--convert-to", "pdf", "--outdir", tempDir, inputPath], { encoding: "utf8", timeout: 60000 });
    if (conversion.error || conversion.status !== 0) throw new Error(`Falha ao converter proposta para PDF: ${conversion.stderr || conversion.error?.message || "erro desconhecido"}`);
    const pdfPath = path.join(tempDir, `${path.basename(inputName, path.extname(inputName))}.pdf`);
    if (!fs.existsSync(pdfPath)) throw new Error("O conversor não gerou o PDF esperado.");
    return { buffer: fs.readFileSync(pdfPath), filename: `${path.basename(workbook.filename, ".xlsx")}.pdf` };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

module.exports = async function proposalHandler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok:false, error:"method_not_allowed" });
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const result = generateProposalWorkbook(body.type, body);
    const wantsPdf = String(body.format || "").toLowerCase() === "pdf" && ["IEP", "MN"].includes(String(body.type || "").toUpperCase());
    if (wantsPdf) {
      const pdf = workbookToPdf(result);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(pdf.filename)}`);
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).send(pdf.buffer);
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
