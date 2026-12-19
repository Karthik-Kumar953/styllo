/**
 * Commerce repository contract: the same assertions run on the in-memory repo
 * and on real MongoDB (skipped unless STYLLO_TEST_MONGO_URI is set; run it with
 * `node scripts/mongo-test-harness.js -- node --test --test-concurrency=1 <file>`).
 */
const assert = require("node:assert/strict");
const { newId } = require("../util");
const { createMemoryRepo } = require("../repo/memoryRepo");
const { parity, clock, assertIndex, reconnect, settle, seam } = require("./parityKit");

async function open({ mongo }, clk = clock()) {
  if (!mongo) return { repo: createMemoryRepo({ now: clk.now }), clk };
  await seam.prepare();
  const repo = require("../repo/mongoRepo").createMongoRepo({ now: clk.now });
  await repo.ready();
  return { repo, clk };
}

const mk = {
  user: (over = {}) => ({ name: "Asha", email: `u${newId().slice(0, 6)}@example.test`, passwordHash: "hash", role: "customer", ...over }),
  variant: (merchantId, productId, over = {}) => ({ merchantId, productId, sku: `SKU-${newId().slice(0, 6).toUpperCase()}`, size: "M", color: "white", price: 1299, ...over }),
  reservation: (over = {}) => ({
    merchantId: newId(), customerId: newId(), productId: newId(), variantId: newId(), storeId: newId(), qty: 1,
    idempotencyKey: `k-${newId()}`, expiresAt: new Date(Date.now() + 30 * 86400_000), snapshot: { productName: "Shirt" }, ...over,
  }),
};

async function seedShop(repo, name = "Shop") {
  const owner = await repo.createUser(mk.user({ role: "merchant_owner" }));
  const merchant = await repo.createMerchant({ name, ownerUserId: owner._id });
  const store = await repo.createStore({ merchantId: merchant._id, name: "Main" });
  const product = await repo.createProduct({ merchantId: merchant._id, name: "Linen Shirt", brand: "Acme", category: "shirt", colors: ["white"], status: "published" });
  const variant = await repo.createVariant(mk.variant(merchant._id, product._id));
  return { owner, merchant, store, product, variant };
}

parity("users: CRUD, case-insensitive unique email, delete frees the email", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const u = await repo.createUser(mk.user({ email: "Asha@Example.Test" }));
  assert.equal(u.email, "asha@example.test");
  assert.equal(typeof u._id, "string");
  assert.equal((await repo.getUserById(u._id)).name, "Asha");
  assert.equal((await repo.getUserByEmail("ASHA@example.test"))._id, u._id);
  await assert.rejects(repo.createUser(mk.user({ email: "asha@example.test" })), (e) => e.code === "duplicate");
  assert.equal((await repo.updateUser(u._id, { name: "Asha K" })).name, "Asha K");
  assert.equal(await repo.updateUser(newId(), { name: "x" }), null);
  assert.equal(await repo.deleteUser(u._id), true);
  assert.equal(await repo.deleteUser(u._id), false);
  const again = await repo.createUser(mk.user({ email: "asha@example.test" }));
  assert.ok(again._id);
});

parity("users: simultaneous registrations of one email -> exactly one wins", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const { ok, err } = await settle(Array.from({ length: 12 }, () => repo.createUser(mk.user({ email: "race@example.test" }))));
  assert.equal(ok.length, 1);
  assert.equal(err.length, 11);
  assert.ok(err.every((e) => e.code === "duplicate"));
});

parity("stores: listStores order matches memory (case-insensitive), tenant filter and tenant-scoped update", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const a = await repo.createMerchant({ name: "A", ownerUserId: newId() });
  const b = await repo.createMerchant({ name: "B", ownerUserId: newId() });
  for (const name of ["Zeta", "alpha", "Beta", "gamma"]) await repo.createStore({ merchantId: a._id, name });
  const other = await repo.createStore({ merchantId: b._id, name: "Other" });
  assert.deepEqual((await repo.listStores({ merchantId: a._id })).map((s) => s.name), ["alpha", "Beta", "gamma", "Zeta"]);
  assert.equal((await repo.listStores({ merchantId: b._id })).length, 1);
  assert.equal(await repo.updateStore(other._id, a._id, { name: "Hacked" }), null);
  assert.equal((await repo.getStore(other._id)).name, "Other");
  assert.equal((await repo.updateStore(other._id, b._id, { name: "Renamed" })).name, "Renamed");
  assert.equal((await repo.listStores({ merchantId: a._id, active: false })).length, 0);
});

