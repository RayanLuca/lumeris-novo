"use strict";
const { sendJson } = require("../_lib/http");
const { listAudit } = require("../../enterprise/audit");
module.exports=async function(req,res){ if(req.method!=="GET") return sendJson(res,405,{ok:false,error:"method_not_allowed"}); const rows=await listAudit({limit:req.query?.limit,actor:req.query?.actor,view:req.query?.view}); return sendJson(res,200,{ok:true,count:rows.length,events:rows}); };
