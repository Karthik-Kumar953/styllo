/**
 * Analytics read paths and the usage sink on real MongoDB (skipped without STYLLO_TEST_MONGO_URI).
 * The merchant dashboard is built from the same scenario on the in-memory repo and on MongoDB and must be identical.
 */
const assert = require("node:assert/strict");
const { createContext } = require("../../commerce/context");
const { createMemoryRepo } = require("../../commerce/repo/memoryRepo");
const { buildMerchantDashboard } = require("../merchantService");
const src = require("../sources");
const { createUsageStore } = require("../usageStore");
const { createSessionSource } = require("../sessionSource");
const { parity, clock, assertIndex, reconnect, seam } = require("../../commerce/__tests__/parityKit");

const id = (n) => n.toString(16).padStart(24, "0");
const NOW = new Date("2026-06-15T12:00:00.000Z");
const DAY = 86400_000;
const ago = (days) => new Date(NOW.getTime() - days * DAY);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function mongoRepo(now) {
  await seam.prepare();
  const repo = require("../../commerce/repo/mongoRepo").createMongoRepo({ now });
  await repo.ready();
  return repo;
}

/** Same data, deterministic ids, whichever repository backs it. */
async function seedScenario(repo) {
  const M = id(1);
  const OTHER = id(2);
  await repo.createMerchant({ _id: M, name: "Acme", ownerUserId: id(10) });
  await repo.createMerchant({ _id: OTHER, name: "Rival", ownerUserId: id(11) });
  const s1 = await repo.createStore({ _id: id(21), merchantId: M, name: "Banjara Hills" });
  const s2 = await repo.createStore({ _id: id(22), merchantId: M, name: "Jubilee Hills" });
  await repo.createStore({ _id: id(23), merchantId: OTHER, name: "Rival store" });
  const products = [];
  for (let i = 0; i < 3; i += 1) {
    const p = await repo.createProduct({ _id: id(30 + i), merchantId: M, name: `Product ${i}`, status: "published", demo: i === 2 });
    const v = await repo.createVariant({ _id: id(40 + i), merchantId: M, productId: p._id, sku: `SKU-${i}`, size: "M", color: "white", price: 1000 + i });
    products.push({ p, v });
  }
  for (const [i, { v }] of products.entries()) {
    await repo.applyInventoryDelta({ merchantId: M, variantId: v._id, storeId: s1._id, onHand: 10 - i * 4 });
    await repo.applyInventoryDelta({ merchantId: M, variantId: v._id, storeId: s2._id, onHand: 2 });
  }
  const ev = (n, type, productIdx, daysAgo, storeId = s1._id, merchantId = M) =>
    repo.insertEvent({ _id: id(100 + n), type, merchantId, productId: products[productIdx].p._id, storeId, userId: id(200 + (n % 4)), createdAt: ago(daysAgo) });
  let n = 0;
  for (const [type, p, d, st] of [["view", 0, 1, s1._id], ["view", 0, 2, s1._id], ["view", 1, 3, s2._id], ["try_on", 0, 1, s1._id], ["try_on", 1, 4, s2._id], ["shortlist", 2, 5, s1._id], ["reservation", 0, 2, s1._id], ["collected", 0, 1, s1._id], ["view", 1, 40, s1._id]]) {
    await ev(++n, type, p, d, st);
  }
  await ev(++n, "view", 0, 1, id(23), OTHER);
  const resv = (k, status, daysAgo, storeId, over = {}) =>
    repo.createReservation({
      _id: id(300 + k), merchantId: M, customerId: id(400 + k), productId: products[k % 3].p._id, variantId: products[k % 3].v._id, storeId, qty: 1 + (k % 2),
      status, idempotencyKey: `an-${k}`, expiresAt: ago(daysAgo - 1), createdAt: ago(daysAgo), snapshot: { productName: `Product ${k % 3}` }, ...over,
    });
  await resv(1, "collected", 3, s1._id, { collectedAt: ago(2) });
  await resv(2, "held", 1, s1._id);
  await resv(3, "cancelled", 6, s2._id);
  await resv(4, "collected", 9, s2._id, { collectedAt: ago(8) });
  await repo.createReservation({ _id: id(399), merchantId: OTHER, customerId: id(499), productId: id(33), variantId: id(43), storeId: id(23), qty: 1, status: "held", idempotencyKey: "an-other", expiresAt: ago(0), createdAt: ago(1), snapshot: {} });
  await repo.insertMovement({ _id: id(500), merchantId: M, variantId: products[0].v._id, storeId: s1._id, delta: 1, reason: "return", idempotencyKey: "ret-1", createdAt: ago(2) });
  await repo.insertMovement({ _id: id(501), merchantId: M, variantId: products[1].v._id, storeId: s2._id, delta: 1, reason: "return", idempotencyKey: "ret-2", createdAt: ago(20) });
  await repo.insertMovement({ _id: id(502), merchantId: M, variantId: products[1].v._id, storeId: s2._id, delta: 5, reason: "stock_in", idempotencyKey: "in-1", createdAt: ago(2) });
  return { M, OTHER, s1, s2 };
}