parity("staff: unique (merchant,user); products and variants are tenant scoped; duplicate SKU per merchant only", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const A = await seedShop(repo, "A");
  const B = await seedShop(repo, "B");
  await repo.createStaff({ merchantId: A.merchant._id, userId: A.owner._id, role: "owner" });
  await assert.rejects(repo.createStaff({ merchantId: A.merchant._id, userId: A.owner._id, role: "staff" }), (e) => e.code === "duplicate");
  assert.equal((await repo.listStaff(A.merchant._id)).length, 1);
  assert.equal((await repo.listStaff(B.merchant._id)).length, 0);

  assert.equal(await repo.updateProduct(A.product._id, B.merchant._id, { name: "Stolen" }), null);
  assert.equal(await repo.deleteProduct(A.product._id, B.merchant._id), false);
  assert.equal(await repo.updateVariant(A.variant._id, B.merchant._id, { price: 1 }), null);
  assert.equal(await repo.deleteVariant(A.variant._id, B.merchant._id), false);
  assert.equal((await repo.getProduct(A.product._id)).name, "Linen Shirt");

  await assert.rejects(repo.createVariant(mk.variant(A.merchant._id, A.product._id, { sku: A.variant.sku })), (e) => e.code === "duplicate");
  const sameSkuOtherTenant = await repo.createVariant(mk.variant(B.merchant._id, B.product._id, { sku: A.variant.sku }));
  assert.ok(sameSkuOtherTenant._id);
  const second = await repo.createVariant(mk.variant(A.merchant._id, A.product._id));
  await assert.rejects(repo.updateVariant(second._id, A.merchant._id, { sku: A.variant.sku }), (e) => e.code === "duplicate");
  assert.equal((await repo.getVariantBySku(A.merchant._id, A.variant.sku))._id, A.variant._id);
  assert.equal(await repo.getVariantBySku(newId(), A.variant.sku), null);
});

parity("products: search tokens, filters, paging and total", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const { merchant } = await seedShop(repo);
  for (const [name, brand, colors] of [["Denim Jacket", "Acme", ["blue"]], ["Silk Scarf", "", ["red"]], ["Denim Jeans", "Levi", ["blue"]]]) {
    await repo.createProduct({ merchantId: merchant._id, name, brand, category: "top", colors, status: "published" });
  }
  assert.equal((await repo.findProducts({ merchantId: merchant._id, q: "denim blue" })).total, 2);
  assert.equal((await repo.findProducts({ merchantId: merchant._id, q: "DENIM" })).total, 2);
  assert.equal((await repo.findProducts({ merchantId: merchant._id, q: "..." })).total, 0, "punctuation-only text matches nothing");
  assert.equal((await repo.findProducts({ merchantId: merchant._id, q: ".*" })).total, 0, "regex metacharacters are literal");
  assert.equal((await repo.findProducts({ merchantId: merchant._id, name: "silk scarf", brand: "" })).total, 1);
  assert.equal((await repo.findProducts({ merchantId: merchant._id, brand: "ACME" })).total, 2);
  const page = await repo.findProducts({ merchantId: merchant._id }, { skip: 1, limit: 2 });
  assert.equal(page.items.length, 2);
  assert.equal(page.total, 4);
  assert.equal((await repo.findProducts({ merchantId: newId() })).total, 0);
  assert.equal((await repo.findProducts({ ids: [] })).total, 0);
});

