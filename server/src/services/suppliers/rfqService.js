const { E } = require("../commerce/errors");
const { isId, newId } = require("../commerce/util");
const { MATERIAL_UNITS, GARMENT_UNIT, kindOfType } = require("./constants");
const { compareQuotes, priceQuote } = require("./quoteMath");
const V = require("./validators");

const MAX_ITEMS = 30;
const MAX_SUPPLIERS = 10;
const MAX_TIERS = 8;

/** Procurement items shared by RFQs and purchase requests. */
async function parseItems(sx, merchantId, rawItems, catalogType) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw E.badRequest("items must be a non-empty array.");
  if (rawItems.length > MAX_ITEMS) throw E.badRequest(`At most ${MAX_ITEMS} items.`);
  const items = [];
  for (const raw of rawItems) {
    const it = V.body(raw);
    const unit = catalogType === "garment" ? GARMENT_UNIT : V.oneOf(it.unit, MATERIAL_UNITS, { name: "unit", required: true });
    const item = {
      _id: newId(),
      description: V.str(it.description, { name: "description", min: 2, max: 200, required: true }),
      qty: V.qty(it.qty),
      unit,
      specs: V.str(it.specs, { name: "specs", max: 500 }) || "",
    };
    if (it.variantId !== undefined && it.variantId !== null && it.variantId !== "") {
      if (catalogType !== "garment") throw E.badRequest("variantId only applies to finished garments.");
      const variant = isId(it.variantId) ? await sx.commerce.repo.getVariant(it.variantId) : null;
      if (!variant || variant.merchantId !== String(merchantId)) throw E.notFound("Variant");
      item.variantId = variant._id;
      item.sku = variant.sku;
    }
    items.push(item);
  }
  return items;
}

async function createRfq(sx, auth, input) {
  const b = V.body(input);
  const catalogType = V.oneOf(b.catalogType, ["garment", "material"], { name: "catalogType", required: true });
  const title = V.str(b.title, { name: "title", min: 3, max: 140, required: true });
  const targetDate = V.date(b.targetDate, { name: "targetDate", required: true, future: true, now: sx.now() });
  const notes = V.str(b.notes, { name: "notes", max: 1000 }) || "";
  if (!Array.isArray(b.supplierIds) || b.supplierIds.length === 0) throw E.badRequest("Choose at least one supplier to send the request to.");
  const supplierIds = [...new Set(b.supplierIds.map(String))];
  if (supplierIds.length > MAX_SUPPLIERS) throw E.badRequest(`At most ${MAX_SUPPLIERS} suppliers per request.`);
  for (const id of supplierIds) {
    const p = isId(id) ? await sx.repo.get("profiles", id) : null;
    if (!p || p.active === false) throw E.notFound("Supplier");
    if (!p.userId) throw E.unprocessable("supplier_unavailable", `${p.name} is a demo directory listing with no account behind it, so it cannot receive requests.`);
    if (p.kind !== catalogType) throw E.unprocessable("supplier_kind_mismatch", `${p.name} supplies ${p.kind === "garment" ? "finished garments" : "raw materials"}; this request is for ${catalogType === "garment" ? "finished garments" : "raw materials"}.`);
  }
  const items = await parseItems(sx, auth.merchantId, b.items, catalogType);
  return sx.repo.insert("rfqs", { merchantId: auth.merchantId, createdBy: auth.userId, title, catalogType, items, supplierIds, targetDate, notes, status: "open", awardedQuoteId: null });
}

async function loadMerchantRfq(sx, merchantId, id) {
  const rfq = isId(id) ? await sx.repo.get("rfqs", id) : null;
  if (!rfq || rfq.merchantId !== String(merchantId)) throw E.notFound("Request for quotation");
  return rfq;
}

async function decorate(sx, rfq) {
  const quotes = (await sx.repo.find("quotes", { rfqId: rfq._id }, { limit: 100 })).items;
  const supplierNames = new Map();
  for (const id of rfq.supplierIds) supplierNames.set(id, ((await sx.repo.get("profiles", id)) || {}).name || "Supplier");
  return {
    ...rfq,
    suppliers: rfq.supplierIds.map((id) => ({ _id: id, name: supplierNames.get(id), quoted: quotes.some((q) => q.supplierId === id && q.status !== "withdrawn") })),
    quoteCount: quotes.filter((q) => q.status !== "withdrawn").length,
  };
}

async function listMerchantRfqs(sx, merchantId, { status, skip = 0, limit = 20 } = {}) {
  const filter = { merchantId: String(merchantId) };
  if (status) filter.status = status;
  const { items, total } = await sx.repo.find("rfqs", filter, { skip, limit });
  return { items: await Promise.all(items.map((r) => decorate(sx, r))), total };
}

