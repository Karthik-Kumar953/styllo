/**
 * Storefront store contract on the in-memory store and on real MongoDB (skipped without STYLLO_TEST_MONGO_URI).
 * Service-level races (same-key checkout, refund, credit overdraw) run on Mongo through the existing
 * storefront.test.js / credits*.test.js suites when the harness URI is set (see commerce/__tests__/mongoSeam.js).
 */
const assert = require("node:assert/strict");
const { newId } = require("../../commerce/util");
const { createMemoryStore } = require("../repo/memoryStore");
const { parity, clock, assertIndex, reconnect, settle, seam } = require("../../commerce/__tests__/parityKit");

async function open({ mongo }, clk = clock()) {
  if (!mongo) return createMemoryStore({ now: clk.now });
  await seam.prepare();
  const store = require("../repo/mongoStore").createMongoStore({ now: clk.now });
  await store.ready();
  return store;
}

parity("configs: unique merchant, unique slug, custom domain unique only when set", async (_t, ctx) => {
  const s = await open(ctx);
  const cfg = (over = {}) => ({ merchantId: newId(), slug: `shop-${newId().slice(0, 6)}`, name: "S", ...over });
  const a = await s.insert("configs", cfg({ slug: "alpha" }));
  await assert.rejects(s.insert("configs", cfg({ slug: "alpha" })), (e) => e.code === "duplicate");
  await assert.rejects(s.insert("configs", cfg({ merchantId: a.merchantId })), (e) => e.code === "duplicate");
  await s.insert("configs", cfg({ domainName: "shop.example.test" }));
  await assert.rejects(s.insert("configs", cfg({ domainName: "shop.example.test" })), (e) => e.code === "duplicate");
  await s.insert("configs", cfg({ domainName: null }));
  await s.insert("configs", cfg());
  const race = await settle(Array.from({ length: 10 }, () => s.insert("configs", cfg({ slug: "race-slug" }))));
  assert.equal(race.ok.length, 1, "exactly one tenant gets a slug");
});

parity("orders: idempotency key and order number are unique per merchant; simultaneous same-key inserts -> one order", async (_t, ctx) => {
  const s = await open(ctx);
  const m = newId();
  const order = (over = {}) => ({ merchantId: m, idempotencyKey: `ck-${newId()}`, orderNo: `ORD-${newId().slice(0, 6)}`, status: "pending_payment", ...over });
  await s.insert("orders", order({ idempotencyKey: "same-key", orderNo: "N-1" }));
  await assert.rejects(s.insert("orders", order({ idempotencyKey: "same-key" })), (e) => e.code === "duplicate");
  await assert.rejects(s.insert("orders", order({ orderNo: "N-1" })), (e) => e.code === "duplicate");
  assert.ok(await s.insert("orders", order({ merchantId: newId(), idempotencyKey: "same-key", orderNo: "N-1" })), "another merchant may reuse both");
  const race = await settle(Array.from({ length: 12 }, () => s.insert("orders", order({ idempotencyKey: "twin-key" }))));
  assert.equal(race.ok.length, 1);
  assert.ok(race.err.every((e) => e.code === "duplicate"));
});

parity("refunds and credit ledger: idempotency keys are unique per merchant", async (_t, ctx) => {
  const s = await open(ctx);
  const m = newId();
  await s.insert("refunds", { merchantId: m, idempotencyKey: "rf-1" });
  await assert.rejects(s.insert("refunds", { merchantId: m, idempotencyKey: "rf-1" }), (e) => e.code === "duplicate");
  await s.insert("creditLedger", { merchantId: m, idempotencyKey: "spend-1", delta: -1 });
  await assert.rejects(s.insert("creditLedger", { merchantId: m, idempotencyKey: "spend-1", delta: -1 }), (e) => e.code === "duplicate");
  assert.ok(await s.insert("creditLedger", { merchantId: newId(), idempotencyKey: "spend-1", delta: -1 }));
});

parity("credits: conditional decrement never overdraws under 30 simultaneous spenders; nextSeq is gap-free and unique", async (_t, ctx) => {
  const s = await open(ctx);
  const id = newId();
  await s.insert("creditAccounts", { _id: id, merchantId: id, balance: 10, periodKey: "2026-06" });
  const spend = () => s.update("creditAccounts", { _id: id, balance: { $gte: 1 } }, { inc: { balance: -1 } });
  const r = await settle(Array.from({ length: 30 }, spend));
  assert.equal(r.err.length, 0);
  assert.equal(r.ok.filter(Boolean).length, 10, "exactly the available credits were spent");
  assert.equal((await s.get("creditAccounts", id)).balance, 0);
  assert.equal(await s.update("creditAccounts", { _id: id, balance: { $gte: 1 } }, { inc: { balance: -1 } }), null);

  const seqs = await Promise.all(Array.from({ length: 25 }, () => s.nextSeq("invoice:m1")));
  assert.deepEqual([...seqs].sort((a, b) => a - b), Array.from({ length: 25 }, (_, i) => i + 1));
  assert.equal(await s.nextSeq("invoice:m2"), 1);
});

