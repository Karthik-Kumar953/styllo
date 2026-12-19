const { E } = require("./errors");
const { int, str, oneOf, isPlainObject } = require("./validate");
const { isId, DAY_MS } = require("./util");
const { postMovement } = require("./inventoryService");
const { ACTIVE_RESERVATION } = require("./productService");

const HOLD_HOURS = 24;
const MAX_ACTIVE_PER_CUSTOMER = 10;
const MAX_QTY = 10;
const PURGE_AFTER_DAYS = 180;
const LAZY_SWEEP_MS = 5000;
const HOLD_RETRY_DELAYS_MS = [15, 30, 60];
const KEY_RE = /^[A-Za-z0-9:._-]{8,128}$/;

const TRANSITIONS = {
  confirmed: ["held"],
  ready: ["held", "confirmed"],
  collected: ACTIVE_RESERVATION,
  cancelled: ACTIVE_RESERVATION,
};

const view = (r) => ({
  _id: r._id,
  merchantId: r.merchantId,
  customerId: r.customerId,
  productId: r.productId,
  variantId: r.variantId,
  storeId: r.storeId,
  qty: r.qty,
  status: r.status,
  expiresAt: r.expiresAt,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  collectedAt: r.collectedAt || null,
  cancelledAt: r.cancelledAt || null,
  cancelledBy: r.cancelledBy || null,
  snapshot: r.snapshot ? { ...r.snapshot, price: r.snapshot.price / 100, pricePaise: r.snapshot.price, currency: "INR" } : {},
  demo: Boolean(r.demo),
});

const joinAddress = (a) => (a ? [a.line1, a.line2, a.city].map((x) => (typeof x === "string" ? x.trim() : "")).filter(Boolean).join(", ") : "");

/**
 * Display-only fields layered on top of `view`: product/variant/store names for the customer, plus the customer's
 * display name for the merchant. Live records win; the reservation's own snapshot is the fallback so a deleted
 * product or store still shows what was reserved (`itemListed: false` lets the UI say it is gone). One batched
 * lookup per collection regardless of page size. A live record from a different merchant is ignored.
 * Customer email/phone are never read here, and `forMerchant` is the only mode that adds `customerName` (and the only
 * one that omits `customerId`: the customer's own views keep it).
 */
async function present(ctx, rows, { forMerchant = false } = {}) {
  if (!rows.length) return [];
  const uniq = (key) => [...new Set(rows.map((r) => r[key]).filter(Boolean).map(String))];
  const [{ items: products }, variants, stores] = await Promise.all([
    ctx.repo.findProducts({ ids: uniq("productId") }, { skip: 0, limit: rows.length }),
    ctx.repo.listVariants({ ids: uniq("variantId") }),
    ctx.repo.listStores({ ids: uniq("storeId") }),
  ]);
  const byId = (list) => new Map(list.map((x) => [String(x._id), x]));
  const P = byId(products);
  const V = byId(variants);
  const S = byId(stores);
  return rows.map((r) => {
    const own = (x) => (x && x.merchantId === r.merchantId ? x : null);
    const p = own(P.get(String(r.productId)));
    const v = own(V.get(String(r.variantId)));
    const st = own(S.get(String(r.storeId)));
    const snap = r.snapshot || {};
    const out = {
      ...view(r),
      productName: (p && p.name) || snap.productName || "",
      variant: {
        size: (v && v.size) || snap.size || "",
        color: (v && v.color) || snap.color || "",
        sku: (v && v.sku) || snap.sku || "",
      },
      storeName: (st && st.name) || snap.storeName || "",
      storeCity: (st && st.address && st.address.city) || "",
      storeAddress: joinAddress(st && st.address),
      itemListed: Boolean(p && v),
    };
    if (forMerchant) {
      out.customerName = snap.customerName || "";
      delete out.customerId; // the merchant sees a display name, never the customer account id
    }
    return out;
  });
}

const presentOne = async (ctx, row, opts) => (await present(ctx, [row], opts))[0];

const RELEASE_ATTEMPTS = 3;

/**
 * Give a reservation's held units back to the shelf. Call only after winning its status transition.
 * Retries transient (thrown) failures. A refused release (the counter already holds fewer units than the
 * reservation, i.e. drift) is not retryable: it is logged, the reservation is flagged `holdReleaseFailed`
 * (best effort, kept only where the repository stores the field) and the function returns false so the
 * caller/reconcile can see it. Returns true when the units were released.
 */
async function releaseHold(ctx, r) {
  let lastErr = null;
  for (let i = 0; i < RELEASE_ATTEMPTS; i += 1) {
    try {
      const row = await ctx.repo.applyInventoryDelta({ merchantId: r.merchantId, variantId: r.variantId, storeId: r.storeId, reserved: -r.qty });
      if (row) return true;
      lastErr = null;
      break; // refused, not transient
    } catch (err) {
      lastErr = err;
    }
  }
  console.error(`[commerce] Could not release ${r.qty} reserved units for reservation ${r._id}${lastErr ? `: ${lastErr.message}` : ""}. Run the reconcile dry run.`);
  try {
    await ctx.repo.transitionReservation(r._id, [r.status], { holdReleaseFailed: true });
  } catch {
    /* best effort */
  }
  return false;
}

