"use strict";
const { sendJson, getJsonBody } = require("../_lib/http");
const repo = require("../../repository");
function authorized(req){ const expected=String(process.env.ADMIN_TOKEN||"").trim(); if(!expected) return process.env.NODE_ENV!=="production"; return String(req.headers["x-admin-token"]||"")===expected; }
module.exports=async function(req,res){
  if(!authorized(req)) return sendJson(res,401,{ok:false,error:"admin_token_required"});
  await repo.ensureRepositorySchema();
  if(req.method==="GET") return sendJson(res,200,{ok:true,backups:await repo.listBackups(req.query?.limit)});
  if(req.method!=="POST") return sendJson(res,405,{ok:false,error:"method_not_allowed"});
  const body=getJsonBody(req);
  if(body.action==="backup.create") return sendJson(res,200,{ok:true,created:true,backup:await repo.createBackup()});
  if(body.action==="backup.restore") {
    const result=await repo.restoreBackup(body.id,{actorId:req.auth?.sub,actorName:req.auth?.name});
    return sendJson(res,200,{ok:true,committed:true,restored:true,...result});
  }
  return sendJson(res,400,{ok:false,error:"invalid_action"});
};