parity("order state machine: compare-and-set on status and nested reservation state; push and set persist new order fields", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx, clk);
  const m = newId();
  const hold = new Date(clk.t - 1000);
  const o = await s.insert("orders", { merchantId: m, idempotencyKey: "k-1", orderNo: "N-9", status: "pending_payment", reservation: { state: "reserving", holdExpiresAt: hold }, lines: [], timeline: [{ status: "pending_payment" }] });
  // L4 fields persist on both stores (strict:false collection)
  const held = await s.update("orders", { _id: o._id, status: "pending_payment", "reservation.state": "reserving" }, { set: { reservation: { state: "held", holdExpiresAt: hold, lines: [{ variantId: "v1", qty: 1, held: true }] }, stockSyncPending: true, restockPending: false, stockSyncError: "x" } });
  assert.equal(held.reservation.state, "held");
  assert.equal(held.reservation.lines[0].held, true);
  assert.equal(held.stockSyncPending, true);
  assert.equal(held.restockPending, false);
  assert.equal(await s.update("orders", { _id: o._id, status: "pending_payment", "reservation.state": "reserving" }, { set: { status: "cancelled" } }), null, "stale state no longer matches");
  const due = await s.find("orders", { status: "pending_payment", "reservation.state": "held", "reservation.holdExpiresAt": { $lte: clk.now() } });
  assert.equal(due.total, 1);
  assert.equal((await s.find("orders", { stockSyncPending: true })).total, 1);
  const race = await settle(Array.from({ length: 8 }, () => s.update("orders", { _id: o._id, status: "pending_payment" }, { set: { status: "paid" }, push: { timeline: { status: "paid" } } })));
  assert.equal(race.ok.filter(Boolean).length, 1, "one payment wins");
  const final = await s.get("orders", o._id);
  assert.equal(final.timeline.length, 2);
  assert.ok(new Date(final.updatedAt).getTime() === clk.t, "updatedAt from the injected clock");
  assert.equal(await s.remove("orders", o._id), true);
  assert.equal(await s.get("orders", o._id), null);
});

parity("find/findOne: operators, sort, paging, newest-first default, missing collection", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx, clk);
  const m = newId();
  for (let i = 0; i < 5; i += 1) {
    clk.t += 1000;
    await s.insert("carts", { merchantId: m, n: i, lines: [], expiresAt: new Date(clk.t + 86400_000) });
  }
  assert.equal((await s.findOne("carts", { merchantId: m })).n, 4);
  const page = await s.find("carts", { merchantId: m }, { sort: { n: 1 }, skip: 1, limit: 2 });
  assert.deepEqual(page.items.map((x) => x.n), [1, 2]);
  assert.equal(page.total, 5);
  assert.equal((await s.find("carts", { merchantId: m, n: { $in: [0, 3] } })).total, 2);
  assert.equal((await s.find("carts", { merchantId: m, n: { $gt: 1, $lt: 4 } })).total, 2);
  assert.equal((await s.find("carts", { merchantId: m, expiresAt: { $lte: new Date(clk.t + 86400_000 - 2000) } })).total, 3);
  assert.equal(await s.findOne("carts", { merchantId: newId() }), null);
  await assert.rejects(async () => s.get("nope", "x"), /Unknown storefront collection/);
});

parity("indexes: every unique key, the partial custom-domain key, the partial stock-sweep keys and the cart TTL exist", async () => {
  await open({ mongo: true });
  const { getModels } = require("../../../models/storefront");
  const M = getModels();
  await assertIndex(M.configs, { merchantId: 1 }, { unique: true });
  await assertIndex(M.configs, { slug: 1 }, { unique: true });
  await assertIndex(M.configs, { domainName: 1 }, { unique: true, partial: true });
  await assertIndex(M.orders, { merchantId: 1, idempotencyKey: 1 }, { unique: true });
  await assertIndex(M.orders, { merchantId: 1, orderNo: 1 }, { unique: true });
  await assertIndex(M.orders, { stockSyncPending: 1, createdAt: -1 }, { partial: true });
  await assertIndex(M.orders, { restockPending: 1, createdAt: -1 }, { partial: true });
  for (const flag of ["stockSyncPending", "restockPending"]) {
    // The order-stock sweeps filter on `<flag>: true` and must be served by the partial index, not a collection scan.
    const plan = JSON.stringify(await M.orders.find({ [flag]: true }).sort({ createdAt: -1 }).limit(200).explain("queryPlanner"));
    assert.ok(plan.includes(`${flag}_1_createdAt_-1`) && !plan.includes("COLLSCAN"), `${flag} sweep plan: ${plan.slice(0, 300)}`);
  }
  await assertIndex(M.refunds, { merchantId: 1, idempotencyKey: 1 }, { unique: true });
  await assertIndex(M.creditLedger, { merchantId: 1, idempotencyKey: 1 }, { unique: true });
  await assertIndex(M.carts, { expiresAt: 1 }, { ttl: 24 * 3600 });
}, { mongoOnly: true });

parity("a cold store enforces uniqueness without anyone awaiting ready() first (writes wait for indexes)", async () => {
  await seam.prepare(); // empty database: unique indexes do not exist yet
  const s = require("../repo/mongoStore").createMongoStore(); // ready() deliberately not called
  const m = newId();
  const r = await settle(Array.from({ length: 10 }, () => s.insert("orders", { merchantId: m, idempotencyKey: "cold-key", orderNo: `C-${newId().slice(0, 5)}` })));
  assert.equal(r.ok.length, 1);
}, { mongoOnly: true });

parity("restart persistence: orders, ledger and counters survive a reconnect; constraints still hold", async () => {
  const s = await open({ mongo: true });
  const m = newId();
  const o = await s.insert("orders", { merchantId: m, idempotencyKey: "persist", orderNo: "P-1", status: "paid", totals: { totalPaise: 129900 } });
  await s.nextSeq("seq-persist");
  await s.nextSeq("seq-persist");
  await reconnect();
  const fresh = require("../repo/mongoStore").createMongoStore();
  await fresh.ready();
  assert.equal((await fresh.get("orders", o._id)).totals.totalPaise, 129900);
  assert.equal(await fresh.nextSeq("seq-persist"), 3);
  await assert.rejects(fresh.insert("orders", { merchantId: m, idempotencyKey: "persist", orderNo: "P-2" }), (e) => e.code === "duplicate");
}, { mongoOnly: true });
