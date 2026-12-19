const test = require("node:test");
const assert = require("node:assert/strict");
const { startAnalyticsApp, NOW, daysAgo } = require("./harness");
const { recordUsageEvent, normalizeUsageEvent, createUsageStore, setDefaultUsageStore } = require("../usageStore");

const ADMIN = "test-admin-token-123";
let savedEnv;
test.before(() => {
  savedEnv = { admin: process.env.ADMIN_TOKEN, cost: process.env.MIRROR_COST_PER_IMAGE_INR };
  process.env.ADMIN_TOKEN = ADMIN;
  delete process.env.MIRROR_COST_PER_IMAGE_INR;
});
test.after(() => {
  for (const [k, v] of [["ADMIN_TOKEN", savedEnv.admin], ["MIRROR_COST_PER_IMAGE_INR", savedEnv.cost]]) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

/** Fixture user ids must be valid 24-hex ObjectIds: the Mongo repo casts userId/customerId. */
const uid = (n) => n.toString(16).padStart(24, "0");
const preview = (outcome, extra = {}) => ({ type: "preview", provider: "cloudflare", model: "flux-2-klein", outcome, ...extra });

test("platform dashboard requires the admin token; other tokens do not work", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const merchant = await api.registerMerchant();
  const customer = await api.registerCustomer();
  assert.equal((await api.get("/api/analytics/platform")).status, 401);
  assert.equal((await api.get("/api/analytics/platform", { token: "wrong" })).status, 401);
  assert.equal((await api.get("/api/analytics/platform", { token: merchant.token })).status, 401);
  assert.equal((await api.get("/api/analytics/platform", { token: customer.token })).status, 401);
  const ok = await api.get("/api/analytics/platform", { token: ADMIN });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.success, true);
  assert.equal((await api.get("/api/analytics/platform?days=0", { token: ADMIN })).status, 400);
  assert.equal((await api.get("/api/analytics/platform?days=9999", { token: ADMIN })).status, 400);
});

test("merchant dashboard needs a merchant token", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const customer = await api.registerCustomer();
  assert.equal((await api.get("/api/analytics/merchant")).status, 401);
  assert.equal((await api.get("/api/analytics/merchant", { token: customer.token })).status, 403);
  assert.equal((await api.get("/api/analytics/merchant", { token: ADMIN })).status, 401);
});

test("platform: preview counts, latency percentiles with sample size, usage by model", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const { usageStore } = api;
  for (const ms of [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000]) usageStore.record(preview("success", { durationMs: ms }));
  usageStore.record(preview("failure", { durationMs: 60000 }));
  usageStore.record(preview("failure"));
  usageStore.record(preview("rejected"));
  usageStore.record(preview("reused", { durationMs: 5 }));
  usageStore.record({ type: "preview", provider: "fashn", model: "fashn-vton", outcome: "success", durationMs: 12000 });

  const { data } = await api.get("/api/analytics/platform", { token: ADMIN });
  assert.equal(data.previews.requested, 15);
  assert.equal(data.previews.succeeded, 11);
  assert.equal(data.previews.failed, 2);
  assert.equal(data.previews.rejected, 1);
  assert.equal(data.previews.reused, 1);
  assert.equal(data.previews.source, "memory");
  // 11 successful timings: 1000..10000 and 12000. Failed and reused are excluded.
  assert.equal(data.latency.sampleSize, 11);
  assert.equal(data.latency.p50Ms, 6000);
  assert.equal(data.latency.p95Ms, 12000);
  assert.equal(data.latency.reliable, false);
  const flux = data.aiUsage.byModel.find((m) => m.model === "flux-2-klein");
  assert.deepEqual([flux.requests, flux.succeeded, flux.failed], [14, 10, 2]);
  assert.equal(data.aiUsage.byModel.length, 2);
});

test("platform: empty usage store reports zero samples, not invented latency", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const { data } = await api.get("/api/analytics/platform", { token: ADMIN });
  assert.equal(data.previews.requested, 0);
  assert.equal(data.latency.sampleSize, 0);
  assert.equal(data.latency.p50Ms, null);
  assert.equal(data.latency.p95Ms, null);
  assert.equal(data.aiUsage.empty, true);
  assert.equal(data.sessions.available, false);
  assert.match(data.sessions.reason, /database/i);
});

