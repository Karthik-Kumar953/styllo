/** Developer store contract on the in-memory store and on real MongoDB (skipped without STYLLO_TEST_MONGO_URI). */
const assert = require("node:assert/strict");
const { newId } = require("../../commerce/util");
const { createMemoryStore } = require("../store/memoryStore");
const { parity, clock, assertIndex, reconnect, settle, seam } = require("../../commerce/__tests__/parityKit");

async function open({ mongo }, clk = clock()) {
  if (!mongo) return createMemoryStore({ now: clk.now });
  await seam.prepare();
  const store = require("../store/mongoStore").createMongoStore();
  await store.ready();
  return store;
}

const key = (merchantId, over = {}) => ({ merchantId, type: "secret", name: "Server", keyHash: `h-${newId()}`, hint: "sk_test_...a1b2", scopes: ["catalog:read"], status: "active", ...over });
const delivery = (merchantId, endpointId, over = {}) => ({ merchantId, endpointId, eventId: `evt_${newId()}`, type: "product.updated", payload: { a: 1 }, status: "pending", attemptCount: 0, ...over });

parity("api keys: unique hash, lookup by hash, tenant-scoped update and list, touch", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx, clk);
  const m1 = newId();
  const m2 = newId();
  const k = await s.insertKey(key(m1, { keyHash: "same-hash" }));
  await assert.rejects(s.insertKey(key(m2, { keyHash: "same-hash" })), (e) => e.code === "duplicate");
  assert.equal((await s.getKeyByHash("same-hash"))._id, k._id);
  assert.equal(await s.getKeyByHash("nope"), null);
  assert.equal(await s.getKey("not-an-id"), null);
  assert.equal(await s.updateKey(k._id, m2, { status: "revoked" }), null, "another merchant cannot revoke it");
  assert.equal((await s.updateKey(k._id, m1, { status: "revoked" })).status, "revoked");
  await s.insertKey(key(m1));
  assert.equal((await s.listKeys(m1)).length, 2);
  assert.equal((await s.listKeys(m2)).length, 0);
  const at = new Date(clk.t + 1000);
  await s.touchKey(k._id, at);
  assert.equal(new Date((await s.getKey(k._id)).lastUsedAt).getTime(), at.getTime());
  const race = await settle(Array.from({ length: 8 }, () => s.insertKey(key(m1, { keyHash: "race-hash" }))));
  assert.equal(race.ok.length, 1, "a key hash can only exist once, even on a cold start");
});

parity("webhook endpoints: CRUD with tenant scope", async (_t, ctx) => {
  const s = await open(ctx);
  const m1 = newId();
  const m2 = newId();
  const e = await s.insertEndpoint({ merchantId: m1, url: "https://example.test/hook", secret: "whsec_1", events: ["*"], status: "active" });
  assert.equal((await s.getEndpoint(e._id)).url, "https://example.test/hook");
  assert.equal(await s.updateEndpoint(e._id, m2, { status: "disabled" }), null);
  assert.equal((await s.updateEndpoint(e._id, m1, { status: "disabled" })).status, "disabled");
  assert.equal((await s.listEndpoints(m1)).length, 1);
  assert.equal((await s.listEndpoints(m2)).length, 0);
  assert.equal(await s.deleteEndpoint(e._id, m2), false);
  assert.equal(await s.deleteEndpoint(e._id, m1), true);
  assert.equal(await s.getEndpoint(e._id), null);
});

