const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, GOOD_CARD, DECLINED_CARD } = require("./harness");
const orders = require("../orderService");
const { getStore } = require("../store");
const { onlineOrderReport, summarizeOrders } = require("../reportService");
const { buildMerchantDashboard } = require("../../analytics/merchantService");

const S = (slug) => `/api/storefront/${slug}`;
const ADMIN = S("admin");
const payOrder = (api, slug, co, card = GOOD_CARD) => api.post(`${S(slug)}/orders/${co.data.order._id}/pay`, { card }, { headers: { "X-Order-Token": co.data.orderToken } });
const cancelOrder = (api, slug, co) => api.post(`${S(slug)}/orders/${co.data.order._id}/cancel`, {}, { headers: { "X-Order-Token": co.data.orderToken } });
const refund = (api, token, id, body) => api.post(`${ADMIN}/orders/${id}/refund`, body, { token });
const order = async (api, slug, variantId, qty = 1) => api.checkout(slug, await api.cartWith(slug, variantId, qty));

test("merchant analytics: online orders are counted once per transition and kept apart from reservations", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 20, price: 1000 });
  const B = await api.tenant({ name: "Bravo", slug: "bravo-shop", units: 20, price: 500 });

  // Fixture (price 1000 INR = 100000 paise per unit, no shipping, tax inclusive):
  const o1 = await order(api, "alpha-shop", A.variant._id, 2); // paid 200000
  await payOrder(api, "alpha-shop", o1);
  await payOrder(api, "alpha-shop", o1); // duplicate callback
  await payOrder(api, "alpha-shop", o1); // and another
  const o2 = await order(api, "alpha-shop", A.variant._id, 1); // declined
  assert.equal((await payOrder(api, "alpha-shop", o2, DECLINED_CARD)).status, 402);
  assert.equal((await payOrder(api, "alpha-shop", o2, DECLINED_CARD)).status, 409); // a duplicate submit after the decline
  const o3 = await order(api, "alpha-shop", A.variant._id, 1); // cancelled by the shopper
  await cancelOrder(api, "alpha-shop", o3);
  await cancelOrder(api, "alpha-shop", o3);
  const o4 = await order(api, "alpha-shop", A.variant._id, 1); // paid 100000 then fully refunded
  await payOrder(api, "alpha-shop", o4);
  const key4 = api.key("rf");
  assert.equal((await refund(api, A.m.token, o4.data.order._id, { idempotencyKey: key4 })).status, 201);
  assert.equal((await refund(api, A.m.token, o4.data.order._id, { idempotencyKey: key4 })).status, 200); // replay
  const o5 = await order(api, "alpha-shop", A.variant._id, 3); // paid 300000, partial refund 50000
  await payOrder(api, "alpha-shop", o5);
  const key5 = api.key("rf");
  await refund(api, A.m.token, o5.data.order._id, { idempotencyKey: key5, amountPaise: 50000 });
  await refund(api, A.m.token, o5.data.order._id, { idempotencyKey: key5, amountPaise: 50000 });
  const o6 = await order(api, "alpha-shop", A.variant._id, 1); // left unpaid, payment window expires
  api.clock.t += 16 * 60 * 1000;
  await api.get(`${ADMIN}/orders`, { token: A.m.token }); // any read sweeps the expiry
  const o7 = await order(api, "alpha-shop", A.variant._id, 1); // still open, unpaid
  // another tenant with its own paid order
  await payOrder(api, "bravo-shop", await order(api, "bravo-shop", B.variant._id, 4));

  const now = new Date(api.clock.t + 1000);
  const dash = await buildMerchantDashboard({ ctx: api.ctx, merchantId: A.m.merchantId, days: 30, now });
  const on = dash.online;
  assert.equal(on.available, true);
  assert.deepEqual(on.orders, { created: 7, paid: 3, declined: 1, cancelled: 2, refundedFull: 1, partiallyRefunded: 1, unpaidOpen: 1 });
  assert.deepEqual(on.cancelledByReason, { customer_cancelled: 1, payment_timeout: 1 });
  assert.deepEqual(on.revenue, { grossPaise: 600000, refundedPaise: 150000, netPaise: 450000 });
  assert.deepEqual(on.refunds, { count: 2, partialCount: 1 });
  assert.equal(on.units.sold, 6);
  // Fixture totals cross-checked against the raw order documents.
  const raw = (await getStore(api.ctx).find("orders", { merchantId: A.m.merchantId }, { limit: 100 })).items;
  assert.equal(raw.filter((o) => o.paidAt).reduce((s, o) => s + o.pricing.totalPaise, 0), on.revenue.grossPaise);
  assert.equal(raw.reduce((s, o) => s + o.refundedPaise, 0), on.revenue.refundedPaise);

  // Online orders never leak into the reservation / try-on / collected figures, and the section is merchant-scoped.
  assert.equal(dash.totals.reservations, 0);
  assert.equal(dash.totals.collected, 0);
  assert.equal(dash.totals.tryOns, 0);
  assert.equal(dash.empty, false);
  assert.equal(dash.returns.available, false, "an online refund restock is not counted as a store return");
  const bravo = await buildMerchantDashboard({ ctx: api.ctx, merchantId: B.m.merchantId, days: 30, now });
  assert.deepEqual([bravo.online.orders.paid, bravo.online.revenue.grossPaise, bravo.online.refunds.count], [1, 200000, 0]);
  assert.equal(on.revenue.grossPaise === bravo.online.revenue.grossPaise, false);

  // Period filtering: far in the future nothing falls inside a 1-day window.
  const later = await buildMerchantDashboard({ ctx: api.ctx, merchantId: A.m.merchantId, days: 1, now: new Date(api.clock.t + 3 * 86400_000) });
  assert.deepEqual([later.online.orders.created, later.online.orders.paid, later.online.revenue.grossPaise], [0, 0, 0]);
  // Pure summariser is stable under re-reading (idempotent): same documents, same totals.
  const r1 = summarizeOrders(raw, { since: new Date(0) });
  const r2 = summarizeOrders([...raw, ...raw], { since: new Date(0) });
  assert.equal(r2.revenue.grossPaise, r1.revenue.grossPaise * 1, "the same order document twice is counted once");
  // Restock after the full refund used a non-"return" movement reason.
  const mv = (await api.ctx.repo.listMovements({ merchantId: A.m.merchantId, limit: 100 })).items;
  assert.equal(mv.filter((m) => m.reason === "return").length, 0);
  const restock = mv.find((m) => m.idempotencyKey.endsWith(":restock"));
  assert.equal(restock.reason, "adjustment");
  assert.equal(restock.refType, "order");
  void o6; void o7;
});

