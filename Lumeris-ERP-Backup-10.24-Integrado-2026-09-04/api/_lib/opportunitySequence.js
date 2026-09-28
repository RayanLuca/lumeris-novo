"use strict";

const OPPORTUNITY_SEQUENCE_START = 66;

function normalizeOpportunityNumber(value) {
  return String(value || "").trim().toLocaleUpperCase("pt-BR");
}

function formatOpportunityNumber(sequence, date = new Date().toISOString().slice(0, 10)) {
  const numericSequence = Number(sequence);
  if (!Number.isInteger(numericSequence) || numericSequence < 1) {
    throw new Error("Sequência de oportunidade inválida.");
  }
  const isoDate = /^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))
    ? String(date)
    : new Date().toISOString().slice(0, 10);
  return `OP-${String(numericSequence).padStart(4, "0")}-${isoDate.slice(5, 7)}-${isoDate.slice(2, 4)}`;
}

function findOpportunityNumberConflict(storedOpportunities, operations) {
  const storedById = new Map(
    (Array.isArray(storedOpportunities) ? storedOpportunities : [])
      .filter((item) => item?.id)
      .map((item) => [String(item.id), item])
  );
  const ownersByNumber = new Map();
  storedById.forEach((item, id) => {
    const number = normalizeOpportunityNumber(item.number || item.title);
    if (!number) return;
    if (!ownersByNumber.has(number)) ownersByNumber.set(number, new Set());
    ownersByNumber.get(number).add(id);
  });

  for (const operation of Array.isArray(operations) ? operations : []) {
    if (operation?.field !== "opportunities" || operation.type !== "upsert" || !operation.id) continue;
    const id = String(operation.id);
    const nextNumber = normalizeOpportunityNumber(operation.value?.number || operation.value?.title);
    if (!nextNumber) continue;
    const current = storedById.get(id);
    const currentNumber = normalizeOpportunityNumber(current?.number || current?.title);
    // Registros históricos que já possuíam o mesmo número continuam editáveis;
    // a validação bloqueia apenas uma nova atribuição ou troca para número alheio.
    if (current && currentNumber === nextNumber) continue;
    const owners = ownersByNumber.get(nextNumber) || new Set();
    const anotherOwner = [...owners].find((ownerId) => ownerId !== id);
    if (anotherOwner) return { number: nextNumber, existingOpportunityId: anotherOwner, opportunityId: id };
    if (!ownersByNumber.has(nextNumber)) ownersByNumber.set(nextNumber, new Set());
    ownersByNumber.get(nextNumber).add(id);
  }
  return null;
}

module.exports = {
  OPPORTUNITY_SEQUENCE_START,
  normalizeOpportunityNumber,
  formatOpportunityNumber,
  findOpportunityNumberConflict,
};