function terminalPatch(status, by, now) {
  return {
    status,
    cancelledAt: now,
    cancelledBy: by,
    purgeAt: new Date(now.getTime() + PURGE_AFTER_DAYS * DAY_MS),
  };
}

/** Expire every overdue active reservation and release its stock. Returns how many. */
async function sweepExpired(ctx) {
  const now = ctx.now();
  ctx.lastSweepAt = now.getTime();
  let count = 0;
  for (;;) {
    const { items } = await ctx.repo.listReservations({ statuses: ACTIVE_RESERVATION, expiresBefore: now, limit: 200 });
    if (!items.length) break;
    let progressed = 0;
    for (const r of items) {
      const won = await ctx.repo.transitionReservation(r._id, ACTIVE_RESERVATION, terminalPatch("expired", "expiry", now));
      if (won) {
        await releaseHold(ctx, won);
        count += 1;
        progressed += 1;
      }
    }
    if (!progressed || items.length < 200) break;
  }
  return count;
}

/** Cheap guard for read paths: sweeps at most every few seconds. */
async function lazySweep(ctx) {
  if (ctx.now().getTime() - ctx.lastSweepAt < LAZY_SWEEP_MS) return 0;
  return sweepExpired(ctx);
}

function startSweeper(ctx, { intervalMs = 60_000, canRun = () => true } = {}) {
  const timer = setInterval(() => {
    if (!canRun()) return;
    sweepExpired(ctx).catch((e) => console.error("[commerce] Expiry sweep failed:", e.message));
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

async function recordEvent(ctx, type, { merchantId, productId, storeId, userId }) {
  try {
    await ctx.repo.insertEvent({ type, merchantId, productId, storeId, userId, createdAt: ctx.now() });
  } catch (err) {
    console.error("[commerce] Could not record event:", err.message);
  }
}

async function createReservation(ctx, customer, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const qty = int(body.qty === undefined ? 1 : body.qty, { name: "qty", min: 1, max: MAX_QTY, required: true });
  const idempotencyKey = str(body.idempotencyKey, { name: "idempotencyKey", required: true, max: 128, pattern: KEY_RE });
  const { variantId, storeId } = body;
  if (!isId(variantId) || !isId(storeId)) throw E.badRequest("variantId and storeId are required.");
  const customerId = String(customer._id);

  /** A reservation already stored under this customer's key is replayed; a key reused for different data is refused. */
  const replay = async (prior) => {
    if (prior.variantId !== variantId || prior.storeId !== storeId || prior.qty !== qty) {
      throw E.conflict("idempotency_conflict", "This idempotency key was already used for a different reservation.");
    }
    return { reservation: await presentOne(ctx, prior), duplicate: true };
  };

  const prior = await ctx.repo.getReservationByKey(customerId, idempotencyKey);
  if (prior) return replay(prior);

  const variant = await ctx.repo.getVariant(variantId);
  const product = variant ? await ctx.repo.getProduct(variant.productId) : null;
  if (!variant || !product || product.status !== "published") throw E.notFound("Product");
  const store = await ctx.repo.getStore(storeId);
  if (!store || !store.active || store.merchantId !== variant.merchantId) throw E.notFound("Store");

  await sweepExpired(ctx); // overdue holds must not block this one
  const { total: activeCount } = await ctx.repo.listReservations({ customerId, statuses: ACTIVE_RESERVATION, limit: 1 });
  if (activeCount >= MAX_ACTIVE_PER_CUSTOMER) {
    throw E.conflict("reservation_limit", `You can hold at most ${MAX_ACTIVE_PER_CUSTOMER} reservations at once.`);
  }

  const tryHold = () => ctx.repo.applyInventoryDelta({ merchantId: variant.merchantId, variantId, storeId, reserved: qty });
  let held = await tryHold();
  // Simultaneous replays of one key each hold units before the first one stores its reservation; the losers give
  // theirs back a moment later. A refused hold may therefore only be a sibling's transient hold: re-check the key
  // (and retry the hold) a few times before reporting the stock as gone. Genuine shortages cost at most ~105 ms.
  for (let i = 0; !held && i < HOLD_RETRY_DELAYS_MS.length; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, HOLD_RETRY_DELAYS_MS[i]));
    const sibling = await ctx.repo.getReservationByKey(customerId, idempotencyKey);
    if (sibling) return replay(sibling);
    held = await tryHold();
  }
  if (!held) throw E.conflict("insufficient_stock", "This item is no longer available in that quantity at this store.");

  const now = ctx.now();
  let reservation;
  try {
    reservation = await ctx.repo.createReservation({
      merchantId: variant.merchantId,
      customerId,
      productId: product._id,
      variantId,
      storeId,
      qty,
      status: "held",
      idempotencyKey,
      expiresAt: new Date(now.getTime() + HOLD_HOURS * 3600 * 1000),
      createdAt: now,
      demo: Boolean(product.demo),
      snapshot: {
        productName: product.name,
        sku: variant.sku,
        size: variant.size || "",
        color: variant.color || "",
        price: variant.price,
        storeName: store.name,
        customerName: customer.name,
      },
    });
  } catch (err) {
    await ctx.repo.applyInventoryDelta({ merchantId: variant.merchantId, variantId, storeId, reserved: -qty });
    if (err.code === "duplicate") {
      const again = await ctx.repo.getReservationByKey(customerId, idempotencyKey);
      if (again) return replay(again);
    }
    throw err;
  }
  await recordEvent(ctx, "reservation", { merchantId: variant.merchantId, productId: product._id, storeId, userId: customerId });
  return { reservation: await presentOne(ctx, reservation), duplicate: false };
}

async function listForCustomer(ctx, customerId, { skip, limit }) {
  await lazySweep(ctx);
  const { items, total } = await ctx.repo.listReservations({ customerId, skip, limit });
  return { items: await present(ctx, items), total };
}

async function listForMerchant(ctx, merchantId, { status, storeId, skip, limit }) {
  if (status !== undefined) oneOf(status, ["held", "confirmed", "ready", "collected", "cancelled", "expired"], { name: "status" });
  if (storeId !== undefined && !isId(storeId)) throw E.badRequest("storeId is invalid.");
  await lazySweep(ctx);
  const { items, total } = await ctx.repo.listReservations({ merchantId, storeId, statuses: status ? [status] : undefined, skip, limit });
  return { items: await present(ctx, items, { forMerchant: true }), total };
}

async function cancelByCustomer(ctx, customerId, id) {
  if (!isId(id)) throw E.notFound("Reservation");
  await lazySweep(ctx);
  const r = await ctx.repo.getReservation(id);
  if (!r || r.customerId !== String(customerId)) throw E.notFound("Reservation");
  if (r.status === "cancelled") return presentOne(ctx, r);
  const won = await ctx.repo.transitionReservation(id, ACTIVE_RESERVATION, terminalPatch("cancelled", "customer", ctx.now()));
  if (!won) throw E.conflict("invalid_transition", `A ${r.status} reservation cannot be cancelled.`);
  await releaseHold(ctx, won);
  return presentOne(ctx, won);
}

async function updateStatusByMerchant(ctx, merchantId, actorId, id, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const status = oneOf(body.status, Object.keys(TRANSITIONS), { name: "status", required: true });
  if (!isId(id)) throw E.notFound("Reservation");
  await sweepExpired(ctx);
  let r;
  let won = null;
  // The transition is pinned to the status we read (compare-and-set on that exact status), so `r.status` is the true
  // previous status and a rollback restores it exactly. One re-read if another actor moved the reservation meanwhile.
  for (let attempt = 0; attempt < 2 && !won; attempt += 1) {
    r = await ctx.repo.getReservation(id);
    if (!r || r.merchantId !== String(merchantId)) throw E.notFound("Reservation");
    if (r.status === status) return presentOne(ctx, r, { forMerchant: true }); // repeat of the same action
    if (!TRANSITIONS[status].includes(r.status)) throw E.conflict("invalid_transition", `A ${r.status} reservation cannot move to ${status}.`);
    const now = ctx.now();
    let patch;
    if (status === "cancelled") patch = terminalPatch("cancelled", "merchant", now);
    else if (status === "collected") patch = { status, collectedAt: now };
    else if (status === "ready") patch = { status, expiresAt: new Date(Math.max(r.expiresAt.getTime(), now.getTime() + HOLD_HOURS * 3600 * 1000)) };
    else patch = { status };
    won = await ctx.repo.transitionReservation(id, [r.status], patch);
  }
  if (!won) throw E.conflict("invalid_transition", "The reservation changed while updating. Try again.");

  if (status === "cancelled") {
    await releaseHold(ctx, won);
  } else if (status === "collected") {
    // Reserved units become sold: onHand and reserved both drop by qty.
    try {
      await postMovement(ctx, {
        merchantId,
        variantId: won.variantId,
        storeId: won.storeId,
        delta: -won.qty,
        reservedDelta: -won.qty,
        reason: "stock_out",
        note: "Collected by customer",
        actorId,
        idempotencyKey: `reservation:${won._id}:collected`,
        refType: "reservation",
        refId: String(won._id),
      });
    } catch (err) {
      await ctx.repo.transitionReservation(id, ["collected"], { status: r.status, collectedAt: null });
      throw err;
    }
    await recordEvent(ctx, "collected", { merchantId, productId: won.productId, storeId: won.storeId, userId: won.customerId });
  }
  return presentOne(ctx, won, { forMerchant: true });
}

module.exports = {
  HOLD_HOURS,
  MAX_ACTIVE_PER_CUSTOMER,
  createReservation,
  listForCustomer,
  listForMerchant,
  cancelByCustomer,
  updateStatusByMerchant,
  sweepExpired,
  lazySweep,
  startSweeper,
  recordEvent,
  view,
  present,
};