parity("inventory: delta guards, creation race, concurrent last-unit reservation -> exactly one winner, never negative", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const { merchant, store, variant } = await seedShop(repo);
  const at = (d) => ({ merchantId: merchant._id, variantId: variant._id, storeId: store._id, ...d });

  assert.equal(await repo.applyInventoryDelta(at({ onHand: -1 })), null, "cannot create negative stock");
  assert.equal(await repo.applyInventoryDelta(at({ reserved: 1 })), null, "cannot reserve what does not exist");
  // 10 simultaneous stock-ins on a row that does not exist yet: all must land (creation race handled)
  const ins = await settle(Array.from({ length: 10 }, () => repo.applyInventoryDelta(at({ onHand: 1 }))));
  assert.equal(ins.err.length, 0, ins.err.map((e) => e.message).join(","));
  assert.equal(ins.ok.filter(Boolean).length, 10);
  assert.equal((await repo.getInventoryRow(variant._id, store._id)).onHand, 10);

  // shrink to exactly one unit, then 25 buyers race for it
  assert.ok(await repo.applyInventoryDelta(at({ onHand: -9 })));
  const grabs = await settle(Array.from({ length: 25 }, () => repo.applyInventoryDelta(at({ reserved: 1 }))));
  assert.equal(grabs.err.length, 0);
  assert.equal(grabs.ok.filter(Boolean).length, 1, "exactly one winner for the last unit");
  const row = await repo.getInventoryRow(variant._id, store._id);
  assert.deepEqual([row.onHand, row.reserved], [1, 1]);
  assert.equal(await repo.applyInventoryDelta(at({ onHand: -1 })), null, "held unit cannot be sold from under the hold");
  assert.ok(await repo.applyInventoryDelta(at({ reserved: -1 })));
  assert.equal((await repo.getInventoryRow(variant._id, store._id)).reserved, 0);

  // concurrent releases of one hold cannot drive reserved below zero
  const rel = await settle(Array.from({ length: 5 }, () => repo.applyInventoryDelta(at({ reserved: -1 }))));
  assert.equal(rel.ok.filter(Boolean).length, 0);
  assert.equal((await repo.getInventoryRow(variant._id, store._id)).reserved, 0);
});

parity("inventory: threshold upsert race, list filters, tenant scope, delete for variant", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const A = await seedShop(repo, "A");
  const B = await seedShop(repo, "B");
  const t = await settle(Array.from({ length: 8 }, (_, i) => repo.upsertThreshold({ merchantId: A.merchant._id, variantId: A.variant._id, storeId: A.store._id, lowStockThreshold: i })));
  assert.equal(t.err.length, 0, t.err.map((e) => e.message).join(","));
  assert.equal((await repo.listInventory({ merchantId: A.merchant._id })).length, 1, "one row, however many writers");
  await repo.applyInventoryDelta({ merchantId: A.merchant._id, variantId: A.variant._id, storeId: A.store._id, onHand: 4 });
  const row = await repo.getInventoryRow(A.variant._id, A.store._id);
  assert.equal(row.onHand, 4);
  assert.ok(Number.isInteger(row.lowStockThreshold));
  assert.equal((await repo.listInventory({ merchantId: B.merchant._id })).length, 0);
  assert.equal((await repo.listInventory({ storeId: A.store._id, variantIds: [A.variant._id] })).length, 1);
  await repo.deleteInventoryForVariant(A.variant._id);
  assert.equal(await repo.getInventoryRow(A.variant._id, A.store._id), null);
});

parity("movements: idempotency key unique per merchant, 8 simultaneous inserts -> one row, compensating delete works", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const { merchant, store, variant } = await seedShop(repo);
  const doc = (key, m = merchant._id) => ({ merchantId: m, variantId: variant._id, storeId: store._id, delta: 5, reason: "stock_in", idempotencyKey: key });
  const r = await settle(Array.from({ length: 8 }, () => repo.insertMovement(doc("same-key"))));
  assert.equal(r.ok.length, 1);
  assert.ok(r.err.every((e) => e.code === "duplicate"));
  const other = await repo.createMerchant({ name: "Other", ownerUserId: newId() });
  assert.ok(await repo.insertMovement(doc("same-key", other._id)), "same key is fine for another merchant");
  const found = await repo.getMovementByKey(merchant._id, "same-key");
  assert.equal(found.delta, 5);
  assert.equal(await repo.getMovementByKey(newId(), "same-key"), null);
  assert.equal(await repo.deleteMovement(found._id), true);
  assert.equal(await repo.getMovementByKey(merchant._id, "same-key"), null);
  assert.ok(await repo.insertMovement(doc("same-key")), "after the rollback the key can be claimed again");
  const list = await repo.listMovements({ merchantId: merchant._id, reasons: ["stock_in"] });
  assert.equal(list.total, 1);
  assert.ok(await repo.earliestMovementAt(merchant._id));
  assert.equal(await repo.earliestMovementAt(newId()), null);
});

