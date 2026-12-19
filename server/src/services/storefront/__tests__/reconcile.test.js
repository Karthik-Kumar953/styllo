const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { startApp, GOOD_CARD } = require("./harness");
const { analyze, reconcile, checkTarget, formatReport } = require("../reconcileService");
const { getStore } = require("../store");

const SCRIPT = path.resolve(__dirname, "../../../../scripts/reconcile-dry-run.js");
const NOW = new Date("2026-06-15T12:00:00.000Z");
const ago = (min) => new Date(NOW.getTime() - min * 60_000);
const S = (slug) => `/api/storefront/${slug}`;
const payOrder = (api, slug, co) => api.post(`${S(slug)}/orders/${co.data.order._id}/pay`, { card: GOOD_CARD }, { headers: { "X-Order-Token": co.data.orderToken } });

/** A snapshot that deliberately contains one of every discrepancy. */
function badFixture() {
  const line = (variantId, storeId, qty) => ({ variantId, storeId, qty });
  return {
    merchantId: "m1",
    inventory: [
      { variantId: "v-neg", storeId: "s1", onHand: -2, reserved: 0 },
      { variantId: "v-over", storeId: "s1", onHand: 1, reserved: 3 },
      { variantId: "v-leak", storeId: "s1", onHand: 10, reserved: 4 }, // counter says 4, holds say 1
      { variantId: "v-oversold", storeId: "s1", onHand: 10, reserved: 0 }, // holds say 2, counter says 0
      { variantId: "v-ledger", storeId: "s1", onHand: 7, reserved: 0 }, // ledger says 5
      { variantId: "v-ok", storeId: "s1", onHand: 5, reserved: 1 },
    ],
    movements: [
      { _id: "mv1", variantId: "v-ledger", storeId: "s1", delta: 5, reason: "stock_in", idempotencyKey: "k1", createdAt: ago(600) },
      { _id: "mv2", variantId: "v-ok", storeId: "s1", delta: 5, reason: "stock_in", idempotencyKey: "k2", createdAt: ago(600) },
      { _id: "mv3", variantId: "v-ok", storeId: "s1", delta: 3, reason: "stock_in", idempotencyKey: "k3", applied: false, createdAt: ago(60) }, // claim never applied
      // order o-double sold twice under different keys (2 units ordered, 4 deducted)
      { _id: "mv4", variantId: "v-ok", storeId: "s1", delta: -2, reason: "stock_out", refType: "order", refId: "o-double", idempotencyKey: "order:o-double:0:sold", createdAt: ago(500) },
      { _id: "mv5", variantId: "v-ok", storeId: "s1", delta: -2, reason: "stock_out", refType: "order", refId: "o-double", idempotencyKey: "dup-key", createdAt: ago(499) },
    ],
    reservations: [
      { _id: "r-expired", variantId: "v-leak", storeId: "s1", qty: 1, status: "held", expiresAt: ago(120), createdAt: ago(1500) },
      { _id: "r-oversold", variantId: "v-oversold", storeId: "s1", qty: 2, status: "held", expiresAt: new Date(NOW.getTime() + 3600_000), createdAt: ago(10) },
      { _id: "r-noleave", variantId: "v-ok", storeId: "s1", qty: 3, status: "collected", collectedAt: ago(30), createdAt: ago(100) }, // collected, no stock_out
      { _id: "r-relfail", variantId: "v-ok", storeId: "s1", qty: 1, status: "cancelled", holdReleaseFailed: true, createdAt: ago(100) },
    ],
    orders: [
      { _id: "o-double", orderNo: "ORD-1", status: "paid", paidAt: ago(500), lines: [line("v-ok", "s1", 2)], createdAt: ago(510) },
      { _id: "o-missing", orderNo: "ORD-2", status: "paid", paidAt: ago(400), lines: [line("v-ok", "s1", 1)], createdAt: ago(410) },
      { _id: "o-pending-sync", orderNo: "ORD-3", status: "paid", paidAt: ago(300), stockSyncPending: true, stockSyncError: "db", lines: [line("v-ok", "s1", 1)], createdAt: ago(310) },
      { _id: "o-restock", orderNo: "ORD-4", status: "refunded", paidAt: ago(200), restockPending: true, lines: [line("v-ok", "s1", 1)], createdAt: ago(210) },
      { _id: "o-hold-expired", orderNo: "ORD-5", status: "pending_payment", reservation: { state: "held", holdExpiresAt: ago(45) }, lines: [line("v-leak", "s1", 1)], createdAt: ago(70) },
      { _id: "o-reserving", orderNo: "ORD-6", status: "pending_payment", reservation: { state: "reserving" }, heldLines: [], lines: [], createdAt: ago(50) },
    ],
    creditAccount: { _id: "m1", balance: 8 },
    creditLedger: [
      { _id: "c1", kind: "grant", delta: 20, state: undefined, idempotencyKey: "grant:2026-06", createdAt: ago(5000) },
      { _id: "c2", kind: "spend", delta: -1, state: "posted", hold: "held", feature: "mirror_generate", idempotencyKey: "mirror:stale", createdAt: ago(90) }, // never settled
      { _id: "c3", kind: "spend", delta: -1, state: "posted", hold: "refunded", feature: "mirror_generate", idempotencyKey: "mirror:norefund", createdAt: ago(80) }, // no refund row
    ],
  };
}

