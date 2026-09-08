"use strict";
const repo = require("../repository");
const SYNC_PROTOCOL_VERSION = 19;

module.exports = async function syncHandler(req,res) {
  await repo.ensureRepositorySchema();
  if (req.method === "GET") {
    const meta = await repo.getMeta();
    const maintenanceState = await repo.getState(["maintenance"]);
    const maintenance = maintenanceState.maintenance || { enabled:false, message:"", startedAt:"", startedBy:"" };
    const knownRevision = Number(req.query?.knownRevision ?? -1);
    if (knownRevision >= 0 && knownRevision === meta.revision) {
      return res.json({ ok:true, notModified:true, ...meta, maintenance, protocolVersion:SYNC_PROTOCOL_VERSION });
    }
    if (String(req.query?.maintenance || "") === "1") {
      return res.json({ ok:true, ...meta, maintenance, protocolVersion:SYNC_PROTOCOL_VERSION });
    }
    if (knownRevision >= 0 && String(req.query?.partial || "") === "fields-v1") {
      const fields = await repo.fieldsChangedSince(knownRevision);
      if (Array.isArray(fields) && fields.length) {
        const data = await repo.getState(fields);
        return res.json({ ok:true, initialized:true, partial:"fields-v1", changedFields:fields, ...meta, maintenance, data, protocolVersion:SYNC_PROTOCOL_VERSION });
      }
    }
    const data = await repo.getState();
    return res.json({ ok:true, initialized:meta.revision>0, ...meta, maintenance, data, protocolVersion:SYNC_PROTOCOL_VERSION });
  }
  if (req.method !== "POST") return res.status(405).json({ok:false,error:"method_not_allowed"});
  const body = typeof req.body === "string" ? (()=>{try{return JSON.parse(req.body)}catch{return {}}})() : (req.body||{});
  const clientProtocolVersion = Number(body.protocolVersion || 0);
  const supportsLegacyFrontend = clientProtocolVersion === 10;
  if (clientProtocolVersion !== SYNC_PROTOCOL_VERSION && !supportsLegacyFrontend) {
    return res.status(409).json({ok:false,error:"client_update_required",protocolVersion:SYNC_PROTOCOL_VERSION});
  }
  if (body.action === "sync.bootstrap") {
    const result = await repo.bootstrapState(body.data || {}, body);
    return res.json({ ...result, protocolVersion:SYNC_PROTOCOL_VERSION });
  }
  if (body.action === "sync.merge") {
    if (!body.mutationId || !body.data || typeof body.data !== "object") return res.status(400).json({ok:false,error:"invalid_mutation"});
    const result = await repo.applyScopedMerge(body);
    return res.json({ ...result, protocolVersion:SYNC_PROTOCOL_VERSION });
  }
  if (body.action !== "sync.patch") return res.status(400).json({ok:false,error:"unsupported_action"});
  if (!body.mutationId || !Array.isArray(body.operations)) return res.status(400).json({ok:false,error:"invalid_mutation"});
  const result = await repo.applyMutation(body);
  return res.json({ ...result, protocolVersion:SYNC_PROTOCOL_VERSION });
};
module.exports.SYNC_PROTOCOL_VERSION = SYNC_PROTOCOL_VERSION;
