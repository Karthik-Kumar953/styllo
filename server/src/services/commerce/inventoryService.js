const { E } = require("./errors");
const { str, int, oneOf, isPlainObject } = require("./validate");
const { isId, availableOf, DAY_MS } = require("./util");
const { computeReorderSuggestions, WINDOW_DAYS } = require("./reorder");

const REASONS = ["stock_in", "stock_out", "adjustment", "return", "damaged", "transfer_in", "transfer_out"];
const INBOUND = ["stock_in", "return", "transfer_in"];
const OUTBOUND = ["stock_out", "damaged", "transfer_out"];
const KEY_RE = /^[A-Za-z0-9:._-]{8,128}$/;
const MAX_DELTA = 1_000_000;

const viewRow = (r) => ({ onHand: r.onHand, reserved: r.reserved, available: availableOf(r), lowStockThreshold: r.lowStockThreshold });

async function loadVariantAndStore(ctx, merchantId, variantId, storeId) {
  const variant = isId(variantId) ? await ctx.repo.getVariant(variantId) : null;
  if (!variant || variant.merchantId !== String(merchantId)) throw E.notFound("Variant");
  const store = isId(storeId) ? await ctx.repo.getStore(storeId) : null;
  if (!store || store.merchantId !== String(merchantId)) throw E.notFound("Store");
  return { variant, store };
}

const inflightKeys = new Map(); // "merchantId|key" -> Promise: serialises same-key movements inside this process

/**
 * The one place stock changes. Steps:
 *  1. claim the idempotency key by inserting the ledger row (unique per merchant). When the repository supports
 *     `markMovementApplied` the row is written with applied:false;
 *  2. apply the change with a conditional atomic update (never below zero, never
 *     below what is reserved), then mark the row applied;
 *  3. if the update is refused, delete the unclaimed ledger row and fail.
 * Replays with the same key return the original movement and change nothing, EXCEPT a row still marked
 * applied:false (the process died between steps 1 and 2): the replay finishes the change exactly once.
 * Without `markMovementApplied` (older repositories) the marker does not exist and a crash between 1 and 2 can
 * still lose the change; reconcile reports such rows as ledger/inventory drift.
 */
async function postMovement(ctx, args) {
  const lockKey = `${args.merchantId}|${args.idempotencyKey}`;
  const prev = inflightKeys.get(lockKey) || Promise.resolve();
  const run = prev.catch(() => {}).then(() => postMovementOnce(ctx, args));
  inflightKeys.set(lockKey, run);
  try {
    return await run;
  } finally {
    if (inflightKeys.get(lockKey) === run) inflightKeys.delete(lockKey);
  }
}

async function postMovementOnce(ctx, { merchantId, variantId, storeId, delta, reservedDelta = 0, reason, note, actorId, idempotencyKey, refType, refId }) {
  const { repo } = ctx;
  const canMark = typeof repo.markMovementApplied === "function";
  const sameRequest = (m) => m.variantId === String(variantId) && m.storeId === String(storeId) && m.delta === delta && m.reason === reason;
  const refuse = async (movement) => {
    await repo.deleteMovement(movement._id);
    const current = await repo.getInventoryRow(variantId, storeId);
    throw E.conflict("insufficient_stock", "Not enough unreserved stock for this change.", {
      available: availableOf(current),
      onHand: current ? current.onHand : 0,
      reserved: current ? current.reserved : 0,
    });
  };
  const replay = async (m) => {
    if (!sameRequest(m)) throw E.conflict("idempotency_conflict", "This idempotency key was already used for a different adjustment.");
    if (canMark && m.applied === false) {
      // The claim was written but the stock change never completed: finish it now.
      const done = await repo.applyInventoryDelta({ merchantId, variantId, storeId, onHand: delta, reserved: reservedDelta });
      if (!done) return refuse(m);
      await repo.markMovementApplied(m._id);
      return { movement: { ...m, applied: true }, inventory: viewRow(done), duplicate: false, recovered: true };
    }
    const row = await repo.getInventoryRow(variantId, storeId);
    return { movement: m, inventory: viewRow(row || { onHand: 0, reserved: 0 }), duplicate: true };
  };

  const prior = await repo.getMovementByKey(merchantId, idempotencyKey);
  if (prior) return replay(prior);

  let movement;
  try {
    movement = await repo.insertMovement({
      merchantId: String(merchantId),
      variantId: String(variantId),
      storeId: String(storeId),
      delta,
      reason,
      note: note || "",
      actorId: actorId ? String(actorId) : undefined,
      idempotencyKey,
      refType,
      refId,
      ...(canMark ? { applied: false } : {}),
      createdAt: ctx.now(),
    });
  } catch (err) {
    if (err.code === "duplicate") return replay(await repo.getMovementByKey(merchantId, idempotencyKey));
    throw err;
  }

  let row;
  try {
    row = await repo.applyInventoryDelta({ merchantId, variantId, storeId, onHand: delta, reserved: reservedDelta });
  } catch (err) {
    // The update threw. With the applied marker the claim stays (applied:false) so a retry finishes the change;
    // without it the claim is withdrawn so a retry starts clean rather than being mistaken for a finished change.
    if (!canMark) await repo.deleteMovement(movement._id).catch(() => {});
    throw err;
  }
  if (!row) return refuse(movement);
  if (canMark) await repo.markMovementApplied(movement._id);
  return { movement, inventory: viewRow(row), duplicate: false };
}