parity("deliveries: list/paging/filter, pending list, and claimDelivery lease is compare-and-set", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx, clk);
  const m = newId();
  const ep = newId();
  const d1 = await s.insertDelivery(delivery(m, ep));
  const d2 = await s.insertDelivery(delivery(m, ep, { status: "delivered" }));
  await s.insertDelivery(delivery(newId(), ep));
  const all = await s.listDeliveries({ merchantId: m });
  assert.equal(all.total, 2);
  assert.deepEqual(all.items.map((d) => d._id), [d2._id, d1._id], "newest first");
  assert.equal((await s.listDeliveries({ merchantId: m, status: "pending" })).total, 1);
  assert.equal((await s.listDeliveries({ merchantId: m, endpointId: newId() })).total, 0);
  assert.equal((await s.listPendingDeliveries()).length, 2);
  assert.equal((await s.updateDelivery(d1._id, { attemptCount: 1, lastStatus: 500 })).attemptCount, 1);

  // 10 dispatchers race to claim the same pending delivery: exactly one gets it
  const race = await settle(Array.from({ length: 10 }, () => s.claimDelivery(d1._id, { now: clk.now(), leaseMs: 15000 })));
  assert.equal(race.err.length, 0);
  assert.equal(race.ok.filter(Boolean).length, 1);
  clk.t += 14_000;
  assert.equal(await s.claimDelivery(d1._id, { now: clk.now(), leaseMs: 15000 }), null, "lease still held");
  clk.t += 2_000;
  const again = await s.claimDelivery(d1._id, { now: clk.now(), leaseMs: 15000 });
  assert.ok(again, "an expired lease can be taken over");
  assert.ok(new Date(again.leaseUntil).getTime() > clk.t);
  // finishing the attempt clears the lease so the next retry can claim it
  await s.updateDelivery(d1._id, { leaseUntil: null });
  assert.ok(await s.claimDelivery(d1._id, { now: clk.now(), leaseMs: 15000 }));
  // a delivered one is returned as is (the caller sees it is not pending); unknown ids give null
  assert.equal((await s.claimDelivery(d2._id, { now: clk.now() })).status, "delivered");
  assert.equal(await s.claimDelivery(newId(), { now: clk.now() }), null);
});

parity("try-on sessions: unique sessionId (Mongo), expiry is stored for the service to check", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx, clk);
  const m = newId();
  const expiresAt = new Date(clk.t + 60_000);
  await s.insertSession({ sessionId: "tos_1", merchantId: m, keyId: newId(), origin: "https://shop.test", context: { productId: "p" }, expiresAt });
  const got = await s.getSession("tos_1");
  assert.equal(new Date(got.expiresAt).getTime(), expiresAt.getTime());
  assert.equal(got.context.productId, "p");
  assert.equal(await s.getSession("missing"), null);
  // First writer wins on both stores: a second insert with the same sessionId is refused and the original is kept.
  await assert.rejects(s.insertSession({ sessionId: "tos_1", merchantId: m, keyId: newId(), context: { productId: "other" }, expiresAt }), (e) => e.code === "duplicate");
  assert.equal((await s.getSession("tos_1")).context.productId, "p");
});

parity("try-on sessions: 10 parallel claims with max 3 -> exactly 3 succeed; release gives one back, never below zero", async (_t, ctx) => {
  const s = await open(ctx);
  const expiresAt = new Date(Date.now() + 60_000);
  await s.insertSession({ sessionId: "tos_use", merchantId: newId(), keyId: newId(), context: {}, expiresAt });
  const r = await settle(Array.from({ length: 10 }, () => s.claimSessionUse("tos_use", 3)));
  assert.equal(r.err.length, 0, r.err.map((e) => e.message).join(","));
  assert.equal(r.ok.filter(Boolean).length, 3, "exactly max claims win");
  assert.equal((await s.getSession("tos_use")).uses, 3);
  assert.equal(await s.claimSessionUse("tos_use", 3), false);
  await s.releaseSessionUse("tos_use");
  assert.equal((await s.getSession("tos_use")).uses, 2);
  assert.equal(await s.claimSessionUse("tos_use", 3), true, "a released generation can be claimed again");
  for (let i = 0; i < 6; i += 1) await s.releaseSessionUse("tos_use");
  assert.equal((await s.getSession("tos_use")).uses, 0, "uses never goes negative");
  assert.equal(await s.claimSessionUse("tos_missing", 3), false, "an unknown session cannot be claimed");
  await s.releaseSessionUse("tos_missing"); // no throw
  // A session stored without a counter (written before the field existed) counts as zero uses.
  if (ctx.mongo) {
    const M = require("../../../models/developer");
    await M.TryOnSession.collection.insertOne({ sessionId: "tos_legacy", merchantId: new (require("mongoose").Types.ObjectId)(), keyId: "k", context: {}, expiresAt });
    assert.equal(await s.claimSessionUse("tos_legacy", 1), true);
    assert.equal(await s.claimSessionUse("tos_legacy", 1), false);
  }
});

