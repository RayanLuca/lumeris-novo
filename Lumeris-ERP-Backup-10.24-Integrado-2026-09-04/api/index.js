"use strict";
const {app}=require("../server/app");
const {ensureSchema}=require("./_lib/db");
const store=require("../server/state-store");
let ready;
module.exports=async function handler(req,res){try{if(!ready)ready=(async()=>{await ensureSchema();await store.initializeData();await store.initializeAdmin();})();await ready;return app(req,res);}catch(error){ready=null;console.error(error);return res.status(503).json({ok:false,error:"service_initialization_failed"});}};