const plain = (v) => JSON.parse(JSON.stringify(v));

parity("read paths: events, reservations, returns, stores, inventory and names are the same on both repositories and tenant scoped", async () => {
  const mem = createContext({ repo: createMemoryRepo({ now: () => NOW }), now: () => NOW });
  const mon = createContext({ repo: await mongoRepo(() => NOW), now: () => NOW });
  const a = await seedScenario(mem.repo);
  await seedScenario(mon.repo);
  const norm = (rows) => plain(rows).map((r) => JSON.stringify(r)).sort();
  for (const [name, fn] of [
    ["events", (c) => src.loadEvents(c, { merchantId: a.M, since: ago(30) })],
    ["reservations", (c) => src.loadReservations(c, { merchantId: a.M })],
    ["returns", (c) => src.loadReturnMovements(c, { merchantId: a.M, since: ago(10) })],
  ]) {
    const [x, y] = [await fn(mem), await fn(mon)];
    assert.equal(y.truncated, x.truncated, name);
    assert.deepEqual(norm(y.items), norm(x.items), name);
    assert.ok(y.items.length > 0, `${name} has data`);
  }
  for (const [name, fn] of [
    ["stores", (c) => src.loadStores(c, a.M)],
    ["inventory", (c) => src.loadInventory(c, a.M)],
    ["variants", (c) => src.loadVariants(c, a.M)],
  ]) assert.deepEqual(norm(await fn(mon)), norm(await fn(mem)), name);
  const names = await src.loadProductNames(mon, a.M, [id(30), id(31), id(33)]);
  assert.deepEqual([...names.names.entries()].sort(), [[id(30), "Product 0"], [id(31), "Product 1"]], "another merchant's / unknown product ids are not resolved");
  assert.equal((await src.loadProductNames(mon, a.OTHER, [id(30)])).names.size, 0);
  assert.equal(await src.merchantHasDemoProducts(mon, a.M), true);
  assert.equal(await src.merchantHasDemoProducts(mon, a.OTHER), false);
  assert.equal((await src.loadEvents(mon, { merchantId: a.OTHER, since: ago(30) })).items.length, 1, "isolation: only the other merchant's own event");
}, { mongoOnly: true });

parity("merchant dashboard built from MongoDB equals the one built from memory (same scenario, fixed clock)", async () => {
  const mem = createContext({ repo: createMemoryRepo({ now: () => NOW }), now: () => NOW });
  const mon = createContext({ repo: await mongoRepo(() => NOW), now: () => NOW });
  const a = await seedScenario(mem.repo);
  await seedScenario(mon.repo);
  for (const opts of [{ days: 30 }, { days: 7 }, { days: 30, storeId: a.s1._id }]) {
    const [x, y] = [await buildMerchantDashboard({ ctx: mem, merchantId: a.M, now: NOW, ...opts }), await buildMerchantDashboard({ ctx: mon, merchantId: a.M, now: NOW, ...opts })];
    assert.deepEqual(plain(y), plain(x), JSON.stringify(opts));
  }
  const empty = await buildMerchantDashboard({ ctx: mon, merchantId: id(99), now: NOW, days: 30 });
  assert.ok(empty, "an unknown merchant gets an empty dashboard, not an error");
}, { mongoOnly: true });

