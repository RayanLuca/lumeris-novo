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

 const api = Object.freeze({ daysApart, getPolicyStatus });
 root.LumerisLssInsurance = api;
 if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "undefined" ? this : globalThis);
