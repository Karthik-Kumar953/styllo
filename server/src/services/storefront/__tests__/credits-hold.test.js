const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./harness");
const { getStorefrontKit, holdAiCredits, settleAiCredits, refundAiCredits, getAiCreditBalance, spendAiCredits } = require("../index");
const { getStore } = require("../store");

const hold = (api, m, key, amount = 1) => holdAiCredits(m.merchantId, { amount, feature: "mirror_generate", idempotencyKey: key }, { ctx: api.ctx });

test("hold / settle / refund: exactly-once, compensating entries, net summary", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Credits");
  const kit = getStorefrontKit(api.ctx);

  const h = await hold(api, m, "hold-key-0001", 3);
  assert.deepEqual([h.ok, h.duplicate, h.hold, h.balance], [true, false, "held", 17]);
  const dup = await hold(api, m, "hold-key-0001", 3);
  assert.deepEqual([dup.ok, dup.duplicate, dup.balance], [true, true, 17], "same key: no second charge");
  assert.equal(await settleAiCredits(m.merchantId, "hold-key-0001", {}, { ctx: api.ctx }), true);
  assert.equal(await settleAiCredits(m.merchantId, "hold-key-0001", {}, { ctx: api.ctx }), false, "settling twice is a no-op");
  assert.equal((await refundAiCredits(m.merchantId, "hold-key-0001", {}, { ctx: api.ctx })).refunded, false, "a settled charge cannot be refunded");
  assert.equal(await getAiCreditBalance(m.merchantId, { ctx: api.ctx }), 17);

  await hold(api, m, "hold-key-0002", 2);
  const refunds = await Promise.all(Array.from({ length: 5 }, () => refundAiCredits(m.merchantId, "hold-key-0002", { reason: "provider failed" }, { ctx: api.ctx })));
  assert.equal(refunds.filter((r) => r.refunded).length, 1, "exactly one refund");
  assert.equal(await getAiCreditBalance(m.merchantId, { ctx: api.ctx }), 17);
  assert.equal(await settleAiCredits(m.merchantId, "hold-key-0002", {}, { ctx: api.ctx }), false, "a refunded hold cannot be settled");

  const { items } = await getStore(api.ctx).find("creditLedger", { merchantId: m.merchantId }, { limit: 100 });
  assert.equal(items.filter((e) => e.kind === "refund").length, 1);
  assert.equal(items.reduce((s, e) => s + e.delta, 0), 17, "ledger sum equals the balance");
  const summary = await kit.credits.summary(m.merchantId);
  assert.equal(summary.spentThisPeriod, 3, "a refunded spend is netted out of usage");
  assert.deepEqual(summary.byFeature, { mirror_generate: 3 });
  // Tenant isolation: another merchant cannot touch this hold.
  const other = await api.registerMerchant("Other");
  assert.equal((await refundAiCredits(other.merchantId, "hold-key-0001", {}, { ctx: api.ctx })).refunded, false);
});

test("a replay while a spend is still pending is never reported as paid (no free ride between claim and rollback)", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Credits");
  const store = getStore(api.ctx);
  // A spend whose claim was written but whose deduction has not been confirmed.
  await store.insert("creditLedger", { merchantId: m.merchantId, kind: "spend", delta: -5, state: "pending", feature: "mirror_generate", idempotencyKey: "pending-key-001", balanceAfter: null, createdAt: api.ctx.now() });
  await assert.rejects(() => spendAiCredits(m.merchantId, { amount: 5, feature: "mirror_generate", idempotencyKey: "pending-key-001" }, { ctx: api.ctx }), (e) => e.code === "credit_spend_in_progress" && e.status === 409);

  // Parallel same-key spends that cannot be afforded: every one is refused, nothing is deducted, no ledger row is left.
  const results = await Promise.all(Array.from({ length: 6 }, () => spendAiCredits(m.merchantId, { amount: 25, feature: "x", idempotencyKey: "too-much-00001" }, { ctx: api.ctx })));
  assert.ok(results.every((r) => r.ok === false && r.code === "insufficient_credits"), JSON.stringify(results.map((r) => r.ok)));
  assert.equal(await getAiCreditBalance(m.merchantId, { ctx: api.ctx }), 20);
  const { items } = await store.find("creditLedger", { merchantId: m.merchantId, idempotencyKey: "too-much-00001" }, { limit: 10 });
  assert.equal(items.length, 0);
});

test("parallel holds with different keys never overdraw", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Credits");
  const results = await Promise.all(Array.from({ length: 50 }, (_, i) => hold(api, m, `par-hold-${String(i).padStart(4, "0")}`, 1)));
  assert.equal(results.filter((r) => r.ok).length, 20);
  assert.equal(await getAiCreditBalance(m.merchantId, { ctx: api.ctx }), 0);
});

test("sandbox top-up is capped per day", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Credits");
  const saved = process.env.STOREFRONT_TOPUP_DAILY_CAP;
  process.env.STOREFRONT_TOPUP_DAILY_CAP = "100";
  t.after(() => (saved === undefined ? delete process.env.STOREFRONT_TOPUP_DAILY_CAP : (process.env.STOREFRONT_TOPUP_DAILY_CAP = saved)));
  const credits = getStorefrontKit(api.ctx).credits;
  assert.equal((await credits.topUp(m.merchantId, { credits: 60, idempotencyKey: "topup-cap-0001" })).balance, 80);
  assert.equal((await credits.topUp(m.merchantId, { credits: 60, idempotencyKey: "topup-cap-0001" })).duplicate, true, "replay is not a second top-up");
  await assert.rejects(() => credits.topUp(m.merchantId, { credits: 60, idempotencyKey: "topup-cap-0002" }), (e) => e.code === "topup_cap");
  assert.equal((await credits.topUp(m.merchantId, { credits: 40, idempotencyKey: "topup-cap-0003" })).balance, 120);
  api.clock.t += 86400_000; // next UTC day
  assert.equal((await credits.topUp(m.merchantId, { credits: 60, idempotencyKey: "topup-cap-0004" })).duplicate, false);
});
