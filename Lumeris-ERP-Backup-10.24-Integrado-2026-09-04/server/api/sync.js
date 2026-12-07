"use strict";

// Adaptador de compatibilidade. A implementacao oficial do endpoint /api/sync
// fica em server/index.js e usa o contrato/protocolo do state-store ativo.
// Manter uma segunda implementacao aqui criava divergencia de protocolo e de
// banco de dados (a versao antiga usava repository.js e protocolo 22).
const { app, initialize } = require("../index");
const { PROTOCOL_VERSION } = require("../core/state-store");

async function syncHandler(req, res) {
  await initialize();
  return app(req, res);
}

syncHandler.SYNC_PROTOCOL_VERSION = PROTOCOL_VERSION;
module.exports = syncHandler;
