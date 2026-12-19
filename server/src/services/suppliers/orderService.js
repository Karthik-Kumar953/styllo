const crypto = require("crypto");
const { E } = require("../commerce/errors");
const { isId, DAY_MS } = require("../commerce/util");
const { PO_TRANSITIONS, PO_STATUSES, MILESTONE_STATUSES, DEFAULT_MILESTONES, actorOf } = require("./constants");
const { totals } = require("./quoteMath");
const rfqs = require("./rfqService");
const requests = require("./requestService");
const V = require("./validators");

/* ---------- state machine (pure) ---------- */

/** Returns { ok } or { ok:false, reason:'invalid_transition'|'forbidden' }. */
function checkTransition(from, to, actor) {
  const allowed = PO_TRANSITIONS[from] && PO_TRANSITIONS[from][to];
  if (!allowed) return { ok: false, reason: "invalid_transition" };
  if (!allowed.includes(actor)) return { ok: false, reason: "forbidden" };
  return { ok: true };
}

function assertTransition(from, to, actor) {
  const r = checkTransition(from, to, actor);
  if (r.ok) return;
  if (r.reason === "forbidden") throw E.forbidden(`A ${actor} cannot move an order from ${from} to ${to}.`);
  throw E.conflict("invalid_transition", `An order cannot go from ${from} to ${to}.`);
}

/* ---------- helpers ---------- */

