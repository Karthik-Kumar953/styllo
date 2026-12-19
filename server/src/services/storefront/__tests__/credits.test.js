const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./harness");
const { getStorefrontKit, spendAiCredits, requireAiCredits, getAiCreditBalance } = require("../index");
const { getStore } = require("../store");
const { PLANS } = require("../plans");

const S = "/api/storefront";

test("credit ledger never goes negative under concurrency", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Credits");
  const free = PLANS.free.monthlyAiCredits;
  assert.equal(await getAiCreditBalance(m.merchantId, { ctx: api.ctx }), free);

  const results = await Promise.all(Array.from({ length: free * 3 }, (_, i) => spendAiCredits(m.merchantId, { amount: 1, feature: "mirror_generate", refId: `job-${i}`, idempotencyKey: `spend-key-${i}` }, { ctx: api.ctx })));
  assert.equal(results.filter((r) => r.ok).length, free);
  assert.equal(results.filter((r) => !r.ok && r.code === "insufficient_credits").length, free * 2);
  assert.equal(await getAiCreditBalance(m.merchantId, { ctx: api.ctx }), 0);
  assert.ok(results.every((r) => r.balance >= 0));

  // The ledger agrees with the balance and holds exactly the successful spends.
  const { items } = await getStore(api.ctx).find("creditLedger", { merchantId: m.merchantId }, { limit: 500 });
  assert.equal(items.filter((e) => e.kind === "spend").length, free);
  assert.equal(items.reduce((s, e) => s + e.delta, 0), 0);
  assert.ok(items.every((e) => e.balanceAfter === null || e.balanceAfter >= 0));
  assert.equal(Math.min(...items.filter((e) => e.kind === "spend").map((e) => e.balanceAfter)), 0);

  // requireAiCredits throws a typed error instead.
  await assert.rejects(() => requireAiCredits(m.merchantId, { amount: 1, feature: "stylist_chat", idempotencyKey: "needs-credit-1" }, { ctx: api.ctx }), (e) => e.status === 409 && e.code === "insufficient_credits");
  // A larger single spend than the balance is refused without deducting.
  await getStorefrontKit(api.ctx).credits.topUp(m.merchantId, { credits: 5, idempotencyKey: "topup-key-0001" });
  const big = await spendAiCredits(m.merchantId, { amount: 6, feature: "x", idempotencyKey: "too-big-0001" }, { ctx: api.ctx });
  assert.equal(big.ok, false);
  assert.equal(big.balance, 5);
});

test("credit spends are idempotent and reject reuse for a different spend", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Credits");
  const opts = { amount: 3, feature: "mirror_generate", refId: "job-1", idempotencyKey: "same-key-0001" };
  const rs = await Promise.all(Array.from({ length: 6 }, () => spendAiCredits(m.merchantId, opts, { ctx: api.ctx })));
  assert.ok(rs.every((r) => r.ok));
  assert.equal(rs.filter((r) => !r.duplicate).length, 1);
  assert.equal(await getAiCreditBalance(m.merchantId, { ctx: api.ctx }), 17);
  await assert.rejects(() => spendAiCredits(m.merchantId, { ...opts, amount: 4 }, { ctx: api.ctx }), (e) => e.code === "idempotency_conflict");
  await assert.rejects(() => spendAiCredits(m.merchantId, { ...opts, amount: 0, idempotencyKey: "other-key-0002" }, { ctx: api.ctx }), (e) => e.status === 400);
  await assert.rejects(() => spendAiCredits(m.merchantId, { ...opts, idempotencyKey: "short" }, { ctx: api.ctx }), (e) => e.status === 400);
  assert.equal(await getAiCreditBalance(m.merchantId, { ctx: api.ctx }), 17);
});