parity("usage counters: 25 simultaneous increments of one bucket lose nothing; buckets and tenants stay separate", async (_t, ctx) => {
  const s = await open(ctx);
  const m = newId();
  const base = { merchantId: m, keyId: "k1", day: "2026-06-01", route: "/v1/x" };
  const r = await settle(Array.from({ length: 25 }, (_, i) => s.incUsage({ ...base, outcome: i % 5 === 0 ? "clientError" : "ok" })));
  assert.equal(r.err.length, 0, r.err.map((e) => e.message).join(","));
  await s.incUsage({ ...base, route: "/v1/y", outcome: "ok" });
  await s.incUsage({ ...base, merchantId: newId(), outcome: "ok" });
  await s.incUsage({ ...base, day: "2026-05-01", outcome: "ok" });
  const rows = await s.getUsage({ merchantId: m, sinceDay: "2026-06-01" });
  assert.equal(rows.length, 2);
  const x = rows.find((u) => u.route === "/v1/x");
  assert.deepEqual([x.total, x.ok, x.clientError], [25, 20, 5]);
  assert.equal((await s.getUsage({ merchantId: m, sinceDay: "2026-05-01" })).length, 3);
  assert.equal((await s.getUsage({ merchantId: m, sinceDay: "2026-05-01", keyId: "other" })).length, 0);
});

parity("idempotency records: unique per merchant+key, the first writer wins on both stores", async (_t, ctx) => {
  const s = await open(ctx);
  const m = newId();
  const rec = (n) => ({ merchantId: m, key: "idem-1", requestHash: `hash-${n}`, status: 200, response: { n } });
  assert.equal(await s.getIdem(m, "idem-1"), null);
  await s.putIdem(rec(1));
  await s.putIdem(rec(2));
  const got = await s.getIdem(m, "idem-1");
  assert.equal(got.response.n, 1, "first response is kept (a replay must see the original)");
  assert.equal(await s.getIdem(newId(), "idem-1"), null, "scoped by merchant");
  const race = await settle(Array.from({ length: 6 }, (_, i) => s.putIdem({ ...rec(i), key: "idem-race" })));
  assert.equal(race.err.length, 0);
  assert.ok(await s.getIdem(m, "idem-race"));
});

parity("indexes: unique hash/session/usage/idempotency and every TTL index exist", async () => {
  await open({ mongo: true });
  const M = require("../../../models/developer");
  await assertIndex(M.ApiKey, { keyHash: 1 }, { unique: true });
  await assertIndex(M.TryOnSession, { sessionId: 1 }, { unique: true });
  await assertIndex(M.TryOnSession, { expiresAt: 1 }, { ttl: 3600 });
  await assertIndex(M.ApiUsage, { merchantId: 1, keyId: 1, day: 1, route: 1 }, { unique: true });
  await assertIndex(M.ApiUsage, { createdAt: 1 }, { ttl: 400 * 24 * 3600 });
  await assertIndex(M.IdempotencyRecord, { merchantId: 1, key: 1 }, { unique: true });
  await assertIndex(M.IdempotencyRecord, { createdAt: 1 }, { ttl: 24 * 3600 });
  await assertIndex(M.WebhookDelivery, { createdAt: 1 }, { ttl: 30 * 24 * 3600 });
}, { mongoOnly: true });

parity("a cold store enforces uniqueness without anyone awaiting ready() first (write path waits for indexes)", async () => {
  await seam.prepare(); // empty database: every unique index is gone
  const store = require("../store/mongoStore").createMongoStore(); // note: ready() is NOT called
  const h = `cold-${newId()}`;
  const r = await settle(Array.from({ length: 8 }, () => store.insertKey(key(newId(), { keyHash: h }))));
  assert.equal(r.ok.length, 1);
}, { mongoOnly: true });

parity("restart persistence: keys, deliveries and the idempotency record survive a reconnect", async () => {
  const s = await open({ mongo: true });
  const m = newId();
  const k = await s.insertKey(key(m, { keyHash: "persist-h" }));
  const d = await s.insertDelivery(delivery(m, newId()));
  await s.putIdem({ merchantId: m, key: "persist", requestHash: "h", status: 200, response: { ok: true } });
  await reconnect();
  const fresh = require("../store/mongoStore").createMongoStore();
  assert.equal((await fresh.getKeyByHash("persist-h"))._id, k._id);
  assert.equal((await fresh.getDelivery(d._id)).status, "pending");
  assert.equal((await fresh.getIdem(m, "persist")).response.ok, true);
}, { mongoOnly: true });
