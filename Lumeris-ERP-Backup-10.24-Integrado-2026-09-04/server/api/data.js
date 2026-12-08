"use strict";
const express = require("express");
const router = express.Router();
const repo = require("../repository");

const routes = {
  people:"people", stock:"stockItems", transactions:"transactions", sales:"sales", opportunities:"opportunities",
  users:"users", projects:"projects", invoices:"invoices", protocols:"protocols", pipelines:"crmPipelines"
};
router.get("/data", async (_req,res,next)=>{ try { await repo.ensureRepositorySchema(); const [data,meta]=await Promise.all([repo.getState(),repo.getMeta()]); res.json({ok:true,data,...meta}); } catch(e){next(e);} });
for (const [route,field] of Object.entries(routes)) {
  router.get(`/data/${route}`, async (_req,res,next)=>{ try { await repo.ensureRepositorySchema(); const data=await repo.getState([field]); res.json({ok:true,[field]:data[field]||[]}); } catch(e){next(e);} });
}
module.exports = router;