parity("reservations: per-customer idempotency, compare-and-set transitions, expiry listing, injected clock, counts", async (_t, ctx) => {
  const clk = clock();
  const { repo } = await open(ctx, clk);
  const base = mk.reservation({ idempotencyKey: "res-key-0001" });
  const r = await repo.createReservation(base);
  assert.equal(r.status, "held");
  await assert.rejects(repo.createReservation({ ...mk.reservation({ customerId: base.customerId }), idempotencyKey: "res-key-0001" }), (e) => e.code === "duplicate");
  assert.ok(await repo.createReservation({ ...mk.reservation(), idempotencyKey: "res-key-0001" }), "same key, different customer");
  assert.equal((await repo.getReservationByKey(base.customerId, "res-key-0001"))._id, r._id);
  assert.equal(await repo.getReservationByKey(newId(), "res-key-0001"), null);

  // 10 racers cancel one hold: exactly one transition wins
  clk.t += 60_000;
  const race = await settle(Array.from({ length: 10 }, () => repo.transitionReservation(r._id, ["held", "confirmed"], { status: "cancelled", cancelledBy: "customer", cancelledAt: clk.now() })));
  assert.equal(race.ok.filter(Boolean).length, 1);
  const done = await repo.getReservation(r._id);
  assert.equal(done.status, "cancelled");
  assert.equal(new Date(done.updatedAt).getTime(), clk.t, "updatedAt comes from the injected clock");
  assert.equal(await repo.transitionReservation(r._id, ["held"], { status: "collected" }), null);

  const soon = await repo.createReservation(mk.reservation({ merchantId: base.merchantId, expiresAt: new Date(clk.t + 1000) }));
  await repo.createReservation(mk.reservation({ merchantId: base.merchantId, expiresAt: new Date(clk.t + 10 * 3600_000) }));
  const due = await repo.listReservations({ statuses: ["held"], expiresBefore: new Date(clk.t + 5000) });
  assert.deepEqual(due.items.map((x) => x._id), [soon._id]);
  assert.equal((await repo.listReservations({ merchantId: base.merchantId })).total, 3);
  assert.equal(await repo.countReservations({ merchantId: base.merchantId, statuses: ["held"] }), 2);
  assert.equal(await repo.countReservations({ merchantId: newId() }), 0);
});

parity("events: per-merchant type and product counts, since filter", async (_t, ctx) => {
  const clk = clock();
  const { repo } = await open(ctx, clk);
  const m = newId();
  const p1 = newId();
  const p2 = newId();
  const ev = (type, productId, at, merchantId = m) => repo.insertEvent({ type, merchantId, productId, createdAt: new Date(at) });
  await ev("view", p1, clk.t - 5 * 86400_000);
  await ev("view", p1, clk.t);
  await ev("try_on", p2, clk.t);
  await ev("view", p2, clk.t, newId());
  assert.deepEqual(await repo.countEventsByType({ merchantId: m }), { view: 2, try_on: 1 });
  assert.deepEqual(await repo.countEventsByType({ merchantId: m, since: new Date(clk.t - 86400_000) }), { view: 1, try_on: 1 });
  const top = await repo.countEventsByProduct({ merchantId: m, limit: 5 });
  assert.equal(top[0].productId, p1);
  assert.deepEqual(top[0].counts, { view: 2 });
  assert.equal((await repo.countEventsByProduct({ merchantId: m, types: ["try_on"] })).length, 1);
});

parity("indexes: every unique and TTL index the repo relies on exists", async () => {
  await seam.prepare();
  const repo = require("../repo/mongoRepo").createMongoRepo();
  await repo.ready();
  const m = require("../../../models/commerce");
  await assertIndex(m.User, { email: 1 }, { unique: true });
  await assertIndex(m.Staff, { merchantId: 1, userId: 1 }, { unique: true });
  await assertIndex(m.Variant, { merchantId: 1, sku: 1 }, { unique: true });
  await assertIndex(m.Inventory, { variantId: 1, storeId: 1 }, { unique: true });
  await assertIndex(m.InventoryMovement, { merchantId: 1, idempotencyKey: 1 }, { unique: true });
  await assertIndex(m.Reservation, { customerId: 1, idempotencyKey: 1 }, { unique: true });
  await assertIndex(m.Reservation, { purgeAt: 1 }, { ttl: 0 });
  await assertIndex(m.Event, { createdAt: 1 }, { ttl: 400 * 24 * 3600 });
}, { mongoOnly: true });

