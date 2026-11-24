"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);
const { generateProposalWorkbook } = require("../services/proposal-generator");
const { generateLevProposalPdf } = require("../services/proposal-pdf");
const store = require("../core/state-store");
const { db } = require("../core/database");

async function enrichProposalBody(req, body) {
  const opportunityId = String(body?.opportunityId || "").trim();
  if (!opportunityId) return body;
  try {
    const actor = { actorId: String(req.auth?.sub || ""), actorRole: String(req.auth?.role || "") };
    const opportunity = await store.getOpportunityByIdForActor(opportunityId, actor);
    const crm = await store.getStateForActor(["crm"], actor.actorId, false, db(), actor.actorRole);
    const personId = String(opportunity?.personId || "");
    const people = Array.isArray(crm?.people) ? crm.people : [];
    const person = people.find((item) => String(item?.id || "") === personId) || {};
    const savedProposal = opportunity?.proposal && typeof opportunity.proposal === "object" ? opportunity.proposal : {};
    // O corpo atual do formulário permanece prioritário. O registro salvo é apenas
    // um fallback/validação para impedir que o template forneça qualquer identidade.
    const proposal = { ...savedProposal, ...(body.proposal || {}) };
    const clientName = String(body.clientName || proposal.clientName || person.name || "").trim();
    const document = String(body.document || proposal.clientDocument || person.document || "").trim();
    const phone = String(body.phone || proposal.clientPhone || opportunity.phone || person.phone || person.contact || "").trim();
    const address = String(body.address || proposal.clientAddress || proposal.installationAddress || opportunity.location?.address || "").trim();
    const cityState = String(body.cityState || proposal.clientCityState || proposal.cityState || proposal.city || "").trim();
    const sellerName = String(body.sellerName || proposal.sellerName || opportunity.owner || "").trim();
    return {
      ...body,
      opportunityNumber: String(body.opportunityNumber || opportunity.number || opportunity.title || "").trim(),
      title: String(body.title || opportunity.title || "").trim(),
      value: body.value ?? opportunity.value ?? proposal.investment ?? 0,
      clientName, document, phone, address, cityState, sellerName,
      proposal: { ...proposal, clientName, clientDocument: document, clientPhone: phone, clientAddress: address, clientCityState: cityState, sellerName },
    };
  } catch (error) {
    // Não bloqueia a geração quando o registro autoritativo não puder ser consultado;
    // o payload atual continua sendo usado e a identidade do template segue sendo
    // exclusivamente a informada pelo usuário.
    console.warn("Não foi possível enriquecer a proposta pelo opportunityId:", error?.message || error);
    return body;
  }
}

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
  const configuredLocalBinary = String(process.env.LIBREOFFICE_BIN || "").trim();
  const localBinaryAvailable = configuredLocalBinary && path.isAbsolute(configuredLocalBinary) && fs.existsSync(configuredLocalBinary);
  if (!localBinaryAvailable && String(process.env.PROPOSAL_CONVERTER_URL || "").trim()) {
    const pdf = await remoteWorkbookToPdf(buffer, filename);
    if (!Buffer.isBuffer(pdf) || pdf.length < 5 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("Conversor remoto não retornou um PDF válido.");
    }
    return pdf;
  }
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-proposal-"));
  const xlsxPath = path.join(tempDir, filename || "proposta.xlsx");
  try {
    fs.writeFileSync(xlsxPath, buffer);
    const soffice = process.env.LIBREOFFICE_BIN || "soffice";
    const profileDir = path.join(tempDir, "lo-profile");
    fs.mkdirSync(profileDir, { recursive: true });
    await execFileAsync(soffice, [
      "--headless", "--norestore", "--nodefault", "--nolockcheck",
      `-env:UserInstallation=${`file://${profileDir}`}`,
      "--convert-to", "pdf:calc_pdf_Export", "--outdir", tempDir, xlsxPath,
    ], { timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
    const pdfPath = path.join(tempDir, `${path.basename(xlsxPath, path.extname(xlsxPath))}.pdf`);
    if (!fs.existsSync(pdfPath)) throw new Error("O conversor não gerou o PDF da proposta.");
    const pdf = fs.readFileSync(pdfPath);
    if (pdf.length < 5 || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") {
      throw new Error("O conversor não retornou um arquivo PDF válido.");
    }
    return pdf;
  } catch (error) {
    const message = String(error?.message || error);
    if (/ENOENT|not found/i.test(message)) throw new Error("LibreOffice não está disponível. No GK2Cloud, publique usando o Dockerfile do projeto; em outros ambientes, instale o LibreOffice ou configure PROPOSAL_CONVERTER_URL.");
    throw error;
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

module.exports = async function proposalHandler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok:false, error:"method_not_allowed" });
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const enrichedBody = await enrichProposalBody(req, body);
    const result = generateProposalWorkbook(enrichedBody.type, enrichedBody);
    const wantsPdf = String(body.output || body.format || "").toLowerCase() === "pdf";
    if (wantsPdf) {
      // LE possui um template PDF oficial de 8 páginas. Usá-lo diretamente evita
      // a impressão de abas auxiliares e páginas em branco da pasta de trabalho.
      const pdf = result.type === "LE"
        ? await generateLevProposalPdf(enrichedBody)
        : await workbookToPdf(result.buffer, result.filename);
      const pdfName = result.filename.replace(/\.xlsx$/i, ".pdf");
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("X-Content-Type-Options", "nosniff");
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
    return res.status(400).json({ ok:false, error:error.code || error.message || "proposal_generation_failed", details:Array.isArray(error.details)?error.details:[] });
  }
};
