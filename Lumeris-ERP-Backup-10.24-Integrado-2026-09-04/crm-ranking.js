"use strict";

(function exposeCrmRanking(root, factory) {
 const api = factory();
 if (typeof module === "object" && module.exports) module.exports = api;
 if (root) root.LumerisCrmRanking = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function createCrmRankingApi() {
 const RECORD_TYPE = "crm_won_sale";
 const SOURCE = "crm";
 const STATUS_ACTIVE = "active";
 const STATUS_CANCELLED = "cancelled";

 function automaticEntryId(opportunityId) {
  const cleanId = String(opportunityId || "").trim();
  if (!cleanId) throw new Error("Oportunidade sem identificador para vincular ao ranking.");
  return `crm-won-sale-${cleanId}`;
 }

 function isAutomaticEntry(entry) {
  return Boolean(entry && (
   entry.recordType === RECORD_TYPE
   || (entry.source === SOURCE && entry.opportunityId)
   || String(entry.id || "").startsWith("crm-won-sale-")
  ));
 }

 function isActiveEntry(entry) {
  return Boolean(entry) && entry.status !== STATUS_CANCELLED;
 }

 function opportunityResponsibleName(opportunity = {}, options = {}) {
  const users = Array.isArray(options.users) ? options.users : [];
  const sellers = Array.isArray(options.sellers) ? options.sellers : [];
  const ownerUserId = String(opportunity.ownerUserId || "");
  const linkedOwner = users.find((user) => String(user.id || "") === ownerUserId);
  const linkedOwnerName = String(linkedOwner?.name || linkedOwner?.username || "").trim();
  if (linkedOwnerName) return linkedOwnerName;

  const legacyOwnerName = String(opportunity.owner || "").trim();
  if (legacyOwnerName) return legacyOwnerName;

  const sellerId = String(opportunity.sellerId || "");
  if (sellerId.startsWith("legacy:")) return sellerId.slice(7).trim() || "Sem vendedor";
  const linkedSeller = sellers.find((seller) => String(seller.id || "") === sellerId)
   || users.find((user) => String(user.id || "") === sellerId);
  return String(linkedSeller?.name || linkedSeller?.username || "").trim() || "Sem vendedor";
 }

 function opportunityResponsibleId(opportunity = {}) {
  if (opportunity.ownerUserId) return String(opportunity.ownerUserId);
  if (opportunity.sellerId) return String(opportunity.sellerId);
  const ownerName = String(opportunity.owner || "").trim();
  return ownerName ? `legacy:${ownerName}` : "";
 }

 function latestSalesTargetRecordForPeriod(targets = [], period = "") {
  const normalizedPeriod = String(period || "").slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(normalizedPeriod)) return null;
  const validTargets = (Array.isArray(targets) ? targets : []).filter((target) => (
   /^\d{4}-\d{2}$/.test(String(target?.period || "").slice(0, 7))
   && String(target.period).slice(0, 7) <= normalizedPeriod
   && Number(target.amount || 0) > 0
  ));
  return validTargets.sort((a, b) => String(b.period).localeCompare(String(a.period)))[0] || null;
 }

 function buildActiveEntry(input = {}) {
  const opportunityId = String(input.opportunityId || "").trim();
  const seller = String(input.seller || "").trim();
  const client = String(input.client || "").trim();
  const saleDate = String(input.saleDate || "").slice(0, 10);
  const amount = Math.round((Number(input.amount || 0) + Number.EPSILON) * 100) / 100;
  if (!opportunityId) throw new Error("Oportunidade sem identificador para vincular ao ranking.");
  if (!seller) throw new Error("Oportunidade ganha sem vendedor responsável.");
  if (!client) throw new Error("Oportunidade ganha sem cliente.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) throw new Error("Oportunidade ganha sem data válida.");
  if (amount <= 0) throw new Error("Oportunidade ganha sem valor positivo.");

  const existing = input.existing && typeof input.existing === "object" ? input.existing : {};
  const now = String(input.now || new Date().toISOString());
  return {
   ...existing,
   id: automaticEntryId(opportunityId),
   recordType: RECORD_TYPE,
   source: SOURCE,
   opportunityId,
   seller,
   sellerUserId: String(input.sellerUserId || ""),
   personId: String(input.personId || existing.personId || ""),
   client,
   city: String(input.city || "").trim(),
   amount,
   saleDate,
   period: saleDate.slice(0, 7),
   status: STATUS_ACTIVE,
   cancelledAt: "",
   cancelledBy: "",
   cancellationReason: "",
   manualOverrideAt: "",
   manualOverrideBy: "",
   createdAt: existing.createdAt || now,
   updatedAt: now,
  };
 }

 function buildCancelledEntry(existing, options = {}) {
  if (!isAutomaticEntry(existing)) throw new Error("Somente lançamentos automáticos do CRM podem ser cancelados por este fluxo.");
  const now = String(options.now || new Date().toISOString());
  return {
   ...existing,
   status: STATUS_CANCELLED,
   cancelledAt: existing.cancelledAt || now,
   cancellationReason: String(options.reason || "opportunity_no_longer_won"),
   updatedAt: now,
  };
 }

 return {
  RECORD_TYPE,
  STATUS_ACTIVE,
  STATUS_CANCELLED,
  automaticEntryId,
  isAutomaticEntry,
  isActiveEntry,
  opportunityResponsibleName,
  opportunityResponsibleId,
  latestSalesTargetRecordForPeriod,
  buildActiveEntry,
  buildCancelledEntry,
 };
});
