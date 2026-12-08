"use strict";
const express = require("express");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);

const app = express();
const PORT = Number(process.env.PORT || 10000);
const SECRET = String(process.env.PROPOSAL_CONVERTER_KEY || "").trim();

app.get("/health", (_req, res) => res.json({ ok: true, service: "lumeris-proposal-converter" }));
app.post("/convert", express.raw({ type: "*/*", limit: "30mb" }), async (req, res) => {
  try {
    if (SECRET) {
      const auth = String(req.headers.authorization || "");
      if (auth !== `Bearer ${SECRET}`) return res.status(401).send("unauthorized");
    }
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).send("xlsx_required");
    const rawName = String(req.headers["x-proposal-filename"] || "proposta.xlsx");
    let filename = "proposta.xlsx";
    try { filename = decodeURIComponent(rawName); } catch (_) { filename = rawName; }
    filename = path.basename(filename).replace(/[^a-zA-Z0-9._-]+/g, "-") || "proposta.xlsx";
    if (!/\.xlsx$/i.test(filename)) filename += ".xlsx";

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "proposal-converter-"));
    const xlsxPath = path.join(tempDir, filename);
    try {
      fs.writeFileSync(xlsxPath, req.body);
      const soffice = process.env.LIBREOFFICE_BIN || "soffice";
      const profileDir = path.join(tempDir, "lo-profile");
      fs.mkdirSync(profileDir, { recursive: true });
      await execFileAsync(soffice, [
        "--headless", "--norestore", "--nodefault", "--nolockcheck",
        `-env:UserInstallation=${`file://${profileDir}`}`,
        "--convert-to", "pdf:calc_pdf_Export", "--outdir", tempDir, xlsxPath,
      ], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
      const pdfPath = path.join(tempDir, `${path.basename(filename, ".xlsx")}.pdf`);
      if (!fs.existsSync(pdfPath)) throw new Error("pdf_not_generated");
      const pdf = fs.readFileSync(pdfPath);
      if (pdf.length < 5 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("invalid_pdf_output");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Length", String(pdf.length));
      return res.status(200).send(pdf);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  } catch (error) {
    console.error("proposal conversion failed", error);
    return res.status(500).send(String(error?.message || "conversion_failed"));
  }
});

app.listen(PORT, "0.0.0.0", () => console.log(`proposal converter listening on ${PORT}`));