test("platform: spend appears only when a per-image cost is configured", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  api.usageStore.record(preview("success", { durationMs: 1000 }));
  api.usageStore.record(preview("success", { durationMs: 1200 }));
  api.usageStore.record(preview("failure"));
  api.usageStore.record({ type: "preview", provider: "fixture", model: "sample", outcome: "success", durationMs: 10 });

  let { data } = await api.get("/api/analytics/platform", { token: ADMIN });
  assert.equal(data.spend.configured, false);
  assert.equal(data.spend.estimatedSpendInr, null);
  assert.match(data.spend.note, /not configured/i);
  assert.equal(data.spend.billableImages, 2);

  process.env.MIRROR_COST_PER_IMAGE_INR = "not a number";
  ({ data } = await api.get("/api/analytics/platform", { token: ADMIN }));
  assert.equal(data.spend.configured, false);

  process.env.MIRROR_COST_PER_IMAGE_INR = "2.5";
  t.after(() => delete process.env.MIRROR_COST_PER_IMAGE_INR);
  ({ data } = await api.get("/api/analytics/platform", { token: ADMIN }));
  assert.equal(data.spend.configured, true);
  assert.equal(data.spend.costPerImageInr, 2.5);
  assert.equal(data.spend.billableImages, 2); // failed and fixture requests are not billed
  assert.equal(data.spend.estimatedSpendInr, 5);
});

test("platform: sessions come from the session source, filled per day", async (t) => {
  const source = {
    aggregate: async ({ since }) => ({
      available: true,
      total: 5,
      byDay: [{ date: "2026-06-15", count: 3 }, { date: "2026-06-14", count: 2 }],
      byMode: [{ name: "photo", count: 4 }, { name: "text", count: 1 }],
      byAiModel: [{ name: "groq/x", count: 5 }],
      since,
    }),
  };
  const api = await startAnalyticsApp({ sessionSource: source });
  t.after(() => api.close());
  const { data } = await api.get("/api/analytics/platform?days=7", { token: ADMIN });
  assert.equal(data.sessions.available, true);
  assert.equal(data.sessions.total, 5);
  assert.equal(data.sessions.byDay.length, 7);
  assert.deepEqual(data.sessions.byDay.at(-1), { date: "2026-06-15", sessions: 3 });
  assert.equal(data.sessions.byDay[0].sessions, 0);
  assert.equal(data.sessions.byMode[0].name, "photo");
});

test("platform: active users are distinct signed-in users per day from recorded activity only", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Shop A");
  const store = await api.seedStore(m.merchantId);
  const { product, variant } = await api.seedProduct(m.merchantId);
  const base = { merchantId: m.merchantId, productId: product._id };
  await api.event("view", { ...base, userId: uid(1), at: daysAgo(1) });
  await api.event("view", { ...base, userId: uid(1), at: daysAgo(1, 2) }); // same user, same day
  await api.event("view", { ...base, userId: uid(2), at: daysAgo(1) });
  await api.event("view", { ...base, at: daysAgo(1) }); // anonymous: not an active user
  await api.event("try_on", { ...base, userId: uid(1), at: daysAgo(0) });
  await api.reservation({ merchantId: m.merchantId, customerId: uid(3), productId: product._id, variantId: variant._id, storeId: store._id, at: daysAgo(0) });
  api.usageStore.record({ ...preview("success"), userId: uid(4) });

  const { data } = await api.get("/api/analytics/platform?days=7", { token: ADMIN });
  const au = data.activeUsers;
  assert.equal(au.available, true);
  assert.equal(au.series.length, 7);
  assert.equal(au.series.at(-2).users, 2); // u1, u2 yesterday
  assert.equal(au.series.at(-1).users, 3); // u1, u3, u4 today
  assert.equal(au.distinctInPeriod, 4);
  assert.equal(au.series[0].users, 0);
});

