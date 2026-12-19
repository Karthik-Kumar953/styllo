const { E } = require("../commerce/errors");
const { isId } = require("../commerce/util");
const inventory = require("../commerce/inventoryService");
const rfqs = require("./rfqService");
const V = require("./validators");

/**
 * Purchase requests are the internal "we want to buy this" step. Anyone on the
 * merchant team can raise one; only the merchant_owner can approve or reject
 * it, and only an approved request can become a purchase order.
 */

async function assertSupplierForKind(sx, supplierId, catalogType) {
  const p = isId(supplierId) ? await sx.repo.get("profiles", supplierId) : null;
  if (!p || p.active === false) throw E.notFound("Supplier");
  if (!p.userId) throw E.unprocessable("supplier_unavailable", `${p.name} is a demo directory listing with no account behind it.`);
  if (p.kind !== catalogType) throw E.unprocessable("supplier_kind_mismatch", `${p.name} does not supply ${catalogType === "garment" ? "finished garments" : "raw materials"}.`);
  return p;
}

/** Suggested garment lines from the reorder suggestions (only variants the ledger says need stock). Nothing is created. */
async function prefillFromSuggestions(sx, merchantId, { leadTimeDays = 7, variantIds } = {}) {
  const sug = await inventory.reorderSuggestions(sx.commerce, merchantId, { leadTimeDays });
  const wanted = Array.isArray(variantIds) && variantIds.length ? new Set(variantIds.map(String)) : null;
  const items = [];
  const skipped = [];
  for (const s of sug.items) {
    if (wanted && !wanted.has(s.variantId)) continue;
    if (s.status === "reorder" && s.suggestedQty > 0) {
      items.push({
        variantId: s.variantId,
        sku: s.sku,
        description: [s.productName, s.size, s.color].filter(Boolean).join(" / ") || s.sku,
        qty: s.suggestedQty,
        unit: "pcs",
        specs: "",
        reason: s.reason,
        available: s.available,
        avgDailySales: s.avgDailySales,
      });
    } else if (s.status === "insufficient_data" && wanted) {
      skipped.push({ variantId: s.variantId, sku: s.sku, reason: s.reason });
    }
  }
  return { items, skipped, leadTimeDays: sug.leadTimeDays, windowDays: sug.windowDays };
}

async function createRequest(sx, auth, input) {
  const b = V.body(input);
  const note = V.str(b.note, { name: "note", max: 500 }) || "";
  const base = { merchantId: auth.merchantId, requestedBy: auth.userId, requestedByRole: auth.role, note, status: "pending_approval", decidedBy: null, decidedAt: null, decisionNote: "", orderId: null };

  if (b.quoteId) {
    const { rfq, quote, priced } = await rfqs.usableQuote(sx, auth.merchantId, b.rfqId, b.quoteId);
    return view(sx, await sx.repo.insert("requests", {
      ...base,
      source: "quote",
      catalogType: rfq.catalogType,
      items: rfq.items,
      supplierId: quote.supplierId,
      rfqId: rfq._id,
      quoteId: quote._id,
      quoteSnapshot: { landedTotalPaise: priced.landedTotalPaise, leadTimeDays: quote.leadTimeDays, validUntil: quote.validUntil },
    }));
  }

  let catalogType = b.catalogType;
  let items;
  let source = "manual";
  if (b.fromSuggestions === true) {
    catalogType = "garment";
    source = "reorder_suggestion";
    const pre = await prefillFromSuggestions(sx, auth.merchantId, { leadTimeDays: b.leadTimeDays === undefined ? 7 : b.leadTimeDays, variantIds: b.variantIds });
    if (!pre.items.length) throw E.unprocessable("nothing_to_reorder", "The reorder suggestions do not currently call for any purchase.");
    items = await rfqs.parseItems(sx, auth.merchantId, pre.items, "garment");
  } else {
    catalogType = V.oneOf(catalogType, ["garment", "material"], { name: "catalogType", required: true });
    items = await rfqs.parseItems(sx, auth.merchantId, b.items, catalogType);
    if (b.source === "reorder_suggestion") source = "reorder_suggestion";
  }
  let supplierId = null;
  if (b.supplierId) supplierId = (await assertSupplierForKind(sx, b.supplierId, catalogType))._id;
  return view(sx, await sx.repo.insert("requests", { ...base, source, catalogType, items, supplierId, rfqId: null, quoteId: null }));
}

async function load(sx, merchantId, id) {
  const r = isId(id) ? await sx.repo.get("requests", id) : null;
  if (!r || r.merchantId !== String(merchantId)) throw E.notFound("Purchase request");
  return r;
}

async function view(sx, r) {
  const supplier = r.supplierId ? await sx.repo.get("profiles", r.supplierId) : null;
  return { ...r, supplierName: supplier ? supplier.name : null };
}

async function listRequests(sx, merchantId, { status, skip = 0, limit = 20 } = {}) {
  const filter = { merchantId: String(merchantId) };
  if (status) filter.status = status;
  const { items, total } = await sx.repo.find("requests", filter, { skip, limit });
  return { items: await Promise.all(items.map((r) => view(sx, r))), total };
}

async function getRequest(sx, merchantId, id) {
  return view(sx, await load(sx, merchantId, id));
}

/** Owner only: approve or reject a pending request. */
async function decide(sx, auth, id, decision, input) {
  if (auth.role !== "merchant_owner") throw E.forbidden("Only the merchant owner can approve or reject purchase requests.");
  const b = input === undefined ? {} : V.body(input);
  const r = await load(sx, auth.merchantId, id);
  const status = decision === "approve" ? "approved" : "rejected";
  const decisionNote = V.str(b.note, { name: "note", max: 500, required: status === "rejected" }) || "";
  const updated = await sx.repo.update("requests", r._id, { status, decidedBy: auth.userId, decidedAt: sx.now(), decisionNote }, { where: { status: "pending_approval" } });
  if (!updated) throw E.conflict("invalid_transition", `Only a request that is waiting for approval can be ${status}.`);
  return view(sx, updated);
}

async function cancelRequest(sx, auth, id) {
  const r = await load(sx, auth.merchantId, id);
  if (auth.role !== "merchant_owner" && r.requestedBy !== auth.userId) throw E.forbidden("Only the owner or the person who raised this request can cancel it.");
  let updated = await sx.repo.update("requests", r._id, { status: "cancelled" }, { where: { status: "pending_approval" } });
  if (!updated && auth.role === "merchant_owner") updated = await sx.repo.update("requests", r._id, { status: "cancelled" }, { where: { status: "approved" } });
  if (!updated) throw E.conflict("invalid_transition", "This request can no longer be cancelled.");
  return view(sx, updated);
}

module.exports = { prefillFromSuggestions, createRequest, listRequests, getRequest, decide, cancelRequest, load, assertSupplierForKind };
