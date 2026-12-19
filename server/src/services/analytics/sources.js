/**
 * Read-only data access for the dashboards. Works on any commerce context:
 * the memory repository (tests, COMMERCE_STORE=memory) and the Mongo one.
 * Anything the repository interface does not expose (listing events) is read
 * directly from the memory tables or the Mongoose model. Every reader reports
 * `truncated` when it hit its safety cap, so the dashboards can say so.
 */
const { DAY_MS } = require("./stats");

const PAGE = 500;
const MAX_ROWS = 20_000;
const MAX_EVENTS = 200_000;

const str = (v) => (v === undefined || v === null ? undefined : String(v));

function slimEvent(e) {
  return {
    type: e.type,
    merchantId: str(e.merchantId),
    productId: str(e.productId),
    storeId: str(e.storeId),
    userId: str(e.userId),
    createdAt: new Date(e.createdAt),
  };
}

/** Commerce events (view, try_on, shortlist, reservation, collected). */
async function loadEvents(ctx, { merchantId, since } = {}) {
  if (ctx.repo._tables && Array.isArray(ctx.repo._tables.events)) {
    const rows = ctx.repo._tables.events
      .filter((e) => (!merchantId || String(e.merchantId) === String(merchantId)) && (!since || new Date(e.createdAt) >= since))
      .map(slimEvent);
    return { items: rows, truncated: false };
  }
  const { Event } = require("../../models/commerce");
  const q = {};
  if (merchantId) q.merchantId = merchantId;
  if (since) q.createdAt = { $gte: since };
  const rows = await Event.find(q).select("type merchantId productId storeId userId createdAt").sort({ createdAt: -1 }).limit(MAX_EVENTS).lean();
  return { items: rows.map(slimEvent), truncated: rows.length >= MAX_EVENTS };
}

async function pageAll(fetchPage) {
  const items = [];
  let total = Infinity;
  while (items.length < Math.min(total, MAX_ROWS)) {
    const res = await fetchPage(items.length, Math.min(PAGE, MAX_ROWS - items.length));
    total = res.total;
    if (!res.items.length) break;
    items.push(...res.items);
  }
  return { items, truncated: total > items.length };
}

const slimReservation = (r) => ({
  id: str(r._id),
  merchantId: str(r.merchantId),
  customerId: str(r.customerId),
  productId: str(r.productId),
  variantId: str(r.variantId),
  storeId: str(r.storeId),
  qty: Number(r.qty) || 1,
  status: r.status,
  demo: Boolean(r.demo),
  createdAt: new Date(r.createdAt),
  collectedAt: r.collectedAt ? new Date(r.collectedAt) : null,
});

/** Reservation records (all statuses). Not filtered by date: callers need collectedAt too. */
async function loadReservations(ctx, { merchantId } = {}) {
  const { items, truncated } = await pageAll((skip, limit) => ctx.repo.listReservations({ merchantId, skip, limit }));
  return { items: items.map(slimReservation), truncated };
}

/** Stock movements with reason "return" in the period. */
async function loadReturnMovements(ctx, { merchantId, since }) {
  const { items, truncated } = await pageAll((skip, limit) => ctx.repo.listMovements({ merchantId, since, reasons: ["return"], skip, limit }));
  return {
    items: items.map((m) => ({ variantId: str(m.variantId), storeId: str(m.storeId), delta: Number(m.delta) || 0, createdAt: new Date(m.createdAt) })),
    truncated,
  };
}

async function loadStores(ctx, merchantId) {
  const stores = await ctx.repo.listStores({ merchantId });
  return stores.map((s) => ({ id: str(s._id), name: s.name, active: s.active !== false, demo: Boolean(s.demo) }));
}

async function loadInventory(ctx, merchantId) {
  const rows = await ctx.repo.listInventory({ merchantId });
  return rows.map((r) => ({
    variantId: str(r.variantId),
    storeId: str(r.storeId),
    onHand: Number(r.onHand) || 0,
    reserved: Number(r.reserved) || 0,
    lowStockThreshold: Number.isFinite(r.lowStockThreshold) ? r.lowStockThreshold : 3,
  }));
}

async function loadVariants(ctx, merchantId) {
  const vs = await ctx.repo.listVariants({ merchantId });
  return vs.map((v) => ({ id: str(v._id), productId: str(v.productId), sku: v.sku, size: v.size, color: v.color }));
}

/** Names for a set of product ids, scoped to the merchant. Does not load images. */
async function loadProductNames(ctx, merchantId, ids) {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const out = new Map();
  if (!unique.length) return { names: out, demo: false };
  let demo = false;
  if (ctx.repo.kind === "mongo") {
    const { Product } = require("../../models/commerce");
    const rows = await Product.find({ merchantId, _id: { $in: unique } }).select("name demo").lean();
    for (const p of rows) {
      out.set(String(p._id), p.name);
      if (p.demo) demo = true;
    }
  } else {
    const { items } = await ctx.repo.findProducts({ merchantId, ids: unique }, { limit: unique.length });
    for (const p of items) {
      out.set(String(p._id), p.name);
      if (p.demo) demo = true;
    }
  }
  return { names: out, demo };
}

/** Whether the merchant has any demo-flagged product (for the "Demo data" label). */
async function merchantHasDemoProducts(ctx, merchantId) {
  if (ctx.repo.kind === "mongo") {
    const { Product } = require("../../models/commerce");
    return Boolean(await Product.exists({ merchantId, demo: true }));
  }
  const { items } = await ctx.repo.findProducts({ merchantId }, { limit: 1000 });
  return items.some((p) => p.demo);
}

module.exports = {
  DAY_MS,
  loadEvents,
  loadReservations,
  loadReturnMovements,
  loadStores,
  loadInventory,
  loadVariants,
  loadProductNames,
  merchantHasDemoProducts,
};
