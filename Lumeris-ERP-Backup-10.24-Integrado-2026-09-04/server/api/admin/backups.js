"use strict";
const { sendJson, getJsonBody } = require("../_lib/http");
const { listStateBackups, restoreStateBackup, createStateBackupNow } = require("../_lib/db");
const { publishRealtimeEventStandalone } = require("../../enterprise/realtime-bus");
function authorized(req){ const expected=String(process.env.ADMIN_TOKEN||"").trim(); if(!expected) return process.env.NODE_ENV!=="production"; return String(req.headers["x-admin-token"]||"")===expected; }
module.exports=async function(req,res){
  if(!authorized(req)) return sendJson(res,401,{ok:false,error:"admin_token_required"});
  if(req.method==="GET"){ const rows=await listStateBackups(Number(req.query?.limit||50)); return sendJson(res,200,{ok:true,backups:rows}); }
  if(req.method!=="POST") return sendJson(res,405,{ok:false,error:"method_not_allowed"});
  const body=getJsonBody(req); if(body.action==="backup.create"){ const b=await createStateBackupNow(); return sendJson(res,200,{ok:true,created:true,backup:b}); }
  if(body.action==="backup.restore"){ const result=await restoreStateBackup(body.id); await publishRealtimeEventStandalone({type:"state:changed",revision:result.revision,version:result.version,updatedAt:result.updatedAt,mutationId:`restore-${body.id}-${result.revision}`,scopes:["all"],actorName:"Administrador",view:"backup.restore",operationCount:1,restored:true}); return sendJson(res,200,{ok:true,committed:true,restored:true,...result}); }
  return sendJson(res,400,{ok:false,error:"invalid_action"});
};