function poNumber(now) {
  const d = now.toISOString().slice(0, 10).replace(/-/g, "");
  return `PO-${d}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
}

/** Read-modify-write with optimistic concurrency so concurrent actors never lose each other's changes. */
async function mutate(sx, id, fn, tries = 5) {
  for (let i = 0; i < tries; i++) {
    const cur = await sx.repo.get("orders", id);
    if (!cur) throw E.notFound("Purchase order");
    const patch = await fn(cur);
    const updated = await sx.repo.update("orders", id, patch, { where: { version: cur.version } });
    if (updated) return updated;
  }
  throw E.conflict("concurrent_update", "This order was changed by someone else at the same time. Reload and try again.");
}

const history = (cur, entry) => [...(cur.statusHistory || []), entry];

function stockInSummary(order) {
  if (order.status !== "delivered") return null;
  const states = order.lines.map((l) => (l.stockIn || {}).state || "not_requested");
  const real = states.filter((s) => s !== "not_applicable" && !(s === "skipped"));
  if (!real.length) return "not_applicable";
  if (real.every((s) => s === "posted")) return "posted";
  if (real.some((s) => s === "pending")) return "pending";
  if (real.every((s) => s === "not_requested")) return "not_requested";
  return "partial";
}

async function merchantView(sx, o) {
  const supplier = await sx.repo.get("profiles", o.supplierId);
  return { ...o, supplierName: supplier ? supplier.name : "Supplier", supplierDemo: Boolean(supplier && supplier.demo), stockInState: stockInSummary(o) };
}

/** What the supplier sees: no internal merchant references, user ids or stock mapping. */
async function supplierView(sx, o) {
  const m = await sx.commerce.repo.getMerchant(o.merchantId);
  const { merchantId, createdBy, requestId, statusHistory, ...rest } = o;
  const lines = o.lines.map(({ variantId, sku, stockIn, ...l }) => l);
  const delivery = o.delivery ? { confirmedAt: o.delivery.confirmedAt, note: o.delivery.note } : null;
  const trail = (statusHistory || []).map(({ from, to, at, role, note }) => ({ from, to, at, role, note }));
  return { ...rest, lines, delivery, statusHistory: trail, merchantName: m ? m.name : "Retailer" };
}

/* ---------- create ---------- */

function parsePriceOverrides(request, b) {
  const byId = new Map();
  if (!Array.isArray(b.prices) || b.prices.length === 0) throw E.badRequest("Enter the agreed unit price for every item (prices).");
  for (const p of b.prices) {
    const pp = V.body(p);
    byId.set(String(pp.itemId), V.rupeesToPaise(pp.unitPrice, { name: "unitPrice", required: true }));
  }
  for (const it of request.items) if (!byId.has(it._id)) throw E.badRequest(`Missing agreed price for "${it.description}".`);
  return byId;
}

async function createOrder(sx, auth, input) {
  if (auth.role !== "merchant_owner") throw E.forbidden("Only the merchant owner can create purchase orders.");
  const b = V.body(input);
  const request = await requests.load(sx, auth.merchantId, b.requestId);
  if (request.status !== "approved") throw E.conflict("request_not_approved", "A purchase order can only be created from an approved purchase request.");

  const now = sx.now();
  let supplierId;
  let lines;
  let t;
  let quoteCtx = null;
  let leadTimeDays = null;

  if (request.quoteId) {
    const { rfq, quote, priced } = await rfqs.usableQuote(sx, auth.merchantId, request.rfqId, request.quoteId);
    supplierId = quote.supplierId;
    lines = priced.lines.map((l) => {
      const item = rfq.items.find((i) => i._id === l.itemId);
      return { _id: l.itemId, description: l.description, qty: l.qty, unit: l.unit, specs: item.specs || "", variantId: item.variantId, sku: item.sku, unitPricePaise: l.unitPricePaise, lineTotalPaise: l.lineTotalPaise };
    });
    t = { subtotalPaise: priced.subtotalPaise, shippingPaise: priced.shippingPaise, taxPercent: priced.taxPercent, taxPaise: priced.taxPaise, landedTotalPaise: priced.landedTotalPaise };
    quoteCtx = { rfq, quote };
    leadTimeDays = quote.leadTimeDays;
  } else {
    supplierId = b.supplierId || request.supplierId;
    if (!supplierId) throw E.badRequest("Choose the supplier for this order (supplierId).");
    const supplier = await requests.assertSupplierForKind(sx, supplierId, request.catalogType);
    supplierId = supplier._id;
    const prices = parsePriceOverrides(request, b);
    lines = request.items.map((it) => ({ _id: it._id, description: it.description, qty: it.qty, unit: it.unit, specs: it.specs || "", variantId: it.variantId, sku: it.sku, unitPricePaise: prices.get(it._id), lineTotalPaise: prices.get(it._id) * it.qty }));
    const shippingPaise = V.rupeesToPaise(b.shipping === undefined ? 0 : b.shipping, { name: "shipping", min: 0 }) || 0;
    const taxPercent = V.num(b.taxPercent === undefined ? 0 : b.taxPercent, { name: "taxPercent", min: 0, max: 40 });
    t = totals(lines, { shippingPaise, taxPercent });
    leadTimeDays = supplier.leadTimeDays === undefined ? null : supplier.leadTimeDays;
  }

  const expectedDate = V.date(b.expectedDate, { name: "expectedDate", future: true, now }) || (leadTimeDays !== null && leadTimeDays !== undefined ? new Date(now.getTime() + leadTimeDays * DAY_MS) : null);
  const note = V.str(b.note, { name: "note", max: 500 }) || "";

  // Claim the request first so two owners cannot both turn it into an order.
  const claimed = await sx.repo.update("requests", request._id, { status: "converted" }, { where: { status: "approved" } });
  if (!claimed) throw E.conflict("request_not_approved", "This purchase request was already converted or changed.");
  let order;
  try {
    order = await sx.repo.insert("orders", {
      merchantId: auth.merchantId,
      createdBy: auth.userId,
      supplierId,
      poNumber: poNumber(now),
      catalogType: request.catalogType,
      status: "draft",
      lines: lines.map((l) => ({ ...l, receivedQty: null, stockIn: { state: "not_requested" } })),
      totals: t,
      requestId: request._id,
      rfqId: request.rfqId || null,
      quoteId: request.quoteId || null,
      expectedDate,
      note,
      milestones: [],
      shipment: null,
      delivery: null,
      statusHistory: [{ from: null, to: "draft", at: now, by: auth.userId, role: auth.role, note: "" }],
    });
    if (quoteCtx) {
      await sx.repo.update("quotes", quoteCtx.quote._id, { status: "accepted" });
      const others = (await sx.repo.find("quotes", { rfqId: quoteCtx.rfq._id, status: "submitted" }, { limit: 100 })).items;
      for (const o of others) if (o._id !== quoteCtx.quote._id) await sx.repo.update("quotes", o._id, { status: "rejected" });
      await sx.repo.update("rfqs", quoteCtx.rfq._id, { status: "awarded", awardedQuoteId: quoteCtx.quote._id });
    }
    await sx.repo.update("requests", request._id, { orderId: order._id });
  } catch (err) {
    if (!order) await sx.repo.update("requests", request._id, { status: "approved" });
    throw err;
  }
  return merchantView(sx, order);
}

/* ---------- reads ---------- */

async function loadForMerchant(sx, merchantId, id) {
  const o = isId(id) ? await sx.repo.get("orders", id) : null;
  if (!o || o.merchantId !== String(merchantId)) throw E.notFound("Purchase order");
  return o;
}

async function loadForSupplier(sx, profile, id) {
  const o = isId(id) ? await sx.repo.get("orders", id) : null;
  // Drafts are the merchant's private working copy; the supplier cannot see them.
  if (!o || o.supplierId !== profile._id || o.status === "draft") throw E.notFound("Purchase order");
  return o;
}

async function listForMerchant(sx, merchantId, { status, supplierId, skip = 0, limit = 20 } = {}) {
  const filter = { merchantId: String(merchantId) };
  if (status) filter.status = status;
  if (supplierId) filter.supplierId = supplierId;
  const { items, total } = await sx.repo.find("orders", filter, { skip, limit });
  return { items: await Promise.all(items.map((o) => merchantView(sx, o))), total };
}

const getForMerchant = async (sx, merchantId, id) => merchantView(sx, await loadForMerchant(sx, merchantId, id));

async function listForSupplier(sx, profile, { status, skip = 0, limit = 20 } = {}) {
  // Drafts are the merchant's private working copy. A supplied status must be a plain string from the known
  // set minus "draft" (never an operator object such as status[$ne]=x), and the draft exclusion always applies.
  let filter;
  if (status === undefined || status === null || status === "") {
    filter = { supplierId: profile._id, status: { $ne: "draft" } };
  } else {
    const wanted = V.oneOf(status, PO_STATUSES.filter((x) => x !== "draft"), { name: "status" });
    filter = { supplierId: profile._id, status: wanted };
  }
  const { items, total } = await sx.repo.find("orders", filter, { skip, limit });
  return { items: await Promise.all(items.map((o) => supplierView(sx, o))), total };
}

const getForSupplier = async (sx, profile, id) => supplierView(sx, await loadForSupplier(sx, profile, id));

/* ---------- transitions ---------- */

function parseShipment(input, now) {
  const s = V.body(input);
  return {
    carrier: V.str(s.carrier, { name: "carrier", min: 2, max: 80, required: true }),
    reference: V.str(s.reference, { name: "reference", max: 80 }) || "",
    shippedAt: V.date(s.shippedAt, { name: "shippedAt" }) || now,
    expectedDeliveryDate: V.date(s.expectedDeliveryDate, { name: "expectedDeliveryDate" }) || null,
    note: V.str(s.note, { name: "note", max: 300 }) || "",
    enteredManually: true,
  };
}

/**
 * Move an order along the state machine. `actor` is the verified caller:
 *   { kind:'merchant', merchantId, userId, role } or { kind:'supplier', profile, userId }.
 * Every transition is an explicit call; nothing advances on its own.
 */
async function transition(sx, actor, id, to, input) {
  if (to === "delivered") throw E.badRequest("Confirm delivery with the deliver action so the received quantities are recorded.");
  const b = input === undefined ? {} : V.body(input);
  const order = actor.kind === "supplier" ? await loadForSupplier(sx, actor.profile, id) : await loadForMerchant(sx, actor.merchantId, id);
  const who = actor.kind === "supplier" ? "supplier" : actorOf(actor.role);
  assertTransition(order.status, to, who);
  const now = sx.now();
  const note = V.str(b.note, { name: "note", max: 500, required: to === "cancelled" && order.status !== "draft", min: 3 }) || "";
  const shipment = to === "shipped" ? parseShipment(b.shipment === undefined ? b : b.shipment, now) : undefined;

  const updated = await mutate(sx, order._id, (cur) => {
    assertTransition(cur.status, to, who); // re-check against the freshest copy
    const patch = { status: to, statusHistory: history(cur, { from: cur.status, to, at: now, by: actor.userId, role: who, note }) };
    if (to === "accepted") patch.milestones = DEFAULT_MILESTONES[cur.catalogType].map((m) => ({ ...m, status: "pending", note: "", updatedAt: null }));
    if (to === "shipped") patch.shipment = shipment;
    if (to === "cancelled") patch.cancellation = { by: who, at: now, reason: note };
    return patch;
  });
  return actor.kind === "supplier" ? supplierView(sx, updated) : merchantView(sx, updated);
}

async function updateMilestone(sx, profile, userId, id, key, input) {
  const b = V.body(input);
  const order = await loadForSupplier(sx, profile, id);
  const status = V.oneOf(b.status, MILESTONE_STATUSES, { name: "status", required: true });
  const note = V.str(b.note, { name: "note", max: 300 }) || "";
  if (!["accepted", "in_production"].includes(order.status)) throw E.conflict("invalid_transition", "Milestones can only be updated while the order is accepted or in production.");
  const updated = await mutate(sx, order._id, (cur) => {
    if (!["accepted", "in_production"].includes(cur.status)) throw E.conflict("invalid_transition", "Milestones can only be updated while the order is accepted or in production.");
    if (!cur.milestones.some((m) => m.key === key)) throw E.notFound("Milestone");
    return { milestones: cur.milestones.map((m) => (m.key === key ? { ...m, status, note, updatedAt: sx.now(), updatedBy: userId } : m)) };
  });
  return supplierView(sx, updated);
}

/* ---------- delivery and stock-in ---------- */

function stockKey(order, line) {
  return `po:${order._id}:${line._id}:in`;
}

function inventoryService() {
  try {
    return require("../commerce/inventoryService");
  } catch {
    return null;
  }
}

/**
 * Post a stock_in to the commerce ledger for delivered garment lines whose
 * stock-in is still pending/not requested. Idempotent: the key is derived from
 * the order and line, so repeating this never double-counts. A line that
 * cannot be posted (no variant/store chosen yet, missing record, service
 * unavailable) stays "pending" for the merchant to confirm later.
 */
async function postStockIn(sx, auth, orderId, mappings = []) {
  const order = await loadForMerchant(sx, auth.merchantId, orderId);
  if (order.status !== "delivered") throw E.conflict("not_delivered", "Stock can only be received into inventory after delivery is confirmed.");
  if (order.catalogType !== "garment") throw E.unprocessable("not_applicable", "Raw materials are not posted to sellable inventory.");
  const map = new Map();
  for (const m of Array.isArray(mappings) ? mappings : []) {
    const mm = V.body(m);
    map.set(String(mm.lineId), { variantId: mm.variantId, storeId: mm.storeId });
  }
  const inv = inventoryService();
  const outcomes = {};
  for (const line of order.lines) {
    const st = line.stockIn || { state: "not_requested" };
    if (!["pending", "not_requested"].includes(st.state) || !(line.receivedQty > 0)) continue;
    const given = map.get(line._id) || {};
    const variantId = given.variantId || st.variantId || line.variantId;
    const storeId = given.storeId || st.storeId;
    let next = { ...st, variantId, storeId };
    if (!variantId || !storeId) next = { ...next, state: "pending", reason: "Choose the variant and store to receive this into." };
    else if (!inv) next = { ...next, state: "pending", reason: "The inventory service is unavailable; confirm again later." };
    else {
      try {
        const r = await inv.adjustStock(sx.commerce, auth.merchantId, auth.userId, {
          variantId,
          storeId,
          delta: line.receivedQty,
          reason: "stock_in",
          idempotencyKey: stockKey(order, line),
          note: `Received against ${order.poNumber}`,
        });
        next = { state: "posted", variantId, storeId, movementId: r.movement._id, postedAt: sx.now(), duplicate: r.duplicate };
      } catch (err) {
        next = { ...next, state: "pending", reason: err && err.message ? err.message : "Could not post the stock-in." };
      }
    }
    outcomes[line._id] = next;
  }
  const updated = await mutate(sx, order._id, (cur) => ({
    lines: cur.lines.map((l) => (outcomes[l._id] && ["pending", "not_requested"].includes((l.stockIn || {}).state) ? { ...l, stockIn: outcomes[l._id] } : l)),
  }));
  return merchantView(sx, updated);
}

/** Confirm delivery (merchant owner or staff). Replaying the confirmation returns the order unchanged. */
async function deliver(sx, auth, id, input) {
  const b = input === undefined ? {} : V.body(input);
  const order = await loadForMerchant(sx, auth.merchantId, id);
  if (order.status === "delivered") return { order: await merchantView(sx, order), duplicate: true };
  assertTransition(order.status, "delivered", actorOf(auth.role));

  const postStock = b.postStock === true;
  const receipts = new Map();
  for (const r of Array.isArray(b.receipts) ? b.receipts : []) {
    const rr = V.body(r);
    const line = order.lines.find((l) => l._id === String(rr.lineId));
    if (!line) throw E.badRequest("A receipt refers to a line that is not on this order.");
    const receivedQty = V.int(rr.receivedQty === undefined ? line.qty : rr.receivedQty, { name: "receivedQty", min: 0, max: line.qty });
    receipts.set(line._id, { receivedQty, variantId: rr.variantId, storeId: rr.storeId });
  }
  // Validate any variant/store the merchant named before changing the order.
  const mappings = [];
  for (const [lineId, r] of receipts) {
    if (!postStock || order.catalogType !== "garment") continue;
    if (r.variantId !== undefined) {
      const v = isId(r.variantId) ? await sx.commerce.repo.getVariant(r.variantId) : null;
      if (!v || v.merchantId !== String(auth.merchantId)) throw E.notFound("Variant");
    }
    if (r.storeId !== undefined) {
      const s = isId(r.storeId) ? await sx.commerce.repo.getStore(r.storeId) : null;
      if (!s || s.merchantId !== String(auth.merchantId)) throw E.notFound("Store");
    }
    mappings.push({ lineId, variantId: r.variantId, storeId: r.storeId });
  }
  const note = V.str(b.note, { name: "note", max: 500 }) || "";
  const now = sx.now();
  const who = actorOf(auth.role);

  let raced = false;
  const updated = await mutate(sx, order._id, (cur) => {
    if (cur.status === "delivered") {
      raced = true;
      return {};
    }
    assertTransition(cur.status, "delivered", who);
    const lines = cur.lines.map((l) => {
      const r = receipts.get(l._id);
      const receivedQty = r ? r.receivedQty : l.qty;
      let stockIn;
      if (cur.catalogType !== "garment") stockIn = { state: "not_applicable" };
      else if (postStock && receivedQty > 0) stockIn = { state: "pending", variantId: (r && r.variantId) || l.variantId, storeId: r && r.storeId };
      else stockIn = { state: postStock ? "skipped" : "not_requested" };
      return { ...l, receivedQty, stockIn };
    });
    return {
      status: "delivered",
      lines,
      delivery: { confirmedAt: now, confirmedBy: auth.userId, note, postStockRequested: postStock },
      statusHistory: history(cur, { from: cur.status, to: "delivered", at: now, by: auth.userId, role: who, note }),
    };
  });
  if (raced) return { order: await merchantView(sx, updated), duplicate: true };
  if (postStock && order.catalogType === "garment") {
    const posted = await postStockIn(sx, auth, order._id, mappings);
    return { order: posted, duplicate: false };
  }
  return { order: await merchantView(sx, updated), duplicate: false };
}

/* ---------- history ---------- */

async function procurementHistory(sx, merchantId, { supplierId, status, from, to, skip = 0, limit = 20 } = {}) {
  const filter = { merchantId: String(merchantId) };
  if (supplierId) filter.supplierId = supplierId;
  if (status) filter.status = status;
  const all = (await sx.repo.find("orders", filter, { limit: 5000 })).items;
  const fromD = V.date(from, { name: "from" });
  const toD = V.date(to, { name: "to" });
  const rows = all.filter((o) => (!fromD || new Date(o.createdAt) >= new Date(fromD.getTime() - 86399999)) && (!toD || new Date(o.createdAt) <= toD));
  const byStatus = {};
  const bySupplier = new Map();
  let deliveredSpendPaise = 0;
  let inFlightPaise = 0;
  for (const o of rows) {
    byStatus[o.status] = (byStatus[o.status] || 0) + 1;
    const s = bySupplier.get(o.supplierId) || { supplierId: o.supplierId, orders: 0, delivered: 0, deliveredSpendPaise: 0 };
    s.orders += 1;
    if (o.status === "delivered") {
      s.delivered += 1;
      s.deliveredSpendPaise += o.totals.landedTotalPaise;
      deliveredSpendPaise += o.totals.landedTotalPaise;
    } else if (["sent", "accepted", "in_production", "shipped"].includes(o.status)) inFlightPaise += o.totals.landedTotalPaise;
    bySupplier.set(o.supplierId, s);
  }
  const suppliers = [];
  for (const s of bySupplier.values()) suppliers.push({ ...s, supplierName: ((await sx.repo.get("profiles", s.supplierId)) || {}).name || "Supplier" });
  suppliers.sort((a, b) => b.deliveredSpendPaise - a.deliveredSpendPaise || a.supplierName.localeCompare(b.supplierName));
  const page = rows.slice(skip, skip + limit);
  return {
    items: await Promise.all(page.map((o) => merchantView(sx, o))),
    total: rows.length,
    summary: { orders: rows.length, byStatus, deliveredSpendPaise, inFlightPaise, suppliers, basis: "Spend counts delivered orders at their landed total; in-flight is sent, accepted, in production or shipped." },
  };
}

module.exports = {
  checkTransition,
  assertTransition,
  createOrder,
  listForMerchant,
  getForMerchant,
  listForSupplier,
  getForSupplier,
  transition,
  updateMilestone,
  deliver,
  postStockIn,
  procurementHistory,
};
