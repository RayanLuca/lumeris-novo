"use strict";
// Entrada do Passenger/LiteSpeed (cPanel/GK2). Rodando direto com
// `node server/index.js` (npm start) este arquivo não é usado.
process.chdir(__dirname);
const { app, initialize } = require("./server/index.js");
const PORT = Number(process.env.PORT || 8787);
initialize()
  .then(() => {
    require("./server/v2/api/fiscal").iniciarBuscaAutomatica();
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Lumeris ERP unificado online na porta ${PORT} (Passenger).`);
    });
  })
  .catch((e) => {
    console.error("Falha ao iniciar:", e.message);
    process.exit(1);
  });