test("partial refund semantics: money only, no stock, no status change; full refund after partial restocks all lines once", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 10, price: 1000 });
  const co = await order(api, "alpha-shop", A.variant._id, 2);
  await payOrder(api, "alpha-shop", co);
  const id = co.data.order._id;
  const inv = async () => (await api.inventory(A.m.token))[0];
  assert.equal((await inv()).onHand, 8);
  const part = await refund(api, A.m.token, id, { idempotencyKey: api.key("rf"), amountPaise: 80000 });
  assert.equal(part.data.order.status, "paid");
  assert.equal(part.data.order.payment.status, "partially_refunded");
  assert.equal(part.data.restocked, false);
  assert.equal((await inv()).onHand, 8, "partial refund returns no stock");
  const rest = await refund(api, A.m.token, id, { idempotencyKey: api.key("rf") }); // remaining 120000
  assert.equal(rest.data.order.status, "refunded");
  assert.equal(rest.data.restocked, true);
  assert.equal((await inv()).onHand, 10, "the full refund restocks every line, once");
  const stored = await getStore(api.ctx).get("orders", id);
  assert.equal(stored.restockPending, false);
});

test("a failed stock conversion after payment is retried by the sweeper, idempotently", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 5, price: 1000 });
  const co = await order(api, "alpha-shop", A.variant._id, 2);
  const real = api.ctx.repo.applyInventoryDelta;
  const quiet = console.error;
  console.error = () => {};
  api.ctx.repo.applyInventoryDelta = async (a) => {
    if (a.onHand) throw new Error("db unavailable");
    return real.call(api.ctx.repo, a);
  };
  let paid;
  try {
    paid = await payOrder(api, "alpha-shop", co);
  } finally {
    api.ctx.repo.applyInventoryDelta = real;
    console.error = quiet;
  }
  assert.equal(paid.status, 200, "the shopper is never failed after the payment is final");
  let stored = await getStore(api.ctx).get("orders", co.data.order._id);
  assert.equal(stored.stockSyncPending, true);
  assert.match(stored.stockSyncError, /db unavailable/);
  assert.deepEqual([(await api.inventory(A.m.token))[0].onHand, (await api.inventory(A.m.token))[0].reserved], [5, 2], "still reserved, not yet sold");

  const [a, b] = await Promise.all([orders.sweepOrders(api.ctx), orders.sweepOrders(api.ctx)]);
  assert.equal(a.converted + b.converted >= 1, true);
  const inv = (await api.inventory(A.m.token))[0];
  assert.deepEqual([inv.onHand, inv.reserved], [3, 0], "converted exactly once even with two sweepers");
  stored = await getStore(api.ctx).get("orders", co.data.order._id);
  assert.equal(stored.stockSyncPending, false);
  assert.deepEqual(await orders.recoverStockSync(api.ctx), { converted: 0, restocked: 0, stillPending: 0 });
  assert.equal((await api.inventory(A.m.token))[0].onHand, 3);
});