async function getMerchantRfq(sx, merchantId, id) {
  return decorate(sx, await loadMerchantRfq(sx, merchantId, id));
}

/** Stop accepting quotes (close) or abandon the request (cancel). Only while open. */
async function setRfqStatus(sx, auth, id, status) {
  const rfq = await loadMerchantRfq(sx, auth.merchantId, id);
  if (auth.role !== "merchant_owner" && rfq.createdBy !== auth.userId) throw E.forbidden("Only the owner or the person who created this request can change it.");
  const updated = await sx.repo.update("rfqs", rfq._id, { status }, { where: { status: "open" } });
  if (!updated) throw E.conflict("invalid_transition", `Only an open request can be ${status}.`);
  return decorate(sx, updated);
}

async function compare(sx, merchantId, id) {
  const rfq = await loadMerchantRfq(sx, merchantId, id);
  const quotes = (await sx.repo.find("quotes", { rfqId: rfq._id }, { limit: 100 })).items;
  const rows = compareQuotes(rfq, quotes, sx.now());
  const profiles = new Map();
  for (const q of quotes) if (!profiles.has(q.supplierId)) profiles.set(q.supplierId, await sx.repo.get("profiles", q.supplierId));
  for (const r of rows) {
    const p = profiles.get(r.supplierId) || {};
    r.supplierName = p.name || "Supplier";
    r.supplierDemo = Boolean(p.demo);
  }
  return {
    rfq: { _id: rfq._id, title: rfq.title, catalogType: rfq.catalogType, status: rfq.status, targetDate: rfq.targetDate, items: rfq.items },
    rows,
    basis:
      "Landed total = sum of (quantity x unit price of the highest quantity tier reached) + shipping + tax at the rate the supplier declared. Quotes that miss an item, fall below a minimum order quantity, are expired or withdrawn are shown but not ranked.",
  };
}

/* ---------- supplier side ---------- */

async function merchantName(sx, merchantId) {
  const m = await sx.commerce.repo.getMerchant(merchantId);
  return m ? m.name : "Retailer";
}

function supplierRfqView(rfq, name, quote) {
  const { supplierIds, merchantId, createdBy, awardedQuoteId, ...rest } = rfq;
  return { ...rest, merchantName: name, myQuote: quote || null };
}

async function listForSupplier(sx, profile, { status, skip = 0, limit = 20 } = {}) {
  const filter = { supplierIds: profile._id };
  if (status) filter.status = status;
  const { items, total } = await sx.repo.find("rfqs", filter, { skip, limit });
  const out = [];
  for (const r of items) {
    const quote = (await sx.repo.find("quotes", { rfqId: r._id, supplierId: profile._id }, { limit: 1 })).items[0];
    out.push(supplierRfqView(r, await merchantName(sx, r.merchantId), quote));
  }
  return { items: out, total };
}

async function loadForSupplier(sx, profile, id) {
  const rfq = isId(id) ? await sx.repo.get("rfqs", id) : null;
  if (!rfq || !rfq.supplierIds.includes(profile._id)) throw E.notFound("Request for quotation");
  return rfq;
}

async function getForSupplier(sx, profile, id) {
  const rfq = await loadForSupplier(sx, profile, id);
  const quote = (await sx.repo.find("quotes", { rfqId: rfq._id, supplierId: profile._id }, { limit: 1 })).items[0];
  return supplierRfqView(rfq, await merchantName(sx, rfq.merchantId), quote);
}

