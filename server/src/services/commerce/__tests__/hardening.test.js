const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { createContext, selectStoreKind } = require("../context");
const { createMemoryRepo } = require("../repo/memoryRepo");
const { postMovement } = require("../inventoryService");
const reservations = require("../reservationService");

const CONTEXT_JS = path.resolve(__dirname, "../context.js");

test("context: memory store is refused in production unless explicitly overridden; the selected kind is logged", () => {
  assert.deepEqual(selectStoreKind({ COMMERCE_STORE: "memory" }), { kind: "memory", overridden: false });
  assert.deepEqual(selectStoreKind({}), { kind: "mongo", overridden: false });
  assert.deepEqual(selectStoreKind({ NODE_ENV: "production" }), { kind: "mongo", overridden: false });
  assert.throws(() => selectStoreKind({ NODE_ENV: "production", COMMERCE_STORE: "memory" }), /not allowed when NODE_ENV=production/);
  assert.throws(() => selectStoreKind({ NODE_ENV: "production", COMMERCE_STORE: "memory", COMMERCE_ALLOW_MEMORY_IN_PRODUCTION: "true" }), /not allowed/, "only the exact value 1 overrides");
  assert.deepEqual(selectStoreKind({ NODE_ENV: "production", COMMERCE_STORE: "memory", COMMERCE_ALLOW_MEMORY_IN_PRODUCTION: "1" }), { kind: "memory", overridden: true });

  const run = (env) => spawnSync(process.execPath, ["-e", `require(${JSON.stringify(CONTEXT_JS)}).getDefaultContext()`], { env: { PATH: process.env.PATH, ...env }, encoding: "utf8" });
  const refused = run({ NODE_ENV: "production", COMMERCE_STORE: "memory" });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /COMMERCE_STORE=memory is not allowed/);
  const dev = run({ NODE_ENV: "development", COMMERCE_STORE: "memory" });
  assert.equal(dev.status, 0);
  assert.match(dev.stdout, /\[commerce\] store=memory/);
  const forced = run({ NODE_ENV: "production", COMMERCE_STORE: "memory", COMMERCE_ALLOW_MEMORY_IN_PRODUCTION: "1" });
  assert.equal(forced.status, 0);
  assert.match(forced.stdout, /store=memory \(production override/);
  assert.equal(/secret|password|token/i.test(forced.stdout + dev.stdout), false, "the log line carries no secrets");
});

/** Memory repo plus the optional `markMovementApplied` the ledger uses to finish an interrupted change. */
function repoWithApplyMarker() {
  const base = createMemoryRepo();
  const marked = new Set();
  const fail = { applyOnce: false };
  const repo = {
    ...base,
    markMovementApplied: async (id) => void marked.add(String(id)),
    getMovementByKey: async (...a) => {
      const m = await base.getMovementByKey(...a);
      return m && { ...m, applied: m.applied === false ? marked.has(String(m._id)) : m.applied };
    },
    applyInventoryDelta: async (...a) => {
      if (fail.applyOnce) {
        fail.applyOnce = false;
        throw new Error("simulated crash before the stock change");
      }
      return base.applyInventoryDelta(...a);
    },
  };
  return { repo, base, fail, marked };
}

test("postMovement: a claim whose stock change never happened is completed exactly once on retry", async () => {
  const { repo, base, fail } = repoWithApplyMarker();
  const ctx = createContext({ repo });
  const ids = { merchantId: "m1", variantId: "v1", storeId: "s1" };
  await base.applyInventoryDelta({ ...ids, onHand: 5 });
  const args = { ...ids, delta: 3, reason: "stock_in", idempotencyKey: "adjust-crash-0001" };

  fail.applyOnce = true;
  await assert.rejects(() => postMovement(ctx, args), /simulated crash/);
  assert.equal((await base.getInventoryRow("v1", "s1")).onHand, 5, "the change was lost by the crash");
  assert.equal((await base.getMovementByKey("m1", "adjust-crash-0001")).applied, false, "but the claim row says so");

  const [r1, r2, r3] = await Promise.all([postMovement(ctx, args), postMovement(ctx, args), postMovement(ctx, args)]);
  assert.equal((await base.getInventoryRow("v1", "s1")).onHand, 8, "applied exactly once, even with parallel retries");
  assert.equal([r1, r2, r3].filter((r) => !r.duplicate).length, 1);
  assert.equal([r1, r2, r3].find((r) => !r.duplicate).recovered, true);

  const again = await postMovement(ctx, args);
  assert.equal(again.duplicate, true);
  assert.equal((await base.getInventoryRow("v1", "s1")).onHand, 8, "later replays change nothing");
  await assert.rejects(() => postMovement(ctx, { ...args, delta: 4 }), (e) => e.code === "idempotency_conflict");
  assert.equal((await base.listMovements({ merchantId: "m1" })).total, 1, "one ledger row");
});

