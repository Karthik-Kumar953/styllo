const crypto = require("crypto");
const { E, ApiError } = require("../commerce/errors");
const { str, int, oneOf, isPlainObject, EMAIL_RE } = require("../commerce/validate");
const { isId } = require("../commerce/util");
const { postMovement } = require("../commerce/inventoryService");
const { getStore } = require("./store");
const { priceCart } = require("./pricing");
const { loadCart, resolveEntries, clearCart } = require("./cartService");
const { getProvider } = require("./payments");
const { buildInvoice, renderInvoiceHtml } = require("./invoice");
const { getMerchantConfig } = require("./configService");

const ORDER_STATUSES = ["pending_payment", "paid", "packed", "shipped", "delivered", "cancelled", "refunded"];
const KEY_RE = /^[A-Za-z0-9:._-]{8,128}$/;
const HOLD_MINUTES = () => Math.max(1, Number.parseInt(process.env.STOREFRONT_HOLD_MINUTES, 10) || 15);
const MAX_ATTEMPTS = 4;
/** An order stuck in reservation.state "reserving" this long belonged to a checkout that died: it is cancelled and its holds released. */
const RESERVING_STALE_MS = () => Math.max(1000, Number.parseInt(process.env.STOREFRONT_RESERVING_STALE_MS, 10) || 5 * 60 * 1000);

const TRANSITIONS = { packed: ["paid"], shipped: ["packed"], delivered: ["shipped"], cancelled: ["pending_payment"] };
const REFUNDABLE = ["paid", "packed", "shipped", "delivered"];

/* ---------- access tokens ---------- */

const ORDER_TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;
const secondsOf = (d) => Math.floor(new Date(d).getTime() / 1000);

/**
 * The shopper's capability for one order: "<expiry>.<HMAC of order id and expiry>". The expiry (seconds, base36) is
 * the order's creation time + 30 days, so it is deterministic: nothing is stored and a checkout replay returns the
 * identical token. A token cannot be given a later expiry without the server secret.
 */
