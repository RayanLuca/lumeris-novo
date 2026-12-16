"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const auth = require("../enterprise/auth");

test("token assinado preserva identidade e rejeita adulteracao", () => {
  const token = auth.issueToken({ id: "u1", username: "ana", name: "Ana", role: "usuario", sectors: ["financeiro"] });
  const decoded = auth.verifyToken(token);
  assert.equal(decoded.sub, "u1");
  assert.equal(decoded.username, "ana");
  assert.deepEqual(decoded.sectors, ["financeiro"]);
  assert.equal(auth.verifyToken(token.slice(0, -1) + (token.endsWith("a") ? "b" : "a")), null);
});
