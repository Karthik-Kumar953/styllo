/** Kiosk store contract on the in-memory store and on real MongoDB (skipped without STYLLO_TEST_MONGO_URI). */
const assert = require("node:assert/strict");
const { newId } = require("../../commerce/util");
const { createMemoryKioskStore } = require("../memoryStore");
const C = require("../constants");
const { parity, clock, assertIndex, reconnect, settle, seam } = require("../../commerce/__tests__/parityKit");

async function open({ mongo }) {
  if (!mongo) return createMemoryKioskStore();
  await seam.prepare();
  const store = require("../mongoStore").createMongoKioskStore();
  await store.ready();
  return store;
}

const H = 3600_000;
const kioskDoc = (clk, over = {}) => ({ merchantId: newId(), storeId: newId(), startedBy: newId(), label: "Door", createdAt: clk.now(), expiresAt: new Date(clk.t + 12 * H), ...over });
const trialDoc = (k, clk, over = {}) => ({ kioskId: k._id, merchantId: k.merchantId, storeId: k.storeId, variantId: newId(), productId: newId(), status: "pending", ticket: "T1", createdAt: clk.now(), updatedAt: clk.now(), ...over });

parity("kiosks: CRUD, list active only, tenant-scoped end, ending twice keeps the first end time", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx);
  const a = await s.createKiosk(kioskDoc(clk));
  const b = await s.createKiosk(kioskDoc(clk));
  assert.equal((await s.getKiosk(a._id)).label, "Door");
  assert.equal(await s.getKiosk("not-an-id"), null);
  assert.equal((await s.listKiosks({ merchantId: a.merchantId, now: clk.now() })).length, 1, "tenant scoped list");
  assert.equal(await s.endKiosk(a._id, { merchantId: b.merchantId, at: clk.now() }), null, "another merchant cannot end it");
  const ended = await s.endKiosk(a._id, { merchantId: a.merchantId, at: clk.now() });
  assert.ok(ended.endedAt);
  clk.t += 1000;
  const again = await s.endKiosk(a._id, { merchantId: a.merchantId, at: clk.now() });
  assert.equal(new Date(again.endedAt).getTime(), new Date(ended.endedAt).getTime());
  assert.equal((await s.listKiosks({ merchantId: a.merchantId, now: clk.now() })).length, 0);
  assert.equal((await s.listKiosks({ merchantId: a.merchantId, now: clk.now(), activeOnly: false })).length, 1);
  clk.t += 13 * H; // session expiry: a never-ended kiosk stops being active
  assert.equal((await s.listKiosks({ merchantId: b.merchantId, now: clk.now() })).length, 0);
});

parity("handoffs: single use under 12 simultaneous redeems, expiry, revoke, purge", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx);
  const k = await s.createKiosk(kioskDoc(clk));
  const h = (hash, ttl = 10 * 60_000) => s.createHandoff({ tokenHash: hash, kioskId: k._id, merchantId: k.merchantId, storeId: k.storeId, items: [{ productId: newId(), variantId: newId() }], createdAt: clk.now(), expiresAt: new Date(clk.t + ttl) });
  await h("hash-1");
  const race = await settle(Array.from({ length: 12 }, () => s.redeemHandoff("hash-1", clk.now())));
  assert.equal(race.err.length, 0);
  assert.equal(race.ok.filter(Boolean).length, 1, "a QR token redeems exactly once");
  assert.equal(await s.redeemHandoff("hash-1", clk.now()), null);
  assert.equal(await s.redeemHandoff("unknown", clk.now()), null);

  await h("hash-exp", 1000);
  clk.t += 2000;
  assert.equal(await s.redeemHandoff("hash-exp", clk.now()), null, "expired handoff cannot be redeemed");

  await h("hash-rev-1");
  await h("hash-rev-2");
  assert.equal(await s.revokeHandoffsForKiosk(k._id, clk.now()), 2);
  assert.equal(await s.redeemHandoff("hash-rev-1", clk.now()), null);
  assert.equal(await s.revokeHandoffsForKiosk(k._id, clk.now()), 0);

  clk.t += 3600_000;
  await s.purgeHandoffs(clk.now());
  await h("hash-after-purge");
  assert.ok(await s.redeemHandoff("hash-after-purge", clk.now()));
});