const orderToken = (secret, orderId, createdAt) => {
  const exp = secondsOf(createdAt) + ORDER_TOKEN_TTL_MS / 1000;
  const mac = crypto.createHmac("sha256", secret).update(`storefront-order:${orderId}:${exp}`).digest("base64url").slice(0, 32);
  return `${exp.toString(36)}.${mac}`;
};
function tokenMatches(secret, order, given, nowMs = Date.now()) {
  if (typeof given !== "string" || given.length > 64 || !/^[0-9a-z]{1,12}\.[A-Za-z0-9_-]{32}$/.test(given)) return false;
  const exp = Number.parseInt(given.slice(0, given.indexOf(".")), 36);
  if (!Number.isFinite(exp) || exp * 1000 <= nowMs) return false;
  const want = Buffer.from(orderToken(secret, order._id, order.createdAt));
  const got = Buffer.from(given);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/* ---------- views ---------- */

const withoutSecret = ({ clientSecret, ...rest } = {}) => rest;

function orderView(o) {
  return {
    _id: o._id,
    orderNo: o.orderNo,
    status: o.status,
    customer: o.customer,
    shipping: o.shipping,
    lines: o.lines.map(({ variantId, productId, name, sku, size, color, qty, unitPricePaise, linePaise, ratePercent, taxableValuePaise, gstPaise }) => ({
      variantId, productId, name, sku, size, color, qty, unitPricePaise, linePaise, ratePercent, taxableValuePaise, gstPaise,
    })),
    pricing: o.pricing,
    payment: withoutSecret(o.payment),
    refundedPaise: o.refundedPaise || 0,
    refunds: (o.refunds || []).map((r) => ({ id: r.id, amountPaise: r.amountPaise, reason: r.reason, at: r.at })),
    delivery: o.delivery || {},
    timeline: o.timeline || [],
    invoice: o.invoice && o.invoice.number ? { number: o.invoice.number, issuedAt: o.invoice.issuedAt } : null,
    holdExpiresAt: o.status === "pending_payment" && o.reservation ? o.reservation.holdExpiresAt : null,
    createdAt: o.createdAt,
    paidAt: o.paidAt || null,
    sandbox: true,
    sandboxNotice: "Sandbox — no real payments",
  };
}

/* ---------- validation ---------- */

function parseCheckout(body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const idempotencyKey = str(body.idempotencyKey, { name: "idempotencyKey", required: true, max: 128, pattern: KEY_RE });
  const c = isPlainObject(body.customer) ? body.customer : {};
  const customer = {
    name: str(c.name, { name: "customer.name", required: true, min: 2, max: 100 }),
    email: str(c.email, { name: "customer.email", required: true, max: 254, lower: true }),
    phone: str(c.phone, { name: "customer.phone", max: 20, pattern: /^[0-9+\-\s()]{7,20}$/ }) || "",
  };
  if (!EMAIL_RE.test(customer.email)) throw E.badRequest("customer.email is not valid.");
  const s = isPlainObject(body.shipping) ? body.shipping : {};
  const shipping = {
    name: str(s.name, { name: "shipping.name", max: 100 }) || customer.name,
    line1: str(s.line1, { name: "shipping.line1", required: true, max: 200 }),
    line2: str(s.line2, { name: "shipping.line2", max: 200 }) || "",
    city: str(s.city, { name: "shipping.city", required: true, max: 80 }),
    state: str(s.state, { name: "shipping.state", required: true, max: 60 }),
    pincode: str(s.pincode, { name: "shipping.pincode", required: true, pattern: /^[1-9][0-9]{5}$/ }),
  };
  const provider = body.payment === undefined ? "sandbox" : isPlainObject(body.payment) ? str(body.payment.provider, { name: "payment.provider", max: 30, lower: true }) || "sandbox" : null;
  if (provider === null) throw E.badRequest("payment must be an object.");
  return { idempotencyKey, customer, shipping, provider };
}

/* ---------- stock helpers (all stock changes go through the commerce primitives) ---------- */

/** Hold stock for every line, one store per line. All or nothing. */
async function reserveLines(ctx, merchantId, pricedLines, entries, { onHeld } = {}) {
  const stockOf = new Map(entries.map((e) => [e.variantId, e.stock]));
  const held = [];
  try {
    for (const line of pricedLines) {
      let storeId = null;
      for (const cand of (stockOf.get(line.variantId) || []).filter((c) => c.available >= line.qty)) {
        const row = await ctx.repo.applyInventoryDelta({ merchantId, variantId: line.variantId, storeId: cand.storeId, reserved: line.qty });
        if (row) {
          storeId = cand.storeId;
          break;
        }
      }
      if (!storeId) throw E.conflict("insufficient_stock", `"${line.name}" is no longer available in that quantity.`, { variantId: line.variantId, name: line.name });
      held.push({ ...line, storeId });
      if (onHeld) await onHeld(held); // persist progress so a crash mid-way can still release what was taken
    }
  } catch (err) {
    await releaseLines(ctx, merchantId, held);
    throw err;
  }
  return held;
}

async function releaseLines(ctx, merchantId, lines) {
  for (const l of lines) {
    if (!l.storeId) continue;
    const row = await ctx.repo.applyInventoryDelta({ merchantId, variantId: l.variantId, storeId: l.storeId, reserved: -l.qty });
    if (!row) console.error(`[storefront] Could not release ${l.qty} reserved units of ${l.variantId}.`);
  }
}

/** Reserved units become sold: onHand and reserved both drop (same movement the reservation flow uses on collection). */
async function convertToSold(ctx, order) {
  for (let i = 0; i < order.lines.length; i += 1) {
    const l = order.lines[i];
    await postMovement(ctx, {
      merchantId: order.merchantId, variantId: l.variantId, storeId: l.storeId, delta: -l.qty, reservedDelta: -l.qty, reason: "stock_out",
      note: `Online order ${order.orderNo}`, idempotencyKey: `order:${order._id}:${i}:sold`, refType: "order", refId: String(order._id),
    });
  }
}

async function restock(ctx, order) {
  for (let i = 0; i < order.lines.length; i += 1) {
    const l = order.lines[i];
    await postMovement(ctx, {
      merchantId: order.merchantId, variantId: l.variantId, storeId: l.storeId, delta: l.qty, reason: "adjustment",
      note: `Restock: full refund of online order ${order.orderNo}`, idempotencyKey: `order:${order._id}:${i}:restock`, refType: "order", refId: String(order._id),
    });
  }
}

const stamp = (ctx, status, by, note) => ({ status, at: ctx.now(), by, ...(note ? { note } : {}) });

/* ---------- lifecycle ---------- */

/** Cancel overdue unpaid orders and give their stock back. Safe to call anywhere. Returns how many. */
async function expirePending(ctx, { merchantId } = {}) {
  const store = getStore(ctx);
  const filter = { status: "pending_payment", "reservation.state": "held", "reservation.holdExpiresAt": { $lte: ctx.now() } };
  if (merchantId) filter.merchantId = String(merchantId);
  const { items } = await store.find("orders", filter, { limit: 200 });
  let n = 0;
  for (const o of items) {
    const won = await store.update("orders", { _id: o._id, status: "pending_payment" }, {
      set: { status: "cancelled", cancelReason: "payment_timeout", reservation: { ...o.reservation, state: "released" }, payment: { ...withoutSecret(o.payment), status: "canceled" } },
      push: { timeline: stamp(ctx, "cancelled", "system", "Payment window expired") },
    });
    if (won) {
      await releaseLines(ctx, o.merchantId, o.lines);
      n += 1;
    }
  }
  // Checkouts that died between claiming the order and holding all its stock: release whatever was recorded as held.
  const staleFilter = { status: "pending_payment", "reservation.state": "reserving", createdAt: { $lte: new Date(ctx.now().getTime() - RESERVING_STALE_MS()) } };
  if (merchantId) staleFilter.merchantId = String(merchantId);
  const { items: stale } = await store.find("orders", staleFilter, { limit: 200 });
  for (const o of stale) {
    const won = await store.update("orders", { _id: o._id, status: "pending_payment", "reservation.state": "reserving" }, {
      set: { status: "cancelled", cancelReason: "checkout_interrupted", reservation: { ...o.reservation, state: "released" }, payment: { ...withoutSecret(o.payment), status: "canceled" } },
      push: { timeline: stamp(ctx, "cancelled", "system", "Checkout was interrupted before stock was fully held") },
    });
    if (won) {
      await releaseLines(ctx, o.merchantId, o.heldLines || []);
      n += 1;
    }
  }
  return n;
}

/**
 * Retry stock work that failed after money state was already final, then report what is still open.
 *   stockSyncPending  paid order whose reserved units were not yet turned into sold units (convertToSold)
 *   restockPending    fully refunded unshipped order whose units were not yet put back (restock)
 * Both operations are idempotent per order line (ledger keys), so running this repeatedly or concurrently is safe.
 * Returns { converted, restocked, stillPending }.
 */
async function recoverStockSync(ctx, { merchantId } = {}) {
  const store = getStore(ctx);
  const out = { converted: 0, restocked: 0, stillPending: 0 };
  const base = merchantId ? { merchantId: String(merchantId) } : {};
  const { items: toConvert } = await store.find("orders", { ...base, stockSyncPending: true }, { limit: 200 });
  for (const o of toConvert) {
    try {
      await convertToSold(ctx, o);
      await store.update("orders", { _id: o._id }, { set: { stockSyncPending: false, stockSyncError: null } });
      out.converted += 1;
    } catch (err) {
      out.stillPending += 1;
      await store.update("orders", { _id: o._id }, { set: { stockSyncError: String(err.message).slice(0, 200) } });
    }
  }
  const { items: toRestock } = await store.find("orders", { ...base, restockPending: true }, { limit: 200 });
  for (const o of toRestock) {
    try {
      await restock(ctx, o);
      await store.update("orders", { _id: o._id }, { set: { restockPending: false, restockError: null } });
      out.restocked += 1;
    } catch (err) {
      out.stillPending += 1;
      await store.update("orders", { _id: o._id }, { set: { restockError: String(err.message).slice(0, 200) } });
    }
  }
  return out;
}

/** One pass of everything the background sweeper does for storefront orders. */
async function sweepOrders(ctx, opts) {
  const expired = await expirePending(ctx, opts);
  const recovered = await recoverStockSync(ctx, opts);
  return { expired, ...recovered };
}

function replay(secret, order, existed) {
  return { order: orderView(order), orderToken: orderToken(secret, order._id, order.createdAt), paymentIntent: order.payment, duplicate: existed };
}

async function checkout(ctx, config, cartId, body, { secret }) {
  const store = getStore(ctx);
  const input = parseCheckout(body);
  const provider = getProvider(input.provider);
  const merchantId = config.merchantId;

  const prior = await store.findOne("orders", { merchantId, idempotencyKey: input.idempotencyKey });
  if (prior) {
    if (prior.cartId !== cartId) throw E.conflict("idempotency_conflict", "This idempotency key was already used for a different checkout.");
    return replay(secret, prior, true);
  }
  await expirePending(ctx, { merchantId });

  const cart = await loadCart(ctx, config, cartId);
  if (!cart || !cart.lines.length) throw E.unprocessable("empty_cart", "Your cart is empty.");
  const entries = await resolveEntries(ctx, config, cart.lines);
  const bad = entries.filter((e) => !e.variant);
  if (bad.length) throw E.conflict("cart_changed", "Some items in your cart are no longer available. Review your cart.", { variantIds: bad.map((e) => e.variantId) });
  const short = entries.filter((e) => !e.stock.some((s) => s.available >= e.qty));
  if (short.length) throw E.conflict("insufficient_stock", `"${short[0].product.name}" is no longer available in that quantity.`, { variantIds: short.map((e) => e.variantId) });

  // Prices are recomputed here from the catalog; the request never carries any.
  const pricing = priceCart(entries, config);
  const { lines: pricedLines, ...totals } = pricing;
  const orderSeq = await store.nextSeq(`order:${merchantId}`);
  const orderNo = `ORD-${String(orderSeq).padStart(6, "0")}`;
  const holdExpiresAt = new Date(ctx.now().getTime() + HOLD_MINUTES() * 60 * 1000);

  // 1. Claim the idempotency key by inserting the order; a concurrent twin gets a duplicate and replays.
  let order;
  try {
    order = await store.insert("orders", {
      merchantId, slug: config.slug, orderNo, orderSeq, idempotencyKey: input.idempotencyKey, cartId, status: "pending_payment",
      customer: input.customer, shipping: input.shipping, lines: pricedLines, pricing: totals, refundedPaise: 0, refunds: [],
      payment: { provider: provider.name, status: "pending", amountPaise: totals.totalPaise, currency: "INR" },
      reservation: { state: "reserving", holdExpiresAt }, timeline: [stamp(ctx, "pending_payment", "customer")], sandbox: true,
    });
  } catch (err) {
    if (err.code !== "duplicate") throw err;
    const twin = await store.findOne("orders", { merchantId, idempotencyKey: input.idempotencyKey });
    if (!twin) throw err;
    if (twin.cartId !== cartId) throw E.conflict("idempotency_conflict", "This idempotency key was already used for a different checkout.");
    return replay(secret, twin, true);
  }

  // 2. Hold the stock with the commerce reservation primitive. Failure removes the claim.
  let held;
  try {
    held = await reserveLines(ctx, merchantId, pricedLines, entries, {
      onHeld: (h) => store.update("orders", { _id: order._id, status: "pending_payment" }, { set: { heldLines: h.map((l) => ({ variantId: l.variantId, storeId: l.storeId, qty: l.qty, name: l.name })) } }),
    });
  } catch (err) {
    await store.remove("orders", order._id);
    throw err;
  }

  // 3. Create the (sandbox) payment intent and open the order for payment.
  const intent = provider.createIntent({ orderId: order._id, amountPaise: totals.totalPaise });
  const opened = await store.update("orders", { _id: order._id, status: "pending_payment" }, {
    set: { lines: held, reservation: { state: "held", holdExpiresAt }, payment: { provider: provider.name, status: "requires_confirmation", intentId: intent.id, clientSecret: intent.clientSecret, amountPaise: totals.totalPaise, currency: "INR" } },
  });
  if (!opened) {
    // If the stale-checkout sweep already cancelled this order it also released the holds: do not release twice.
    const now = await store.get("orders", order._id);
    if (!now || !now.reservation || now.reservation.state !== "released") await releaseLines(ctx, merchantId, held);
    throw E.conflict("checkout_failed", "Checkout could not be completed. Try again.");
  }
  return replay(secret, opened, false);
}

async function loadOrderForShopper(ctx, config, orderId, token, { secret }) {
  const o = isId(orderId) ? await getStore(ctx).get("orders", orderId) : null;
  // Wrong tenant, wrong token and unknown id are all the same 404.
  if (!o || o.merchantId !== config.merchantId || !tokenMatches(secret, o, token, ctx.now().getTime())) throw E.notFound("Order");
  return o;
}

async function getShopperOrder(ctx, config, orderId, token, opts) {
  await expirePending(ctx, { merchantId: config.merchantId });
  return orderView(await loadOrderForShopper(ctx, config, orderId, token, opts));
}

async function ensureInvoice(ctx, order) {
  if (order.invoice && order.invoice.number) return order;
  const store = getStore(ctx);
  const claim = await store.update("orders", { _id: order._id, invoice: { $exists: false } }, { set: { invoice: { status: "issuing" } } });
  if (!claim) {
    const again = await store.get("orders", order._id);
    if (again && again.invoice && again.invoice.number) return again;
    throw E.conflict("invoice_pending", "The invoice is being generated. Try again in a moment.");
  }
  const config = await getMerchantConfig(ctx, order.merchantId);
  const seq = await store.nextSeq(`invoice:${order.merchantId}`);
  const invoice = buildInvoice(order, config, { number: `INV-${String(seq).padStart(6, "0")}`, issuedAt: ctx.now() });
  return store.update("orders", { _id: order._id }, { set: { invoice } });
}

async function pay(ctx, config, orderId, token, body, { secret }) {
  const store = getStore(ctx);
  await expirePending(ctx, { merchantId: config.merchantId });
  const order = await loadOrderForShopper(ctx, config, orderId, token, { secret });
  if (order.status !== "pending_payment") {
    if (order.payment && order.payment.status === "succeeded") return { order: orderView(order), duplicate: true };
    throw E.conflict("order_not_payable", order.status === "cancelled" ? "This order was cancelled. Start a new checkout." : "This order cannot be paid.");
  }
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const provider = getProvider(order.payment.provider);
  const card = provider.parseCard(body.card, ctx.now()); // rejects anything but sandbox test cards
  const intent = { id: order.payment.intentId, amountPaise: order.payment.amountPaise };
  const result = provider.confirm(intent, card);

  if (result.status === "succeeded") {
    const won = await store.update("orders", { _id: order._id, status: "pending_payment" }, {
      set: { status: "paid", paidAt: ctx.now(), reservation: { ...order.reservation, state: "sold" }, payment: { ...withoutSecret(order.payment), status: "succeeded", chargeId: result.chargeId, last4: result.last4, brand: result.brand } },
      push: { timeline: stamp(ctx, "paid", "customer", "Sandbox payment succeeded") },
    });
    if (!won) return { order: orderView(await store.get("orders", order._id)), duplicate: true }; // a concurrent attempt or expiry decided first
    try {
      await convertToSold(ctx, won);
    } catch (err) {
      console.error(`[storefront] Stock conversion failed for order ${won.orderNo}; it will be retried by the sweeper:`, err.message);
      await store.update("orders", { _id: won._id }, { set: { stockSyncError: String(err.message).slice(0, 200), stockSyncPending: true } });
    }
    // The payment is already final; never fail the shopper because the invoice needs another try.
    const invoiced = await ensureInvoice(ctx, won).catch((err) => {
      console.error(`[storefront] Invoice for order ${won.orderNo} deferred:`, err.message);
      return won;
    });
    await clearCart(ctx, config, order.cartId);
    return { order: orderView(invoiced), duplicate: false };
  }

  const lost = await store.update("orders", { _id: order._id, status: "pending_payment" }, {
    set: { status: "cancelled", cancelReason: "payment_declined", reservation: { ...order.reservation, state: "released" }, payment: { ...withoutSecret(order.payment), status: "failed", failureCode: result.code, last4: result.last4, brand: result.brand } },
    push: { timeline: stamp(ctx, "cancelled", "customer", `Sandbox payment declined (${result.code})`) },
  });
  if (lost) await releaseLines(ctx, lost.merchantId, lost.lines);
  throw new ApiError(402, "payment_declined", "The sandbox payment was declined. Your cart is unchanged and no stock is held. No real card was charged.", { orderId: order._id, code: result.code, order: orderView(lost || order) });
}

async function cancelUnpaid(ctx, config, orderId, token, { secret }) {
  const store = getStore(ctx);
  const order = await loadOrderForShopper(ctx, config, orderId, token, { secret });
  if (order.status === "cancelled") return orderView(order);
  const won = await store.update("orders", { _id: order._id, status: "pending_payment" }, {
    set: { status: "cancelled", cancelReason: "customer_cancelled", reservation: { ...order.reservation, state: "released" }, payment: { ...withoutSecret(order.payment), status: "canceled" } },
    push: { timeline: stamp(ctx, "cancelled", "customer") },
  });
  if (!won) throw E.conflict("invalid_transition", `A ${order.status} order cannot be cancelled by the shopper.`);
  await releaseLines(ctx, won.merchantId, won.lines);
  return orderView(won);
}

/* ---------- merchant side ---------- */

async function loadMerchantOrder(ctx, merchantId, id) {
  const o = isId(id) ? await getStore(ctx).get("orders", id) : null;
  if (!o || o.merchantId !== String(merchantId)) throw E.notFound("Order");
  return o;
}

async function listOrders(ctx, merchantId, { status, skip, limit }) {
  if (status !== undefined) oneOf(status, ORDER_STATUSES, { name: "status" });
  await expirePending(ctx, { merchantId });
  const filter = { merchantId: String(merchantId) };
  if (status) filter.status = status;
  const { items, total } = await getStore(ctx).find("orders", filter, { skip, limit });
  return { items: items.map(orderView), total };
}

async function getOrder(ctx, merchantId, id) {
  await expirePending(ctx, { merchantId });
  return orderView(await loadMerchantOrder(ctx, merchantId, id));
}

async function updateStatus(ctx, merchantId, actorId, id, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const status = oneOf(body.status, Object.keys(TRANSITIONS), { name: "status", required: true });
  const order = await loadMerchantOrder(ctx, merchantId, id);
  if (order.status === status) return orderView(order); // repeat of the same action
  const set = { status };
  if (status === "shipped") {
    set.delivery = {
      ...(order.delivery || {}),
      carrier: str(body.carrier, { name: "carrier", max: 60 }) || "",
      trackingNumber: str(body.trackingNumber, { name: "trackingNumber", max: 60 }) || "",
      shippedAt: ctx.now(),
    };
  }
  if (status === "delivered") set.delivery = { ...(order.delivery || {}), deliveredAt: ctx.now() };
  if (status === "cancelled") {
    set.cancelReason = "merchant_cancelled";
    set.reservation = { ...order.reservation, state: "released" };
    set.payment = { ...withoutSecret(order.payment), status: "canceled" };
  }
  const won = await getStore(ctx).update("orders", { _id: order._id, merchantId: String(merchantId), status: { $in: TRANSITIONS[status] } }, {
    set,
    push: { timeline: stamp(ctx, status, String(actorId), str(body.note, { name: "note", max: 200 })) },
  });
  if (!won) throw E.conflict("invalid_transition", `A ${order.status} order cannot move to ${status}.${status === "cancelled" ? " Paid orders are refunded instead." : ""}`);
  if (status === "cancelled") await releaseLines(ctx, won.merchantId, won.lines);
  return orderView(won);
}

/**
 * Sandbox refund (never real money).
 *
 * Semantics (also in docs):
 *  - A refund below the remaining total is a PARTIAL refund: money only. Order status is unchanged, payment.status
 *    becomes "partially_refunded", NO stock is returned (the order does not say which units came back).
 *  - A refund equal to the remaining total is the FULL refund: status "refunded", payment.status "refunded". If the
 *    order was still "paid" or "packed" (not shipped) every line is put back on the shelf ("adjustment" movement,
 *    refType "order"); shipped/delivered orders are refunded without restocking (goods are out). Earlier partial
 *    refunds are never restocked.
 *  - The restock intent is stored on the order (restockPending) in the same write as the refund, and cleared
 *    when the movements succeed; the sweeper retries a failed restock.
 */
async function refund(ctx, merchantId, actorId, id, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const store = getStore(ctx);
  const idempotencyKey = str(body.idempotencyKey, { name: "idempotencyKey", required: true, max: 128, pattern: KEY_RE });
  const reason = str(body.reason, { name: "reason", max: 200 }) || "";
  const requested = int(body.amountPaise, { name: "amountPaise", min: 1, max: 100_000_000 });

  const prior = await store.findOne("refunds", { merchantId: String(merchantId), idempotencyKey });
  if (prior) {
    if (prior.orderId !== String(id) || (requested !== undefined && prior.amountPaise !== requested)) throw E.conflict("idempotency_conflict", "This idempotency key was already used for a different refund.");
    return { order: orderView(await loadMerchantOrder(ctx, merchantId, id)), refund: prior, duplicate: true };
  }

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const order = await loadMerchantOrder(ctx, merchantId, id);
    if (!REFUNDABLE.includes(order.status) || !order.payment || !["succeeded", "partially_refunded"].includes(order.payment.status)) {
      throw E.conflict("not_refundable", `A ${order.status} order cannot be refunded.`);
    }
    const remaining = order.pricing.totalPaise - (order.refundedPaise || 0);
    const amount = requested === undefined ? remaining : requested;
    if (amount > remaining) throw E.conflict("refund_exceeds_total", `At most ${remaining} paise can still be refunded on this order.`, { remainingPaise: remaining });
    const full = amount === remaining;

    let rec;
    try {
      rec = await store.insert("refunds", { merchantId: String(merchantId), orderId: order._id, idempotencyKey, amountPaise: amount, reason, actorId: String(actorId), sandbox: true });
    } catch (err) {
      if (err.code === "duplicate") return refund(ctx, merchantId, actorId, id, body); // a twin claimed the key: replay it
      throw err;
    }
    const result = getProvider(order.payment.provider).refund({ intentId: order.payment.intentId, amountPaise: amount, refundKey: String(rec._id) });
    const patch = {
      refundedPaise: (order.refundedPaise || 0) + amount,
      payment: { ...order.payment, status: full ? "refunded" : "partially_refunded" },
    };
    if (full) patch.status = "refunded";
    const willRestock = full && ["paid", "packed"].includes(order.status);
    if (willRestock) patch.restockPending = true;
    const won = await store.update("orders", { _id: order._id, merchantId: String(merchantId), refundedPaise: order.refundedPaise || 0, status: { $in: REFUNDABLE } }, {
      set: patch,
      push: { refunds: { id: result.id, amountPaise: amount, reason, at: ctx.now() }, timeline: stamp(ctx, full ? "refunded" : order.status, String(actorId), `Sandbox refund of ${amount} paise${reason ? `: ${reason}` : ""}`) },
    });
    if (!won) {
      await store.remove("refunds", rec._id); // someone else changed the order first: start over on fresh state
      continue;
    }
    await store.update("refunds", { _id: rec._id }, { set: { providerRefundId: result.id } });
    let restocked = false;
    if (willRestock) {
      try {
        await restock(ctx, won);
        restocked = true;
        await store.update("orders", { _id: won._id }, { set: { restockPending: false, restockError: null } });
      } catch (err) {
        console.error(`[storefront] Restock failed for order ${won.orderNo}; it will be retried by the sweeper:`, err.message);
        await store.update("orders", { _id: won._id }, { set: { restockError: String(err.message).slice(0, 200) } });
      }
    }
    return { order: orderView(won), refund: { ...rec, providerRefundId: result.id }, restocked, duplicate: false, sandbox: true };
  }
  throw E.conflict("order_busy", "The order changed while refunding. Try again.");
}

/** Printable invoice. `order` must already be authorised by the caller. */
async function invoiceHtml(ctx, order) {
  if (!["paid", "packed", "shipped", "delivered", "refunded"].includes(order.status)) throw E.conflict("no_invoice", "An invoice exists only for paid orders.");
  const withInvoice = await ensureInvoice(ctx, order);
  return renderInvoiceHtml(withInvoice);
}

module.exports = {
  ORDER_STATUSES,
  ORDER_TOKEN_TTL_MS,
  orderToken,
  tokenMatches,
  orderView,
  expirePending,
  recoverStockSync,
  sweepOrders,
  checkout,
  getShopperOrder,
  loadOrderForShopper,
  pay,
  cancelUnpaid,
  listOrders,
  getOrder,
  loadMerchantOrder,
  updateStatus,
  refund,
  invoiceHtml,
};