function parseQuote(rfq, input, now) {
  const b = V.body(input);
  if (!Array.isArray(b.lines) || b.lines.length === 0) throw E.badRequest("lines must be a non-empty array.");
  const itemIds = new Set(rfq.items.map((i) => i._id));
  const seen = new Set();
  const lines = b.lines.map((raw) => {
    const l = V.body(raw);
    const itemId = V.str(l.itemId, { name: "itemId", required: true });
    if (!itemIds.has(itemId)) throw E.badRequest("A quote line refers to an item that is not in this request.");
    if (seen.has(itemId)) throw E.badRequest("Each item can be quoted only once.");
    seen.add(itemId);
    if (!Array.isArray(l.tiers) || l.tiers.length === 0 || l.tiers.length > MAX_TIERS) throw E.badRequest(`Each line needs between 1 and ${MAX_TIERS} price tiers.`);
    const tiers = l.tiers.map((t) => {
      const tt = V.body(t);
      return { minQty: V.qty(tt.minQty, "tier minQty", { required: true }), unitPricePaise: V.rupeesToPaise(tt.unitPrice, { name: "tier unitPrice", required: true }) };
    });
    tiers.sort((a, c) => a.minQty - c.minQty);
    for (let i = 1; i < tiers.length; i++) if (tiers[i].minQty === tiers[i - 1].minQty) throw E.badRequest("Price tiers must start at different quantities.");
    const moq = l.moq === undefined || l.moq === null || l.moq === "" ? tiers[0].minQty : V.qty(l.moq, "moq");
    return { itemId, tiers, moq };
  });
  return {
    lines,
    shippingPaise: V.rupeesToPaise(b.shipping === undefined ? 0 : b.shipping, { name: "shipping", min: 0 }) || 0,
    taxPercent: V.num(b.taxPercent === undefined ? 0 : b.taxPercent, { name: "taxPercent", min: 0, max: 40 }),
    leadTimeDays: V.int(b.leadTimeDays, { name: "leadTimeDays", min: 0, max: 365, required: true }),
    validUntil: V.date(b.validUntil, { name: "validUntil", required: true, future: true, now }),
    notes: V.str(b.notes, { name: "notes", max: 1000 }) || "",
  };
}

async function submitQuote(sx, profile, rfqId, input) {
  const rfq = await loadForSupplier(sx, profile, rfqId);
  if (rfq.status !== "open") throw E.conflict("rfq_not_open", "This request is no longer accepting quotations.");
  const fields = parseQuote(rfq, input, sx.now());
  try {
    return await sx.repo.insert("quotes", { rfqId: rfq._id, merchantId: rfq.merchantId, supplierId: profile._id, status: "submitted", ...fields });
  } catch (err) {
    if (err.code === "duplicate") throw E.conflict("quote_exists", "You already quoted this request. Revise or withdraw your existing quotation instead.");
    throw err;
  }
}

async function loadOwnQuote(sx, profile, id) {
  const q = isId(id) ? await sx.repo.get("quotes", id) : null;
  if (!q || q.supplierId !== profile._id) throw E.notFound("Quotation");
  return q;
}

async function reviseQuote(sx, profile, id, input) {
  const q = await loadOwnQuote(sx, profile, id);
  const rfq = await sx.repo.get("rfqs", q.rfqId);
  if (!rfq || rfq.status !== "open") throw E.conflict("rfq_not_open", "This request is no longer accepting quotations.");
  const fields = parseQuote(rfq, input, sx.now());
  const updated = await sx.repo.update("quotes", q._id, fields, { where: { status: "submitted" } });
  if (!updated) throw E.conflict("quote_locked", "Only a submitted quotation can be revised.");
  return updated;
}

async function withdrawQuote(sx, profile, id) {
  const q = await loadOwnQuote(sx, profile, id);
  const updated = await sx.repo.update("quotes", q._id, { status: "withdrawn" }, { where: { status: "submitted" } });
  if (!updated) throw E.conflict("quote_locked", "Only a submitted quotation can be withdrawn.");
  return updated;
}

async function listOwnQuotes(sx, profile, { skip = 0, limit = 20 } = {}) {
  const { items, total } = await sx.repo.find("quotes", { supplierId: profile._id }, { skip, limit });
  const out = [];
  for (const q of items) {
    const rfq = await sx.repo.get("rfqs", q.rfqId);
    out.push({ ...q, rfqTitle: rfq ? rfq.title : "", rfqStatus: rfq ? rfq.status : "" });
  }
  return { items: out, total };
}

/** A quote that may back a purchase request / order right now. Throws 422 with the reasons otherwise. */
async function usableQuote(sx, merchantId, rfqId, quoteId) {
  const rfq = await loadMerchantRfq(sx, merchantId, rfqId);
  const quote = isId(quoteId) ? await sx.repo.get("quotes", quoteId) : null;
  if (!quote || quote.rfqId !== rfq._id || quote.merchantId !== String(merchantId)) throw E.notFound("Quotation");
  const priced = priceQuote(rfq, quote, sx.now());
  if (!priced.eligible || quote.status !== "submitted") {
    throw E.unprocessable("quote_not_usable", "This quotation cannot be used: it is incomplete, below a minimum order quantity, expired or no longer open.", { issues: priced.issues, status: quote.status });
  }
  return { rfq, quote, priced };
}

module.exports = {
  parseItems,
  createRfq,
  listMerchantRfqs,
  getMerchantRfq,
  setRfqStatus,
  compare,
  listForSupplier,
  getForSupplier,
  submitQuote,
  reviseQuote,
  withdrawQuote,
  listOwnQuotes,
  usableQuote,
  loadMerchantRfq,
  kindOfType,
};