function parseAdjust(body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const reason = oneOf(body.reason, REASONS, { name: "reason", required: true });
  let delta = int(body.delta, { name: "delta", min: -MAX_DELTA, max: MAX_DELTA, required: true });
  if (delta === 0) throw E.badRequest("delta must not be zero.");
  if (INBOUND.includes(reason) && delta < 0) throw E.badRequest(`${reason} needs a positive delta.`);
  if (OUTBOUND.includes(reason) && delta > 0) delta = -delta; // outbound reasons accept a plain quantity
  const idempotencyKey = str(body.idempotencyKey, { name: "idempotencyKey", required: true, max: 128, pattern: KEY_RE });
  const note = str(body.note, { name: "note", max: 300 });
  return { reason, delta, idempotencyKey, note };
}

async function adjustStock(ctx, merchantId, actorId, body) {
  const parsed = parseAdjust(body);
  const { variant, store } = await loadVariantAndStore(ctx, merchantId, body.variantId, body.storeId);
  return postMovement(ctx, { merchantId, variantId: variant._id, storeId: store._id, actorId, ...parsed });
}

async function setThreshold(ctx, merchantId, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const lowStockThreshold = int(body.lowStockThreshold, { name: "lowStockThreshold", min: 0, max: 100000, required: true });
  const { variant, store } = await loadVariantAndStore(ctx, merchantId, body.variantId, body.storeId);
  const row = await ctx.repo.upsertThreshold({ merchantId, variantId: variant._id, storeId: store._id, lowStockThreshold });
  return viewRow(row);
}

async function listInventory(ctx, merchantId, { storeId, lowStock }) {
  if (storeId !== undefined && !isId(storeId)) throw E.badRequest("storeId is invalid.");
  const rows = await ctx.repo.listInventory({ merchantId, storeId });
  const [variants, stores] = await Promise.all([ctx.repo.listVariants({ merchantId }), ctx.repo.listStores({ merchantId })]);
  const vById = new Map(variants.map((v) => [v._id, v]));
  const sById = new Map(stores.map((s) => [s._id, s]));
  const { items: products } = await ctx.repo.findProducts({ merchantId }, { limit: 5000 });
  const pById = new Map(products.map((p) => [p._id, p]));
  let out = rows
    .filter((r) => vById.has(r.variantId))
    .map((r) => {
      const v = vById.get(r.variantId);
      const p = pById.get(v.productId);
      const s = sById.get(r.storeId);
      return {
        variantId: r.variantId,
        productId: v.productId,
        sku: v.sku,
        productName: p ? p.name : "",
        size: v.size || "",
        color: v.color || "",
        storeId: r.storeId,
        storeName: s ? s.name : "",
        onHand: r.onHand,
        reserved: r.reserved,
        available: availableOf(r),
        lowStockThreshold: r.lowStockThreshold,
        demo: Boolean(v.demo),
      };
    });
  if (lowStock) out = out.filter((r) => r.available <= r.lowStockThreshold);
  out.sort((a, b) => a.productName.localeCompare(b.productName) || a.sku.localeCompare(b.sku) || a.storeName.localeCompare(b.storeName));
  return out;
}

async function listMovements(ctx, merchantId, { variantId, storeId, skip, limit }) {
  if ((variantId && !isId(variantId)) || (storeId && !isId(storeId))) throw E.badRequest("variantId or storeId is invalid.");
  const { items, total } = await ctx.repo.listMovements({ merchantId, variantId, storeId, skip, limit });
  const variants = await ctx.repo.listVariants({ merchantId, ids: [...new Set(items.map((m) => m.variantId))] });
  const sku = new Map(variants.map((v) => [v._id, v.sku]));
  return { items: items.map((m) => ({ ...m, sku: sku.get(m.variantId) || "" })), total };
}

async function reorderSuggestions(ctx, merchantId, { leadTimeDays = 7 } = {}) {
  const lead = int(leadTimeDays, { name: "leadTimeDays", min: 1, max: 180 });
  const now = ctx.now();
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const [variants, inventoryRows, earliest, mv] = await Promise.all([
    ctx.repo.listVariants({ merchantId }),
    ctx.repo.listInventory({ merchantId }),
    ctx.repo.earliestMovementAt(merchantId),
    ctx.repo.listMovements({ merchantId, since, reasons: ["stock_out"], limit: 20000 }),
  ]);
  const { items: products } = await ctx.repo.findProducts({ merchantId }, { limit: 5000 });
  const items = computeReorderSuggestions({
    variants,
    products,
    inventoryRows,
    movements: mv.items,
    earliestMovementAt: earliest ? new Date(earliest) : null,
    now,
    leadTimeDays: lead,
  });
  return { items, windowDays: WINDOW_DAYS, leadTimeDays: lead };
}

module.exports = { REASONS, postMovement, adjustStock, setThreshold, listInventory, listMovements, reorderSuggestions, viewRow };