test("analyze flags every deliberate discrepancy in a bad fixture", () => {
  const findings = analyze(badFixture(), { now: NOW });
  const codes = new Set(findings.map((f) => f.code));
  for (const code of [
    "negative_inventory", "reserved_exceeds_onhand", "reserved_counter_mismatch", "ledger_onhand_mismatch", "unapplied_movement",
    "double_deduction", "missing_sold_movement", "stock_sync_pending", "restock_pending", "missing_collected_movement",
    "expired_reservation_still_held", "expired_order_hold_still_held", "stale_reserving_order", "reservation_hold_release_failed",
    "credit_balance_mismatch", "credit_hold_stale", "credit_refund_missing",
  ]) assert.ok(codes.has(code), `missing finding ${code}; got ${[...codes].join(", ")}`);
  const by = (code) => findings.filter((f) => f.code === code);

  const leak = by("reserved_counter_mismatch").find((f) => f.details.variantId === "v-leak");
  assert.deepEqual([leak.details.reserved, leak.details.expectedReserved, leak.details.drift], [4, 2, 2]); // r-expired (1) + o-hold-expired (1)
  assert.match(leak.message, /leaked/);
  const over = by("reserved_counter_mismatch").find((f) => f.details.variantId === "v-oversold");
  assert.deepEqual([over.details.reserved, over.details.expectedReserved], [0, 2]);
  assert.match(over.message, /oversold/);
  assert.equal(by("reserved_counter_mismatch").some((f) => f.details.variantId === "v-ok"), false, "a paid order awaiting stock conversion legitimately still holds its unit");
  assert.equal(by("double_deduction")[0].details.orderId, "o-double");
  assert.deepEqual([by("double_deduction")[0].details.expectedUnits, by("double_deduction")[0].details.deductedUnits], [2, 4]);
  assert.equal(by("missing_sold_movement")[0].details.orderId, "o-missing");
  assert.equal(by("credit_balance_mismatch")[0].details.ledgerSum, 18);
  assert.equal(by("credit_hold_stale")[0].details.idempotencyKey, "mirror:stale");
  assert.ok(findings.every((f) => f.merchantId === "m1"));
});

test("analyze is quiet on consistent data", () => {
  const clean = {
    merchantId: "m1",
    inventory: [{ variantId: "v1", storeId: "s1", onHand: 8, reserved: 2 }],
    movements: [
      { _id: "a", variantId: "v1", storeId: "s1", delta: 10, reason: "stock_in", idempotencyKey: "k1", createdAt: ago(100) },
      { _id: "b", variantId: "v1", storeId: "s1", delta: -2, reason: "stock_out", refType: "order", refId: "o1", idempotencyKey: "o1:sold", createdAt: ago(90) },
    ],
    reservations: [{ _id: "r1", variantId: "v1", storeId: "s1", qty: 2, status: "held", expiresAt: new Date(NOW.getTime() + 1000), createdAt: ago(5) }],
    orders: [{ _id: "o1", orderNo: "ORD-1", status: "paid", paidAt: ago(95), lines: [{ variantId: "v1", storeId: "s1", qty: 2 }], createdAt: ago(96) }],
    creditAccount: { _id: "m1", balance: 19 },
    creditLedger: [
      { _id: "c1", kind: "grant", delta: 20, idempotencyKey: "g", createdAt: ago(900) },
      { _id: "c2", kind: "spend", delta: -1, state: "posted", hold: "settled", feature: "x", idempotencyKey: "s1", createdAt: ago(60) },
      { _id: "c3", kind: "spend", delta: -1, state: "posted", hold: "refunded", feature: "x", idempotencyKey: "s2", createdAt: ago(60) },
      { _id: "c4", kind: "refund", delta: 1, state: "posted", feature: "x", idempotencyKey: "refund:s2", createdAt: ago(59) },
    ],
  };
  assert.deepEqual(analyze(clean, { now: NOW }), []);
});

