(function (root) {
 "use strict";

 function dateTimestamp(value) {
  const date = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) return null;
  return timestamp;
 }

 function daysApart(fromDate, toDate) {
  const from = dateTimestamp(fromDate);
  const to = dateTimestamp(toDate);
  if (from === null || to === null) return null;
  return Math.round((to - from) / 86400000);
 }

 function getPolicyStatus(policy, today) {
  if (policy?.cancelledAt) return { key: "cancelled", label: "Cancelada", days: null };
  const startDate = String(policy?.startDate || "");
  const endDate = String(policy?.endDate || "");
  if (dateTimestamp(today) === null || dateTimestamp(startDate) === null || dateTimestamp(endDate) === null) {
   return { key: "incomplete", label: "Vigência incompleta", days: null };
  }
  if (today < startDate) return { key: "scheduled", label: "Aguardando início", days: daysApart(today, startDate) };
  if (today > endDate) return { key: "expired", label: "Vencida", days: null };
  const days = daysApart(today, endDate);
  if (days <= 30) return { key: "expiring", label: days === 0 ? "Vence hoje" : `Vence em ${days} dia${days === 1 ? "" : "s"}`, days };
  return { key: "active", label: "Ativa", days };
 }

 function normalizedText(value) {
  return String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
 }

 function cellText(value) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : "";
  if (typeof value === "number") return String(value);
  return String(value).trim();
 }

 function dateCell(value) {
  if (value === null || value === undefined || value === "") return { value: "", error: "" };
  if (value instanceof Date) {
   if (!Number.isFinite(value.getTime())) return { value: "", error: "data inválida" };
   const date = new Date(value.getTime());
   return { value: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`, error: "" };
  }
  if (typeof value === "number") {
   if (!Number.isFinite(value) || value <= 0) return { value: "", error: "data inválida" };
   const date = new Date(Date.UTC(1899, 11, 30) + Math.round(value) * 86400000);
   return { value: date.toISOString().slice(0, 10), error: "" };
  }
  const text = String(value).trim();
  if (!text) return { value: "", error: "" };
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) {
   const date = `${match[1]}-${String(match[2]).padStart(2, "0")}-${String(match[3]).padStart(2, "0")}`;
   return dateTimestamp(date) === null ? { value: "", error: "data inválida" } : { value: date, error: "" };
  }
  match = text.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{2,4})$/);
  if (match) {
   const year = Number(match[3]) < 100 ? 2000 + Number(match[3]) : Number(match[3]);
   const date = `${year}-${String(match[2]).padStart(2, "0")}-${String(match[1]).padStart(2, "0")}`;
   return dateTimestamp(date) === null ? { value: "", error: "data inválida" } : { value: date, error: "" };
  }
  return { value: "", error: "data inválida" };
 }

 function moneyCell(value) {
  if (value === null || value === undefined || value === "") return { value: null, error: "" };
  if (typeof value === "number") return Number.isFinite(value) ? { value, error: "" } : { value: null, error: "valor inválido" };
  const text = String(value).trim();
  if (!text) return { value: null, error: "" };
  let normalized = text.replace(/[^\d,.-]/g, "");
  if (!normalized || !/\d/.test(normalized)) return { value: null, error: "valor inválido" };
  if (normalized.includes(",") && normalized.includes(".")) {
   normalized = normalized.lastIndexOf(",") > normalized.lastIndexOf(".")
    ? normalized.replace(/\./g, "").replace(",", ".")
    : normalized.replace(/,/g, "");
  } else if (normalized.includes(",")) {
   normalized = normalized.replace(/\./g, "").replace(",", ".");
  }
  const number = Number(normalized);
  return Number.isFinite(number) ? { value: number, error: "" } : { value: null, error: "valor inválido" };
 }

 const HEADER_ALIASES = Object.freeze({
  serviceOrder: ["nos", "nros", "noos", "ndaos", "numeros", "numeroos", "nordemdeservico", "ordemdeservico", "ordemservico", "numerodaos"],
  personName: ["cliente", "clientesegurado", "segurado", "nomecliente", "clientenome", "customer"],
  policyNumber: ["napolice", "ndapolice", "ndaapolice", "noapolice", "nroapolice", "nrodaapolice", "numerodaapolice", "numeroapolice", "apolice", "apoliceno", "apolicen", "numeroapolicecontrato"],
  city: ["cidade", "municipio"],
  insurer: ["seguradora"],
  startDate: ["datainicio", "iniciovigencia", "vigenciainicio"],
  endDate: ["datavenc", "datavencimento", "fimvigencia", "vencimento", "datafim"],
  brokerage: ["corretora"],
  insuranceValueOld: ["valordoseguroold", "seguroold"],
  insuranceValueNew: ["valordoseguronew", "seguronew"],
  saleValue: ["valorvenda", "venda"],
  profitValue: ["lucro", "valorlucro"],
  spreadsheetNotes: ["obs", "observacao", "observacoes"],
 });

 function findHeaderRow(rows) {
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
   const headers = (Array.isArray(rows[rowIndex]) ? rows[rowIndex] : []).map((value) => normalizedText(cellText(value)));
   const indexes = {};
   Object.entries(HEADER_ALIASES).forEach(([field, aliases]) => {
    indexes[field] = headers.findIndex((header) => aliases.includes(header));
   });
   if (indexes.personName >= 0 && (indexes.policyNumber >= 0 || indexes.serviceOrder >= 0)) return { rowIndex, indexes };
  }
  throw new Error("Não encontrei os cabeçalhos da aba Seguros. Confira se a planilha contém as colunas Cliente e Nº OS ou Nº Apólice.");
 }

 function parseInsuranceRows(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error("A aba Seguros está vazia.");
  const { rowIndex, indexes } = findHeaderRow(rows);
  const records = [];
  const issues = [];
  let nonEmptyRows = 0;
  for (let index = rowIndex + 1; index < rows.length; index += 1) {
   const row = Array.isArray(rows[index]) ? rows[index] : [];
   if (!row.some((cell) => cellText(cell) !== "")) continue;
   nonEmptyRows += 1;
   const get = (field) => indexes[field] >= 0 ? row[indexes[field]] : "";
   const personName = cellText(get("personName"));
   const serviceOrder = cellText(get("serviceOrder"));
   const policyNumber = cellText(get("policyNumber"));
   const errors = [];
   if (!personName) errors.push("cliente/segurado não informado");
   if (!serviceOrder && !policyNumber) errors.push("Nº OS e Nº Apólice não informados");
   const startDate = dateCell(get("startDate"));
   const endDate = dateCell(get("endDate"));
   if (startDate.error && get("startDate") !== "") errors.push("data de início inválida");
   if (endDate.error && get("endDate") !== "") errors.push("data de vencimento inválida");
   const amounts = {};
   ["insuranceValueOld", "insuranceValueNew", "saleValue", "profitValue"].forEach((field) => {
    const parsed = moneyCell(get(field));
    amounts[field] = parsed.value;
    if (parsed.error) errors.push(`${field} inválido`);
   });
   if (errors.length) {
    issues.push(`Linha ${index + 1}: ${errors.join(", ")}`);
    continue;
   }
   records.push({
    personName,
    serviceOrder,
    policyNumber,
    city: cellText(get("city")),
    insurer: cellText(get("insurer")),
    startDate: startDate.value,
    endDate: endDate.value,
    brokerage: cellText(get("brokerage")),
    ...amounts,
    spreadsheetNotes: cellText(get("spreadsheetNotes")),
   });
  }
  return { records, nonEmptyRows, ignoredRows: issues.length, issues };
 }

 function mergeImportedPolicies(existingPolicies, importedPolicies, people, createId, now) {
  const policies = Array.isArray(existingPolicies) ? existingPolicies.map((policy) => ({ ...policy })) : [];
  const timestamp = now || new Date().toISOString();
  const idFactory = createId || (() => root.crypto?.randomUUID?.() || `lss-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  let added = 0;
  let updated = 0;
  const getName = (policy) => normalizedText(policy.personName || "");
  const getNumber = (policy) => normalizedText(policy.policyNumber || "");
  const getOrder = (policy) => normalizedText(policy.serviceOrder || "");

  importedPolicies.forEach((record) => {
   const name = normalizedText(record.personName);
   const number = normalizedText(record.policyNumber);
   const order = normalizedText(record.serviceOrder);
   let matchIndex = -1;
   if (order) {
    matchIndex = policies.findIndex((policy) => getName(policy) === name && getOrder(policy) === order && (!number || !getNumber(policy) || getNumber(policy) === number));
    if (matchIndex < 0 && number) {
     const legacyMatches = policies.reduce((matches, policy, index) => {
      if (getName(policy) === name && getNumber(policy) === number && !getOrder(policy)) matches.push(index);
      return matches;
     }, []);
     if (legacyMatches.length === 1) matchIndex = legacyMatches[0];
    }
   } else if (number) {
    const matches = policies.reduce((found, policy, index) => {
     if (getName(policy) === name && getNumber(policy) === number && !getOrder(policy)) found.push(index);
     return found;
    }, []);
    if (matches.length === 1) matchIndex = matches[0];
   }

   const peopleMatches = (Array.isArray(people) ? people : []).filter((person) => normalizedText(person?.name) === name);
   const linkedPersonId = peopleMatches.length === 1 ? String(peopleMatches[0].id || "") : "";
   const fields = ["personName", "serviceOrder", "policyNumber", "city", "insurer", "startDate", "endDate", "brokerage", "insuranceValueOld", "insuranceValueNew", "saleValue", "profitValue", "spreadsheetNotes"];
   if (matchIndex >= 0) {
    const previous = policies[matchIndex];
    const updates = {};
    fields.forEach((field) => {
     const value = record[field];
     if (value !== "" && value !== null && value !== undefined) updates[field] = value;
    });
    policies[matchIndex] = { ...previous, ...updates, personId: linkedPersonId || previous.personId || "", updatedAt: timestamp };
    updated += 1;
   } else {
    const policy = {
     id: idFactory(),
     personId: linkedPersonId,
     personName: record.personName,
     projectId: "",
     projectName: "",
     opportunityId: "",
     opportunityNumber: "",
     insurer: record.insurer || "",
     policyNumber: record.policyNumber || "",
     serviceOrder: record.serviceOrder || "",
     city: record.city || "",
     brokerage: record.brokerage || "",
     premiumAmount: null,
     insuranceValueOld: record.insuranceValueOld,
     insuranceValueNew: record.insuranceValueNew,
     saleValue: record.saleValue,
     profitValue: record.profitValue,
     startDate: record.startDate || "",
     endDate: record.endDate || "",
     contact: "",
     notes: "",
     spreadsheetNotes: record.spreadsheetNotes || "",
     cancelledAt: "",
     cancellationReason: "",
     createdAt: timestamp,
     updatedAt: timestamp,
    };
    policies.push(policy);
    added += 1;
   }
  });
  return { policies, added, updated };
 }

 const api = Object.freeze({ daysApart, getPolicyStatus, parseInsuranceRows, mergeImportedPolicies });
 root.LumerisLssInsurance = api;
 if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "undefined" ? this : globalThis);