parity("trials: active lookups, ticket uniqueness scope, tenant filters, compare-and-set under 10 racers", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx);
  const k = await s.createKiosk(kioskDoc(clk));
  const other = await s.createKiosk(kioskDoc(clk));
  const t1 = await s.createTrial(trialDoc(k, clk, { ticket: "A1" }));
  await s.createTrial(trialDoc(k, clk, { ticket: "A2", status: "collected" }));
  await s.createTrial(trialDoc(other, clk, { ticket: "A1" }));
  assert.equal((await s.findActiveTrial({ kioskId: k._id, variantId: t1.variantId }))._id, t1._id);
  assert.equal(await s.findActiveTrial({ kioskId: other._id, variantId: t1.variantId }), null);
  assert.equal(await s.countActiveTrials({ kioskId: k._id }), 1);
  assert.equal(await s.ticketInUse({ storeId: k.storeId, ticket: "A1" }), true);
  assert.equal(await s.ticketInUse({ storeId: k.storeId, ticket: "A2" }), false, "finished tickets can be reused");
  assert.equal(await s.ticketInUse({ storeId: newId(), ticket: "A1" }), false);
  assert.equal((await s.listTrials({ merchantId: k.merchantId })).length, 2);
  assert.equal((await s.listTrials({ merchantId: k.merchantId, statuses: ["pending"] })).length, 1);
  assert.equal((await s.listTrials({ merchantId: newId() })).length, 0);
  assert.equal(await s.getTrial("zzz"), null);

  const race = await settle(Array.from({ length: 10 }, (_, i) => s.transitionTrial(t1._id, ["pending"], { status: i % 2 ? "ready" : "cancelled", updatedAt: clk.now() })));
  assert.equal(race.ok.filter(Boolean).length, 1, "only one staff/shopper action wins a pending request");
  assert.equal(await s.transitionTrial(t1._id, ["pending"], { status: "ready" }), null);
});

parity("exit PIN: set / read / replace / delete, 5 wrong tries lock, owner unlock, reset by set, per-kiosk isolation", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx);
  const merchantId = newId();
  const k1 = await s.createKiosk(kioskDoc(clk, { merchantId }));
  const k2 = await s.createKiosk(kioskDoc(clk, { merchantId }));
  const stranger = await s.createKiosk(kioskDoc(clk));
  assert.equal(await s.getExitPin(merchantId), null, "no default PIN");
  await s.setExitPin(merchantId, { hash: "h1", updatedAt: clk.now(), updatedBy: newId() });
  await s.setExitPin(merchantId, { hash: "h2", updatedAt: clk.now(), updatedBy: newId() });
  assert.equal((await s.getExitPin(merchantId)).hash, "h2");
  assert.equal(await s.getExitPin(stranger.merchantId), null);

  const fail = (id) => s.recordPinFailure(id, { now: clk.now(), max: C.PIN_MAX_FAILS, windowMs: C.PIN_FAIL_WINDOW_MS });
  for (let i = 1; i < C.PIN_MAX_FAILS; i += 1) assert.deepEqual(await fail(k1._id), { count: i, locked: false });
  assert.deepEqual(await fail(k1._id), { count: C.PIN_MAX_FAILS, locked: true });
  assert.equal((await fail(k1._id)).locked, true, "stays locked");
  assert.ok((await s.getKiosk(k1._id)).pinLockedAt);
  assert.equal((await s.getKiosk(k2._id)).pinLockedAt ?? null, null, "other kiosks are not locked");
  await s.clearPinFailures(k1._id);
  assert.ok((await s.getKiosk(k1._id)).pinLockedAt, "a success path cannot clear a lock");

  await s.clearPinLocks(stranger.merchantId, k1._id);
  assert.ok((await s.getKiosk(k1._id)).pinLockedAt, "another merchant cannot unlock it");
  await s.clearPinLocks(merchantId, k1._id);
  assert.equal((await s.getKiosk(k1._id)).pinLockedAt ?? null, null);
  assert.deepEqual(await fail(k1._id), { count: 1, locked: false });

  // the failure window rolls over
  await fail(k2._id);
  clk.t += C.PIN_FAIL_WINDOW_MS + 1000;
  assert.deepEqual(await fail(k2._id), { count: 1, locked: false });

  // setting a PIN lifts every lockout of the merchant
  for (let i = 0; i < C.PIN_MAX_FAILS; i += 1) await fail(k2._id);
  assert.ok((await s.getKiosk(k2._id)).pinLockedAt);
  await s.clearPinLocks(merchantId);
  assert.equal((await s.getKiosk(k2._id)).pinLockedAt ?? null, null);
  assert.deepEqual(await s.recordPinFailure(newId(), { now: clk.now(), max: 5, windowMs: 1000 }), { count: 0, locked: false }, "unknown kiosk");
  await s.deleteExitPin(merchantId);
  assert.equal(await s.getExitPin(merchantId), null);
});