test("reconcile on a live memory context: clean data reports nothing, injected drift is found, and nothing is written", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 6, price: 1000 });
  const co = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id, 2));
  await payOrder(api, "alpha-shop", co);
  const open = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id, 1)); // an unpaid hold
  void open;

  const clean = await reconcile(api.ctx, { now: api.ctx.now() });
  assert.equal(clean.dryRun, true);
  assert.deepEqual(clean.findings, [], formatReport(clean));

  // Inject: a leaked hold (counter bumped without any hold) and a paid order whose deduction is deleted.
  await api.ctx.repo.applyInventoryDelta({ merchantId: A.m.merchantId, variantId: A.variant._id, storeId: A.store._id, reserved: 1 });
  const mv = (await api.ctx.repo.listMovements({ merchantId: A.m.merchantId, limit: 100 })).items.find((m) => m.refType === "order");
  await api.ctx.repo.deleteMovement(mv._id);

  // Public repo/store reads only (no memory-internal _tables), so this runs unchanged on the Mongo stores too.
  const snapshot = async () => {
    const mid = A.m.merchantId;
    const store = getStore(api.ctx);
    const colls = {};
    for (const c of ["configs", "carts", "orders", "refunds", "subscriptions", "creditAccounts", "creditLedger"]) {
      colls[c] = (await store.find(c, {}, { sort: { _id: 1 }, limit: 10000 })).items;
    }
    return JSON.stringify([
      await api.ctx.repo.listInventory({ merchantId: mid }),
      (await api.ctx.repo.listMovements({ merchantId: mid, limit: 10000 })).items,
      (await api.ctx.repo.listReservations({ merchantId: mid, limit: 10000 })).items,
      colls,
    ]);
  };
  const before = await snapshot();
  const bad = await reconcile(api.ctx, { merchantIds: [A.m.merchantId], now: api.ctx.now() });
  assert.equal(await snapshot(), before, "a dry run changes no table");
  const codes = bad.findings.map((f) => f.code);
  assert.ok(codes.includes("reserved_counter_mismatch"));
  assert.ok(codes.includes("missing_sold_movement"));
  assert.ok(codes.includes("ledger_onhand_mismatch"), "the deleted deduction also shows as onHand drift");
  assert.equal(bad.summary.error >= 2, true);
  assert.match(formatReport(bad), /RECONCILE DRY RUN \(nothing was written\)/);

  // Tenant scoping: another merchant's report has none of these findings.
  const B = await api.tenant({ name: "Bravo", slug: "bravo-shop", units: 3 });
  const other = await reconcile(api.ctx, { merchantIds: [B.m.merchantId], now: api.ctx.now() });
  assert.deepEqual(other.findings, []);
  // With no merchant filter every merchant with rows is examined.
  const all = await reconcile(api.ctx, { now: api.ctx.now() });
  assert.deepEqual(all.merchants.map((m) => m.merchantId).sort(), [A.m.merchantId, B.m.merchantId].sort());
});

test("checkTarget refuses anything that is not memory or a localhost test database", () => {
  assert.equal(checkTarget({ memory: true }).ok, true);
  assert.equal(checkTarget({}).ok, false, "no uri, not memory");
  assert.equal(checkTarget({ uri: "mongodb://localhost:27017/styllo_test" }).ok, true);
  assert.equal(checkTarget({ uri: "mongodb://127.0.0.1/Styllo-TEST-2" }).ok, true);
  assert.equal(checkTarget({ uri: "mongodb://localhost:27017/styllo" }).ok, false, "db name must contain test");
  assert.equal(checkTarget({ uri: "mongodb://localhost:27017/" }).ok, false);
  assert.equal(checkTarget({ uri: "mongodb://db.example.com/styllo_test" }).ok, false, "remote host");
  assert.equal(checkTarget({ uri: "mongodb+srv://u:p@cluster0.mongodb.net/styllo_test" }).ok, false, "srv uris are refused");
  assert.equal(checkTarget({ uri: "mongodb://localhost.evil.com/styllo_test" }).ok, false);
  assert.equal(checkTarget({ uri: "http://localhost/test" }).ok, false);
  assert.equal(checkTarget({ uri: "mongodb://localhost:27017/styllo_test" }).db, "styllo_test");
});

test("reconcile-dry-run.js: refuses unsafe targets, reports a bad fixture, never prints credentials", () => {
  const run = (args, env = {}) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
  // The environment's MONGODB_URI is never used: with only it set, the script still refuses.
  const refused = run([], { MONGODB_URI: "mongodb://localhost/prod_db" });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /REFUSED/);
  assert.equal(run(["--uri=mongodb://prod.example.com/styllo_test"]).status, 2);
  const nonTest = run(["--uri=mongodb://user:secret@localhost:27017/styllo"]);
  assert.equal(nonTest.status, 2);
  assert.equal((nonTest.stdout + nonTest.stderr).includes("secret"), false, "credentials are never echoed");

  const demo = run(["--demo"]);
  assert.equal(demo.status, 0, demo.stderr);
  assert.match(demo.stdout, /nothing was written/);

  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "reconcile-")), "bad.json");
  fs.writeFileSync(file, JSON.stringify(badFixture()));
  const bad = run([`--fixture=${file}`, "--stale-minutes=15"]);
  assert.equal(bad.status, 1, bad.stderr);
  assert.match(bad.stdout, /\[ERROR\] double_deduction/);
  assert.match(bad.stdout, /\[WARN\] expired_reservation_still_held/);
  const json = run([`--fixture=${file}`, "--json"]);
  assert.equal(JSON.parse(json.stdout).dryRun, true);
});
