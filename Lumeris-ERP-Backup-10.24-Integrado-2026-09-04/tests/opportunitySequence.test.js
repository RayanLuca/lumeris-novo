"use strict";

const assert = require("node:assert/strict");
const {
  OPPORTUNITY_SEQUENCE_START,
  formatOpportunityNumber,
  findOpportunityNumberConflict,
} = require("../api/_lib/opportunitySequence");

assert.equal(OPPORTUNITY_SEQUENCE_START, 66);
assert.equal(formatOpportunityNumber(66, "2026-09-25"), "OP-0066-09-26");
assert.equal(formatOpportunityNumber(12345, "2026-01-02"), "OP-12345-01-26");

const stored = [
  { id: "older-64-a", number: "OP-0064-09-26" },
  { id: "older-64-b", number: "OP-0064-09-26" },
  { id: "existing-66", number: "OP-0066-09-26" },
];

assert.equal(findOpportunityNumberConflict(stored, [{
  field: "opportunities",
  type: "upsert",
  id: "older-64-a",
  value: { number: "OP-0064-09-26" },
}]), null, "registro histórico duplicado permanece editável sem trocar o número");

assert.deepEqual(findOpportunityNumberConflict(stored, [{
  field: "opportunities",
  type: "upsert",
  id: "new-66",
  value: { number: "OP-0066-09-26" },
}]), {
  number: "OP-0066-09-26",
  existingOpportunityId: "existing-66",
  opportunityId: "new-66",
});

assert.deepEqual(findOpportunityNumberConflict([], [
  { field: "opportunities", type: "upsert", id: "first", value: { number: "OP-0067-09-26" } },
  { field: "opportunities", type: "upsert", id: "second", value: { number: "OP-0067-09-26" } },
]), {
  number: "OP-0067-09-26",
  existingOpportunityId: "first",
  opportunityId: "second",
});

console.log("opportunitySequence: reserva inicial e bloqueio de duplicidade validados");