parity("usage sink: events are persisted, read back from the database, survive a restart; indexes and caps hold", async () => {
  await seam.prepare();
  const mongoose = require("mongoose");
  const clk = clock();
  const store = createUsageStore({ now: clk.now });
  assert.equal(store.record({ type: "preview", provider: "cloudflare", model: "flux", outcome: "success", durationMs: 1200, userId: "u1" }), true);
  assert.equal(store.record({ type: "preview", provider: "cloudflare", model: "flux", outcome: "failure" }), true);
  assert.equal(store.record({ type: "preview", outcome: "bogus" }), false, "invalid outcome is not stored");
  const M = mongoose.models.AnalyticsUsageEvent;
  for (let i = 0; i < 40 && (await M.countDocuments()) < 2; i += 1) await sleep(50);
  assert.equal(await M.countDocuments(), 2);
  const fromDb = await store.list({ since: new Date(clk.t - 1000) });
  assert.equal(fromDb.source, "database");
  assert.equal(fromDb.items.length, 2);
  assert.ok(fromDb.items.every((e) => e._id === undefined && e.__v === undefined));
  assert.equal((await store.list({ since: new Date(clk.t + 60_000) })).items.length, 0);
  await M.init(); // indexes are built in the background after the model first compiles
  await assertIndex(M, { createdAt: 1 }, { ttl: 400 * 24 * 3600 });
  await assertIndex(M, { type: 1, createdAt: -1 });

  await reconnect();
  const fresh = createUsageStore({ now: clk.now }); // a restarted server has an empty memory buffer
  const after = await fresh.list({});
  assert.equal(after.source, "database");
  assert.equal(after.items.length, 2, "usage survives a restart");

  await mongoose.disconnect();
  const down = await fresh.list({});
  assert.equal(down.source, "memory", "with the database down the dashboard says it is reading memory");
  assert.equal(down.items.length, 0);
  assert.equal(fresh.record({ type: "preview", outcome: "success" }), true, "recording never throws while the database is down");
  await mongoose.connect(seam.uri, { serverSelectionTimeoutMS: 8000 });
}, { mongoOnly: true });

parity("analyzer sessions aggregate: totals, per day (UTC), per mode and per model from real documents", async () => {
  await seam.prepare();
  const Session = require("../../../models/Session");
  await Session.init(); // indexes build in the background after the model first compiles
  const mk = (sessionId, mode, daysAgo, aiModel) => ({ sessionId, mode, createdAt: ago(daysAgo), result: { ok: true }, ...(aiModel ? { aiModel } : {}) });
  await Session.create([mk("s1", "photo", 1, "llama"), mk("s2", "photo", 1, "llama"), mk("s3", "text", 2, "gemma"), mk("s4", "form", 3), mk("old", "photo", 90, "llama")]);
  const prev = process.env.MONGODB_URI;
  const res = await createSessionSource().aggregate({ since: ago(10) });
  if (prev === undefined) delete process.env.MONGODB_URI;
  assert.equal(res.available, true);
  assert.equal(res.total, 4);
  assert.deepEqual(res.byDay, [{ date: "2026-06-12", count: 1 }, { date: "2026-06-13", count: 1 }, { date: "2026-06-14", count: 2 }]);
  assert.deepEqual(res.byMode.map((m) => m.name).sort(), ["form", "photo", "text"]);
  assert.equal(res.byMode.find((m) => m.name === "photo").count, 2);
  assert.deepEqual(res.byAiModel.map((m) => [m.name, m.count]), [["llama", 2], ["gemma", 1]]);
  await assert.rejects(Session.create({ sessionId: "s1", mode: "photo", result: {} }), (e) => e.code === 11000, "sessionId is unique");
}, { mongoOnly: true });
