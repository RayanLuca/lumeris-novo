"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/proposal-generate");

function fakeRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) { this.statusCode = code; return this; },
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
    json(value) { this.body = Buffer.from(JSON.stringify(value)); return this; },
    send(value) { this.body = Buffer.isBuffer(value) ? value : Buffer.from(String(value)); return this; },
  };
}

for (const type of ["IE", "IEP", "IEV", "MN"]) {
  test(`rota de proposta ${type} devolve XLSX`, async () => {
    const req = { method: "POST", body: { type, clientName: "CLIENTE TESTE", proposal: { serviceDescription: "SERVICO TESTE" } } };
    const res = fakeRes();
    await handler(req, res);
    assert.equal(res.statusCode, 200);
    assert.match(res.headers["content-type"], /spreadsheetml/);
    assert.ok(Buffer.isBuffer(res.body));
    assert.ok(res.body.length > 10000);
    assert.equal(res.body.readUInt32LE(0), 0x04034b50);
  });
}
