"use strict";

const { generateProposalWorkbook } = require("../services/proposal-generator");
const { generateLevProposalPdf } = require("../services/proposal-pdf");
const { generateLmnProposalPdf, generateLssProposalPdf } = require("../services/proposal-pdf-lmn-lss");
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

module.exports = async function proposalHandler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok:false, error:"method_not_allowed" });
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const enrichedBody = await enrichProposalBody(req, body);
    const result = generateProposalWorkbook(enrichedBody.type, enrichedBody);
    const wantsPdf = String(body.output || body.format || "").toLowerCase() === "pdf";
    if (wantsPdf) {
      const pdf = result.type === "LE"
        ? await generateLevProposalPdf(enrichedBody)
        : result.type === "LMN"
          ? await generateLmnProposalPdf(enrichedBody)
          : await generateLssProposalPdf(enrichedBody);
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