test("postMovement: a refused change still removes its claim and later retries work", async () => {
  const { repo, base } = repoWithApplyMarker();
  const ctx = createContext({ repo });
  const ids = { merchantId: "m1", variantId: "v1", storeId: "s1" };
  await base.applyInventoryDelta({ ...ids, onHand: 2 });
  const args = { ...ids, delta: -5, reason: "stock_out", idempotencyKey: "adjust-refused-1" };
  await assert.rejects(() => postMovement(ctx, args), (e) => e.code === "insufficient_stock");
  assert.equal(await base.getMovementByKey("m1", "adjust-refused-1"), null);
  await base.applyInventoryDelta({ ...ids, onHand: 10 });
  assert.equal((await postMovement(ctx, args)).duplicate, false);
  assert.equal((await base.getInventoryRow("v1", "s1")).onHand, 7);
});

async function reservationFixture({ units = 5 } = {}) {
  const base = createMemoryRepo();
  const wrap = { fn: null };
  const repo = { ...base, applyInventoryDelta: (...a) => (wrap.fn ? wrap.fn(base, ...a) : base.applyInventoryDelta(...a)) };
  const ctx = createContext({ repo });
  const store = await base.createStore({ merchantId: "m1", name: "Main" });
  const product = await base.createProduct({ merchantId: "m1", name: "Shirt", status: "published" });
  const variant = await base.createVariant({ merchantId: "m1", productId: product._id, sku: "S1", size: "M", color: "white", price: 999 });
  await base.applyInventoryDelta({ merchantId: "m1", variantId: variant._id, storeId: store._id, onHand: units });
  const customer = { _id: "c1", name: "Cust" };
  const reserve = (key = "res-key-0001", qty = 2) => reservations.createReservation(ctx, customer, { variantId: variant._id, storeId: store._id, qty, idempotencyKey: key });
  const row = () => base.getInventoryRow(variant._id, store._id);
  return { ctx, base, wrap, reserve, row, variant, store };
}

test("reservation release: transient failures are retried; a refused release flags the reservation", async () => {
  const f = await reservationFixture();
  const r = await f.reserve();
  assert.equal((await f.row()).reserved, 2);
  let n = 0;
  f.wrap.fn = async (base, ...a) => {
    if (a[0].reserved < 0 && (n += 1) <= 2) throw new Error("transient db error");
    return base.applyInventoryDelta(...a);
  };
  const cancelled = await reservations.cancelByCustomer(f.ctx, "c1", r.reservation._id);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(n, 3, "two failures, third attempt released");
  assert.equal((await f.row()).reserved, 0, "units are back on the shelf");

  const r2 = await f.reserve("res-key-0002", 1);
  f.wrap.fn = async (base, ...a) => (a[0].reserved < 0 ? null : base.applyInventoryDelta(...a)); // refused (drift)
  const quiet = console.error;
  console.error = () => {};
  try {
    await reservations.cancelByCustomer(f.ctx, "c1", r2.reservation._id);
  } finally {
    console.error = quiet;
  }
  const stored = await f.base.getReservation(r2.reservation._id);
  assert.equal(stored.status, "cancelled");
  assert.equal(stored.holdReleaseFailed, true, "the failed release is recorded for reconcile");
});

test("reservation collected: a failed stock deduction restores the exact previous status", async () => {
  const f = await reservationFixture();
  const r = await f.reserve();
  await reservations.updateStatusByMerchant(f.ctx, "m1", "u1", r.reservation._id, { status: "confirmed" });
  await reservations.updateStatusByMerchant(f.ctx, "m1", "u1", r.reservation._id, { status: "ready" });
  f.wrap.fn = async (base, ...a) => {
    if (a[0].onHand < 0) throw new Error("db down");
    return base.applyInventoryDelta(...a);
  };
  await assert.rejects(() => reservations.updateStatusByMerchant(f.ctx, "m1", "u1", r.reservation._id, { status: "collected" }), /db down/);
  const back = await f.base.getReservation(r.reservation._id);
  assert.equal(back.status, "ready", "rolled back to ready, not to a stale value");
  assert.equal(back.collectedAt, null);
  f.wrap.fn = null;
  const ok = await reservations.updateStatusByMerchant(f.ctx, "m1", "u1", r.reservation._id, { status: "collected" });
  assert.equal(ok.status, "collected");
  const row = await f.row();
  assert.deepEqual([row.onHand, row.reserved], [3, 0]);
  // An illegal transition is a clean 409 and changes nothing.
  await assert.rejects(() => reservations.updateStatusByMerchant(f.ctx, "m1", "u1", r.reservation._id, { status: "confirmed" }), (e) => e.status === 409);
});