test("credits are per merchant, roll monthly with a cap, and plans change the quota", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const a = await api.registerMerchant("Alpha Co");
  const b = await api.registerMerchant("Bravo Co");
  await spendAiCredits(a.merchantId, { amount: 5, feature: "x", idempotencyKey: "a-spend-0001" }, { ctx: api.ctx });
  assert.equal(await getAiCreditBalance(a.merchantId, { ctx: api.ctx }), 15);
  assert.equal(await getAiCreditBalance(b.merchantId, { ctx: api.ctx }), 20);

  // Next month: unused credits carry over up to one quota, then the new quota is added.
  api.clock.t += 32 * 24 * 3600 * 1000;
  assert.equal(await getAiCreditBalance(a.merchantId, { ctx: api.ctx }), 15 + 20);
  assert.equal(await getAiCreditBalance(b.merchantId, { ctx: api.ctx }), 20 + 20); // 20 carried (cap = quota) + 20
  api.clock.t += 32 * 24 * 3600 * 1000;
  assert.equal(await getAiCreditBalance(b.merchantId, { ctx: api.ctx }), 20 + 20); // carry capped at 20 again

  // Upgrading tops up by the difference, once per plan per month; downgrading never claws back.
  const up = await api.put(`${S}/admin/plan`, { plan: "pro" }, { token: a.token });
  assert.equal(up.data.credits.balance, 40 + (PLANS.pro.monthlyAiCredits - PLANS.free.monthlyAiCredits));
  const before = up.data.credits.balance;
  await api.put(`${S}/admin/plan`, { plan: "free" }, { token: a.token });
  const again = await api.put(`${S}/admin/plan`, { plan: "pro" }, { token: a.token });
  assert.equal(again.data.credits.balance, before);
  assert.equal((await api.put(`${S}/admin/plan`, { plan: "gold" }, { token: a.token })).status, 400);
});

test("usage dashboard and sandbox top-up are merchant scoped", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 3, price: 1000 });
  const B = await api.registerMerchant("Bravo");
  await spendAiCredits(A.m.merchantId, { amount: 2, feature: "mirror_generate", idempotencyKey: "usage-spend-1" }, { ctx: api.ctx });
  await spendAiCredits(A.m.merchantId, { amount: 1, feature: "stylist_chat", idempotencyKey: "usage-spend-2" }, { ctx: api.ctx });
  const co = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id, 1));
  await api.post(`${S}/alpha-shop/orders/${co.data.order._id}/pay`, { card: { number: "4242424242424242", expMonth: 12, expYear: 2099, cvc: "123" } }, { headers: { "X-Order-Token": co.data.orderToken } });

  const u = (await api.get(`${S}/admin/usage`, { token: A.m.token })).data;
  assert.equal(u.sandbox, true);
  assert.equal(u.plan.id, "free");
  assert.equal(u.credits.balance, 17);
  assert.equal(u.credits.spentThisPeriod, 3);
  assert.deepEqual(u.credits.byFeature, { mirror_generate: 2, stylist_chat: 1 });
  assert.equal(u.orders.total, 1);
  assert.equal(u.orders.paidRevenuePaise, 100000);
  assert.equal(u.orders.byStatus.paid, 1);
  assert.equal(u.catalog.publishedProducts, 1);
  const ub = (await api.get(`${S}/admin/usage`, { token: B.token })).data;
  assert.equal(ub.credits.balance, 20);
  assert.equal(ub.orders.total, 0);
  assert.equal(ub.storefront, null);

  const top = await api.post(`${S}/admin/credits/topup`, { credits: 10, idempotencyKey: "topup-abcdef01" }, { token: A.m.token });
  assert.equal(top.status, 201);
  assert.equal(top.data.balance, 27);
  assert.equal((await api.post(`${S}/admin/credits/topup`, { credits: 10, idempotencyKey: "topup-abcdef01" }, { token: A.m.token })).data.balance, 27);
  assert.equal((await api.post(`${S}/admin/credits/topup`, { credits: 5000, idempotencyKey: "topup-abcdef02" }, { token: A.m.token })).status, 400);
  assert.equal((await api.get(`${S}/admin/usage`)).status, 401);
  const plans = (await api.get(`${S}/plans`)).data;
  assert.deepEqual(plans.plans.map((p) => p.id), ["free", "pro", "enterprise"]);
});