test("a failed restock on a full refund is flagged and retried", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 5, price: 1000 });
  const co = await order(api, "alpha-shop", A.variant._id, 2);
  await payOrder(api, "alpha-shop", co);
  const real = api.ctx.repo.applyInventoryDelta;
  const quiet = console.error;
  console.error = () => {};
  api.ctx.repo.applyInventoryDelta = async (a) => {
    if (a.onHand > 0) throw new Error("db unavailable");
    return real.call(api.ctx.repo, a);
  };
  let r;
  try {
    r = await refund(api, A.m.token, co.data.order._id, { idempotencyKey: api.key("rf") });
  } finally {
    api.ctx.repo.applyInventoryDelta = real;
    console.error = quiet;
  }
  assert.equal(r.status, 201);
  assert.equal(r.data.restocked, false);
  let stored = await getStore(api.ctx).get("orders", co.data.order._id);
  assert.equal(stored.restockPending, true, "the intent was stored with the refund");
  assert.equal((await api.inventory(A.m.token))[0].onHand, 3);
  assert.deepEqual((await orders.sweepOrders(api.ctx)).restocked, 1);
  assert.equal((await api.inventory(A.m.token))[0].onHand, 5);
  stored = await getStore(api.ctx).get("orders", co.data.order._id);
  assert.equal(stored.restockPending, false);
  assert.equal((await orders.sweepOrders(api.ctx)).restocked, 0);
  assert.equal((await api.inventory(A.m.token))[0].onHand, 5, "never restocked twice");
});

test("a checkout that died while reserving is cancelled and its partial holds released", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 5, price: 1000 });
  const sf = getStore(api.ctx);
  // Simulate a crash after one hold was taken: an order stuck in "reserving", with the hold recorded.
  await api.ctx.repo.applyInventoryDelta({ merchantId: A.m.merchantId, variantId: A.variant._id, storeId: A.store._id, reserved: 2 });
  const stuck = await sf.insert("orders", {
    merchantId: A.m.merchantId, slug: "alpha-shop", orderNo: "ORD-009999", orderSeq: 9999, idempotencyKey: "stuck-checkout-0001", cartId: "c1", status: "pending_payment",
    customer: {}, shipping: {}, lines: [{ variantId: A.variant._id, qty: 2, name: "x" }], pricing: { totalPaise: 1 }, refundedPaise: 0, refunds: [],
    payment: { provider: "sandbox", status: "pending" }, reservation: { state: "reserving", holdExpiresAt: new Date(api.clock.t + 900000) }, timeline: [],
    heldLines: [{ variantId: A.variant._id, storeId: A.store._id, qty: 2, name: "x" }],
  });
  assert.equal((await api.inventory(A.m.token))[0].reserved, 2);
  assert.equal((await orders.expirePending(api.ctx)), 0, "a young checkout is left alone");
  api.clock.t += 6 * 60 * 1000;
  assert.equal(await orders.expirePending(api.ctx), 1);
  const after = await sf.get("orders", stuck._id);
  assert.equal(after.status, "cancelled");
  assert.equal(after.cancelReason, "checkout_interrupted");
  assert.equal((await api.inventory(A.m.token))[0].reserved, 0, "the stock is available again");
  assert.equal(await orders.expirePending(api.ctx), 0, "released once");
  assert.equal((await api.inventory(A.m.token))[0].reserved, 0);
});

test("normal checkout records its holds so recovery has something to release", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 5 });
  const co = await order(api, "alpha-shop", A.variant._id, 2);
  const stored = await getStore(api.ctx).get("orders", co.data.order._id);
  assert.deepEqual(stored.heldLines.map((l) => [l.variantId, l.storeId, l.qty]), [[A.variant._id, A.store._id, 2]]);
  assert.equal(stored.reservation.state, "held");
});

test("online order report is tenant scoped and read-only", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 5 });
  const B = await api.tenant({ name: "Bravo", slug: "bravo-shop", units: 5 });
  await payOrder(api, "alpha-shop", await order(api, "alpha-shop", A.variant._id, 1));
  const since = new Date(0);
  const ra = await onlineOrderReport(api.ctx, { merchantId: A.m.merchantId, since });
  const rb = await onlineOrderReport(api.ctx, { merchantId: B.m.merchantId, since });
  assert.equal(ra.orders.paid, 1);
  assert.equal(rb.orders.paid, 0);
  assert.equal(rb.orderRows, 0);
  await assert.rejects(() => onlineOrderReport(api.ctx, { since }), /merchantId/);
});
