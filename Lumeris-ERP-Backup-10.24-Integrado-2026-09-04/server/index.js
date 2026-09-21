"use strict";
const {app}=require("./app");
const {ensureSchema}=require("../api/_lib/db");
const store=require("./state-store");
const port=Number(process.env.PORT||8787);
async function start(){await ensureSchema();await store.initializeAdmin();app.listen(port,"0.0.0.0",()=>console.log(`Lumeris ERP v3 online na porta ${port}.`));}
if(require.main===module)start().catch(error=>{console.error(error);process.exit(1);});
module.exports={app,start};