parity("exit PIN: 20 simultaneous wrong tries lock the kiosk at the cap and never lose a count", async (_t, ctx) => {
  const clk = clock();
  const s = await open(ctx);
  const k = await s.createKiosk(kioskDoc(clk));
  const r = await settle(Array.from({ length: 20 }, () => s.recordPinFailure(k._id, { now: clk.now(), max: C.PIN_MAX_FAILS, windowMs: C.PIN_FAIL_WINDOW_MS })));
  assert.equal(r.err.length, 0);
  assert.ok((await s.getKiosk(k._id)).pinLockedAt, "locked");
  assert.equal(r.ok.filter((x) => x.locked).length >= 1, true);
  assert.ok(r.ok.every((x) => x.count <= 20));
  assert.ok((await s.getKiosk(k._id)).pinFailCount >= C.PIN_MAX_FAILS);
});

parity("indexes: unique token hash, unique PIN per merchant, TTLs", async () => {
  const s = await open({ mongo: true });
  assert.equal(s.kind, "mongo");
  const mongoose = require("mongoose");
  await assertIndex(mongoose.model("KioskHandoff"), { tokenHash: 1 }, { unique: true });
  await assertIndex(mongoose.model("KioskHandoff"), { expiresAt: 1 }, { ttl: 3600 });
  await assertIndex(mongoose.model("KioskDevice"), { expiresAt: 1 }, { ttl: 7 * 24 * 3600 });
  await assertIndex(mongoose.model("KioskTrialRequest"), { createdAt: 1 }, { ttl: 30 * 24 * 3600 });
  await assertIndex(mongoose.model("KioskExitPin"), { merchantId: 1 }, { unique: true });
}, { mongoOnly: true });

parity("duplicate token hash is rejected by the database (a token can never be shared)", async () => {
  const clk = clock();
  const s = await open({ mongo: true });
  const k = await s.createKiosk(kioskDoc(clk));
  const doc = { tokenHash: "dup-hash", kioskId: k._id, merchantId: k.merchantId, storeId: k.storeId, items: [], createdAt: clk.now(), expiresAt: new Date(clk.t + 60_000) };
  await s.createHandoff(doc);
  await assert.rejects(s.createHandoff(doc), (e) => e.code === 11000);
}, { mongoOnly: true });

parity("restart persistence: kiosk, handoff, trial and PIN lock survive a reconnect", async () => {
  const clk = clock();
  const s = await open({ mongo: true });
  const k = await s.createKiosk(kioskDoc(clk));
  await s.createHandoff({ tokenHash: "persist-1", kioskId: k._id, merchantId: k.merchantId, storeId: k.storeId, items: [], createdAt: clk.now(), expiresAt: new Date(clk.t + 60_000) });
  const t = await s.createTrial(trialDoc(k, clk));
  await s.setExitPin(k.merchantId, { hash: "persisted", updatedAt: clk.now(), updatedBy: "u" });
  for (let i = 0; i < C.PIN_MAX_FAILS; i += 1) await s.recordPinFailure(k._id, { now: clk.now(), max: C.PIN_MAX_FAILS, windowMs: C.PIN_FAIL_WINDOW_MS });
  await reconnect();
  const fresh = require("../mongoStore").createMongoKioskStore();
  await fresh.ready();
  assert.equal((await fresh.getKiosk(k._id)).label, "Door");
  assert.ok((await fresh.getKiosk(k._id)).pinLockedAt, "the lockout survives a restart (it is not an in-process counter)");
  assert.equal((await fresh.getExitPin(k.merchantId)).hash, "persisted");
  assert.equal((await fresh.getTrial(t._id)).status, "pending");
  assert.ok(await fresh.redeemHandoff("persist-1", clk.now()));
  assert.equal(await fresh.redeemHandoff("persist-1", clk.now()), null);
}, { mongoOnly: true });
