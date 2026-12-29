"use strict";
// Entrada no servidor da empresa (cPanel, Application Manager). Não há senha nem chave aqui: cada vendedor entra com a própria.
const path = require("path");
process.env.APP_DADOS = process.env.APP_DADOS || path.join(__dirname, "..", "app-vendedores-dados");
// semApp: usuários do ERP que não entram no app (o tv é o da televisão do escritório)
const { criarServidor } = require("./servidor/index");
criarServidor({ erpUrl: process.env.ERP_URL || "https://erp.lumeris.eco.br", https: true, semApp: ["tv"] }).listen(process.env.PORT || 8810, () => console.log("App de vendedores no ar."));