test("merchant: empty account says what is missing and shows no invented numbers", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const m = await api.registerMerchant();
  const { status, data } = await api.get("/api/analytics/merchant", { token: m.token });
  assert.equal(status, 200);
  assert.equal(data.empty, true);
  assert.equal(data.totals.views, 0);
  assert.ok(data.missing.length >= 2);
  assert.equal(data.conversions.trialToReservation.status, "insufficient");
  assert.equal(data.conversions.trialToReservation.ratio, null);
  assert.equal(data.returns.available, false);
  assert.deepEqual(data.topViewed, []);
});

test("merchant: tenant isolation across events, reservations, stock and stores", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const a = await api.registerMerchant("Alpha");
  const b = await api.registerMerchant("Beta");
  const storeA = await api.seedStore(a.merchantId, "Alpha Main");
  const storeB = await api.seedStore(b.merchantId, "Beta Main");
  const pa = await api.seedProduct(a.merchantId, { name: "Alpha Shirt" });
  const pb = await api.seedProduct(b.merchantId, { name: "Beta Shirt" });
  await api.events(4, "view", { merchantId: a.merchantId, productId: pa.product._id, storeId: storeA._id });
  await api.events(30, "view", { merchantId: b.merchantId, productId: pb.product._id, storeId: storeB._id });
  await api.events(12, "try_on", { merchantId: b.merchantId, productId: pb.product._id });
  await api.reservation({ merchantId: b.merchantId, customerId: uid(101), productId: pb.product._id, variantId: pb.variant._id, storeId: storeB._id, status: "collected", collectedAt: daysAgo(1) });
  await api.stock(b.merchantId, pb.variant._id, storeB._id, 1);
  await api.stock(a.merchantId, pa.variant._id, storeA._id, 50);

  const ra = (await api.get("/api/analytics/merchant", { token: a.token })).data;
  assert.equal(ra.totals.views, 4);
  assert.equal(ra.totals.tryOns, 0);
  assert.equal(ra.totals.reservations, 0);
  assert.equal(ra.totals.collected, 0);
  assert.deepEqual(ra.topViewed.map((p) => p.name), ["Alpha Shirt"]);
  assert.deepEqual(ra.branches.map((s) => s.storeName), ["Alpha Main"]);
  assert.equal(ra.lowStock.total, 0);
  assert.ok(!JSON.stringify(ra).includes("Beta"));

  // Asking for another merchant's store id must not widen or leak anything.
  const spoof = (await api.get(`/api/analytics/merchant?storeId=${storeB._id}`, { token: a.token })).data;
  assert.equal(spoof.storeId, null);
  assert.equal(spoof.totals.views, 4);
  assert.ok(!JSON.stringify(spoof).includes("Beta"));

  const rb = (await api.get("/api/analytics/merchant", { token: b.token })).data;
  assert.equal(rb.totals.views, 30);
  assert.equal(rb.totals.tryOns, 12);
  assert.equal(rb.totals.collected, 1);
  assert.equal(rb.lowStock.total, 1);
  assert.ok(!JSON.stringify(rb).includes("Alpha"));
});