parity("restart persistence: data written, connection closed and reopened, a fresh repo still reads it and keeps constraints", async () => {
  const { repo } = await open({ mongo: true });
  const { merchant, store, variant, owner } = await seedShop(repo);
  await repo.applyInventoryDelta({ merchantId: merchant._id, variantId: variant._id, storeId: store._id, onHand: 3 });
  await repo.createReservation(mk.reservation({ merchantId: merchant._id, idempotencyKey: "persist-0001" }));
  await reconnect();
  const fresh = require("../repo/mongoRepo").createMongoRepo();
  await fresh.ready();
  assert.equal((await fresh.getUserById(owner._id)).email, owner.email);
  assert.equal((await fresh.getInventoryRow(variant._id, store._id)).onHand, 3);
  assert.equal((await fresh.listReservations({ merchantId: merchant._id })).total, 1);
  await assert.rejects(fresh.createVariant(mk.variant(merchant._id, variant.productId, { sku: variant.sku })), (e) => e.code === "duplicate", "unique index survived the restart");
}, { mongoOnly: true });

parity("failure recovery: while the connection is down operations fail loudly (no silent memory fallback, no partial write); after it returns the same repo works", async () => {
  const mongoose = require("mongoose");
  const { repo } = await open({ mongo: true });
  const owner = await repo.createUser(mk.user({ email: "before-drop@example.test" }));
  await mongoose.disconnect();
  assert.equal(mongoose.connection.readyState, 0);
  const { dbConnected } = require("../gate");
  assert.equal(dbConnected({ repo }), false, "the gate reports 503 while disconnected");
  const during = await settle([repo.createUser(mk.user({ email: "during-drop@example.test" })), repo.getUserById(owner._id)]);
  assert.equal(during.ok.length, 0, "nothing is served or stored while the database is unreachable");
  await mongoose.connect(seam.uri, { serverSelectionTimeoutMS: 8000 });
  assert.equal(dbConnected({ repo }), true);
  assert.equal(await repo.getUserByEmail("during-drop@example.test"), null, "the failed write left nothing behind");
  assert.equal((await repo.getUserById(owner._id)).email, "before-drop@example.test");
  assert.ok(await repo.createUser(mk.user({ email: "after-drop@example.test" })));
}, { mongoOnly: true });

parity("ledger claim marker: applied:false survives, markMovementApplied flips it once the stock change landed", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const { merchant, store, variant } = await seedShop(repo);
  const claim = await repo.insertMovement({ merchantId: merchant._id, variantId: variant._id, storeId: store._id, delta: 4, reason: "stock_in", idempotencyKey: "claim-1", applied: false });
  assert.equal(claim.applied, false);
  assert.equal((await repo.getMovementByKey(merchant._id, "claim-1")).applied, false, "a crashed claim is visible to the replay");
  const marked = await repo.markMovementApplied(claim._id);
  assert.equal(marked.applied, true);
  assert.equal((await repo.getMovementByKey(merchant._id, "claim-1")).applied, true);
  assert.equal(await repo.markMovementApplied(newId()), null);
  const legacy = await repo.insertMovement({ merchantId: merchant._id, variantId: variant._id, storeId: store._id, delta: 1, reason: "stock_in", idempotencyKey: "claim-legacy" });
  assert.notEqual(legacy.applied, false, "rows written without the marker count as applied");
});

parity("reservations: holdReleaseFailed is stored and can be set later by a transition", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const r = await repo.createReservation(mk.reservation({ holdReleaseFailed: true }));
  assert.equal((await repo.getReservation(r._id)).holdReleaseFailed, true);
  const plain = await repo.createReservation(mk.reservation());
  assert.ok(!(await repo.getReservation(plain._id)).holdReleaseFailed);
  const t = await repo.transitionReservation(plain._id, ["held"], { status: "expired", holdReleaseFailed: true });
  assert.equal(t.holdReleaseFailed, true);
  assert.equal((await repo.getReservation(plain._id)).status, "expired");
});

parity("regression: concurrent FIRST stock-ins on a brand-new variant/store row never lose a unit (20 rounds x 12 writers)", async (_t, ctx) => {
  const { repo } = await open(ctx);
  const merchantId = newId();
  const storeId = newId();
  for (let round = 0; round < 20; round += 1) {
    const variantId = newId();
    const r = await settle(Array.from({ length: 12 }, () => repo.applyInventoryDelta({ merchantId, variantId, storeId, onHand: 1 })));
    assert.equal(r.err.length, 0, r.err.map((e) => e.message).join(","));
    assert.equal(r.ok.filter(Boolean).length, 12, `round ${round}: every stock-in must apply, none may be refused as 'insufficient'`);
    assert.equal((await repo.getInventoryRow(variantId, storeId)).onHand, 12);
  }
});