test("merchant: ranks, labelled totals and conversion with and without enough data", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const m = await api.registerMerchant();
  const store = await api.seedStore(m.merchantId);
  const p1 = await api.seedProduct(m.merchantId, { name: "Linen Shirt" });
  const p2 = await api.seedProduct(m.merchantId, { name: "Denim Jacket" });
  const e = (pid, store_ = store._id) => ({ merchantId: m.merchantId, productId: pid, storeId: store_ });
  await api.events(5, "view", e(p1.product._id));
  await api.events(9, "view", e(p2.product._id));
  await api.events(6, "try_on", e(p1.product._id));
  await api.events(2, "shortlist", e(p2.product._id));
  await api.events(1, "view", { ...e(p1.product._id), at: daysAgo(60) }); // outside the 30-day period

  const res = (opts = {}) => api.reservation({ merchantId: m.merchantId, customerId: uid(100), productId: p1.product._id, variantId: p1.variant._id, storeId: store._id, ...opts });
  for (let i = 0; i < 2; i++) await res({ status: "collected", collectedAt: daysAgo(1) });
  await res({ status: "held" });
  await res({ status: "cancelled" });

  let d = (await api.get("/api/analytics/merchant", { token: m.token })).data;
  assert.deepEqual(d.topViewed.map((p) => [p.name, p.count]), [["Denim Jacket", 9], ["Linen Shirt", 5]]);
  assert.deepEqual(d.topTriedOn.map((p) => [p.name, p.count]), [["Linen Shirt", 6]]);
  assert.deepEqual(d.topShortlisted.map((p) => [p.name, p.count]), [["Denim Jacket", 2]]);
  assert.deepEqual([d.totals.views, d.totals.tryOns, d.totals.shortlists, d.totals.reservations, d.totals.collected], [14, 6, 2, 4, 2]);
  assert.deepEqual(d.reservationsByStatus, { collected: 2, held: 1, cancelled: 1 });
  assert.equal(d.conversions.trialToReservation.status, "insufficient"); // 6 try-ons < 10
  assert.equal(d.conversions.trialToReservation.numerator, 4);
  assert.equal(d.conversions.trialToReservation.denominator, 6);
  assert.equal(d.conversions.reservationToCollected.status, "insufficient"); // 4 reservations < 10
  assert.equal(d.conversions.reservationToCollected.ratio, null);

  await api.events(4, "try_on", e(p1.product._id)); // now 10 try-ons
  for (let i = 0; i < 6; i++) await res({ status: "held" }); // now 10 reservations, 2 collected
  d = (await api.get("/api/analytics/merchant", { token: m.token })).data;
  assert.equal(d.conversions.trialToReservation.status, "ok");
  assert.equal(d.conversions.trialToReservation.ratio, 1);
  assert.equal(d.conversions.reservationToCollected.status, "ok");
  assert.equal(d.conversions.reservationToCollected.ratio, 0.2);

  const week = (await api.get("/api/analytics/merchant?days=7", { token: m.token })).data;
  assert.equal(week.periodDays, 7);
  assert.equal(week.totals.views, 14);
});

test("merchant: return rate only when return movements exist", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const m = await api.registerMerchant();
  const store = await api.seedStore(m.merchantId);
  const { product, variant } = await api.seedProduct(m.merchantId);
  for (let i = 0; i < 10; i++) {
    await api.reservation({ merchantId: m.merchantId, customerId: uid(100), productId: product._id, variantId: variant._id, storeId: store._id, status: "collected", qty: 1, collectedAt: daysAgo(2) });
  }
  await api.movement({ merchantId: m.merchantId, variantId: variant._id, storeId: store._id, delta: 5, reason: "stock_in" });
  let d = (await api.get("/api/analytics/merchant", { token: m.token })).data;
  assert.equal(d.returns.available, false);

  await api.movement({ merchantId: m.merchantId, variantId: variant._id, storeId: store._id, delta: 2, reason: "return", at: daysAgo(1) });
  d = (await api.get("/api/analytics/merchant", { token: m.token })).data;
  assert.equal(d.returns.available, true);
  assert.equal(d.returns.returnedUnits, 2);
  assert.equal(d.returns.collectedUnits, 10);
  assert.equal(d.returns.ratio, 0.2);
});

test("merchant: low stock, branch performance and store filter", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const m = await api.registerMerchant();
  const s1 = await api.seedStore(m.merchantId, "Banjara Hills");
  const s2 = await api.seedStore(m.merchantId, "Madhapur");
  const a = await api.seedProduct(m.merchantId, { name: "Oxford Shirt", sku: "OX-1" });
  const b = await api.seedProduct(m.merchantId, { name: "Chinos", sku: "CH-1" });
  await api.stock(m.merchantId, a.variant._id, s1._id, 2); // low (threshold 3)
  await api.stock(m.merchantId, a.variant._id, s2._id, 40);
  await api.stock(m.merchantId, b.variant._id, s1._id, 10, 8, 3); // available 2 <= 3: low
  await api.stock(m.merchantId, b.variant._id, s2._id, 10);
  await api.reservation({ merchantId: m.merchantId, customerId: uid(100), productId: a.product._id, variantId: a.variant._id, storeId: s1._id, status: "collected", collectedAt: daysAgo(1) });
  await api.reservation({ merchantId: m.merchantId, customerId: uid(100), productId: a.product._id, variantId: a.variant._id, storeId: s2._id, status: "held" });
  await api.event("view", { merchantId: m.merchantId, productId: a.product._id, storeId: s2._id });

  const d = (await api.get("/api/analytics/merchant", { token: m.token })).data;
  assert.equal(d.lowStock.total, 2);
  assert.deepEqual(d.lowStock.items.map((r) => [r.sku, r.storeName, r.available]), [["CH-1", "Banjara Hills", 2], ["OX-1", "Banjara Hills", 2]]);
  const byName = Object.fromEntries(d.branches.map((x) => [x.storeName, x]));
  assert.equal(byName["Banjara Hills"].reservations, 1);
  assert.equal(byName["Banjara Hills"].collected, 1);
  assert.equal(byName["Banjara Hills"].unitsOnHand, 12);
  assert.equal(byName["Banjara Hills"].unitsAvailable, 4);
  assert.equal(byName["Madhapur"].reservations, 1);
  assert.equal(byName["Madhapur"].views, 1);
  assert.equal(byName["Madhapur"].collectedRatio.status, "insufficient");

  const only = (await api.get(`/api/analytics/merchant?storeId=${s2._id}`, { token: m.token })).data;
  assert.equal(only.storeId, s2._id);
  assert.deepEqual(only.branches.map((x) => x.storeName), ["Madhapur"]);
  assert.equal(only.lowStock.total, 0);
  assert.equal(only.totals.reservations, 1);
});

test("merchant: demand trend uses daily event counts with 7 and 30 day averages", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const m = await api.registerMerchant();
  const { product } = await api.seedProduct(m.merchantId);
  for (let i = 0; i < 30; i++) await api.events(2, "view", { merchantId: m.merchantId, productId: product._id, at: daysAgo(i) });
  await api.events(5, "view", { merchantId: m.merchantId, productId: product._id, at: daysAgo(0) }); // today: 7 total
  const d = (await api.get("/api/analytics/merchant?days=14", { token: m.token })).data;
  const views = d.trends.metrics.views;
  assert.equal(views.length, 14);
  assert.equal(views.at(-1).count, 7);
  assert.equal(views.at(-2).count, 2);
  assert.equal(views.at(-1).ma7, Math.round(((6 * 2 + 7) / 7) * 100) / 100);
  assert.equal(views.at(-1).ma30, Math.round(((29 * 2 + 7) / 30) * 100) / 100);
  assert.equal(d.trends.metrics.tryOns.every((p) => p.count === 0), true);
});

test("recordUsageEvent validates input, never throws and feeds the default store", () => {
  assert.equal(normalizeUsageEvent(null), null);
  assert.equal(normalizeUsageEvent({ outcome: "success" }), null);
  assert.equal(normalizeUsageEvent({ type: "preview", outcome: "great" }), null);
  const n = normalizeUsageEvent({ type: "preview", provider: " cloudflare ", model: "m", outcome: "success", durationMs: -4, costEstimateInr: "x", extra: "no", imageBase64: "AAAA" });
  assert.equal(n.provider, "cloudflare");
  assert.equal(n.durationMs, undefined);
  assert.equal(n.costEstimateInr, undefined);
  assert.equal(n.imageBase64, undefined);
  assert.equal(n.extra, undefined);

  const store = createUsageStore({ useMongo: false, maxMemory: 3 });
  setDefaultUsageStore(store);
  assert.equal(recordUsageEvent({ type: "preview", outcome: "success", durationMs: 100 }), true);
  assert.equal(recordUsageEvent({ type: "", outcome: "success" }), false);
  assert.doesNotThrow(() => recordUsageEvent(undefined));
  for (let i = 0; i < 5; i++) recordUsageEvent({ type: "preview", outcome: "failure" });
  assert.equal(store.size(), 3); // bounded buffer
  setDefaultUsageStore(null);
});

test("usage store sink: Mongo writes are best-effort and reads fall back to memory", async () => {
  const written = [];
  const model = { create: async (d) => { written.push(d); throw new Error("db down"); }, find: () => { throw new Error("db down"); } };
  const store = createUsageStore({ model, isDbReady: () => true, now: () => NOW });
  assert.equal(store.record({ type: "preview", outcome: "success", durationMs: 5 }), true);
  assert.equal(written.length, 1);
  const res = await store.list({});
  assert.equal(res.source, "memory");
  assert.equal(res.items.length, 1);
});
