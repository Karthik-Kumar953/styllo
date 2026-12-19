/** Supplier repository contract on the in-memory repo and on real MongoDB (skipped without STYLLO_TEST_MONGO_URI). */
const assert = require("node:assert/strict");
const { newId } = require("../../commerce/util");
const { createMemoryRepo } = require("../repo/memoryRepo");
const { parity, clock, assertIndex, reconnect, settle, seam } = require("../../commerce/__tests__/parityKit");

async function open({ mongo }, clk = clock()) {
  if (!mongo) return createMemoryRepo({ now: clk.now });
  await seam.prepare();
  const repo = require("../repo/mongoRepo").createMongoRepo({ now: clk.now });
  await repo.ready();
  return repo;
}

parity("insert/get/update/remove: string ids, version counter, no storage-only fields, tenant-style filters", async (_t, ctx) => {
  const clk = clock();
  const repo = await open(ctx, clk);
  const g = await repo.insert("garments", { supplierId: "s1", name: "Kurta", status: "active", price: 500, tags: ["ethnic", "cotton"] });
  assert.equal(typeof g._id, "string");
  assert.equal(g.version, 0);
  assert.equal(g.__v, undefined, "no Mongoose version key leaks out");
  assert.equal(new Date(g.createdAt).getTime(), clk.t);
  assert.equal((await repo.get("garments", g._id)).name, "Kurta");
  assert.equal((await repo.get("garments", g._id)).__v, undefined);
  assert.equal(await repo.get("garments", newId()), null);
  clk.t += 5000;
  const u = await repo.update("garments", g._id, { price: 650 });
  assert.equal(u.price, 650);
  assert.equal(u.version, 1);
  assert.equal(new Date(u.updatedAt).getTime(), clk.t);
  assert.equal(await repo.update("garments", newId(), { price: 1 }), null);
  assert.equal(await repo.remove("garments", g._id, { where: { supplierId: "someone-else" } }), false, "tenant-scoped remove");
  assert.equal(await repo.remove("garments", g._id, { where: { supplierId: "s1" } }), true);
  assert.equal(await repo.remove("garments", g._id), false);
  await assert.rejects(async () => repo.insert("nope", {}), /unknown collection/);
});

parity("find: filter operators, array membership, null match, sort, paging, count", async (_t, ctx) => {
  const clk = clock();
  const repo = await open(ctx, clk);
  const mk = async (over) => {
    clk.t += 1000;
    return repo.insert("rfqs", { merchantId: "m1", status: "open", supplierIds: ["s1", "s2"], qty: 10, closedAt: null, ...over });
  };
  const a = await mk({ qty: 10 });
  const b = await mk({ qty: 20, status: "closed", supplierIds: ["s3"] });
  const c = await mk({ qty: 30, merchantId: "m2" });
  const d = await mk({ qty: 40, closedAt: new Date(clk.t) });
  const ids = (r) => r.items.map((x) => x._id);
  assert.deepEqual(ids(await repo.find("rfqs", { merchantId: "m1" })), [d._id, b._id, a._id], "default sort: newest first");
  assert.deepEqual(ids(await repo.find("rfqs", { supplierIds: "s1" })), [d._id, c._id, a._id], "array contains");
  assert.deepEqual(ids(await repo.find("rfqs", { status: { $in: ["closed", "draft"] } })), [b._id]);
  assert.deepEqual(ids(await repo.find("rfqs", { status: { $ne: "open" } })), [b._id]);
  assert.deepEqual(ids(await repo.find("rfqs", { status: { $nin: ["closed"] }, merchantId: "m1" })), [d._id, a._id]);
  assert.deepEqual(ids(await repo.find("rfqs", { qty: { $gte: 20, $lte: 30 } }, { sort: { qty: 1 } })), [b._id, c._id]);
  assert.deepEqual(ids(await repo.find("rfqs", { closedAt: null })), [c._id, b._id, a._id]);
  const page = await repo.find("rfqs", {}, { sort: { qty: -1 }, skip: 1, limit: 2 });
  assert.deepEqual(ids(page), [c._id, b._id]);
  assert.equal(page.total, 4);
  assert.equal(await repo.count("rfqs", { merchantId: "m1" }), 3);
  assert.equal((await repo.find("rfqs", { merchantId: "nobody" })).total, 0);
});

parity("unique constraints: one profile per user (directory rows without a user are exempt), one quote per rfq+supplier", async (_t, ctx) => {
  const repo = await open(ctx);
  await repo.insert("profiles", { userId: "u1", name: "Mill" });
  await assert.rejects(repo.insert("profiles", { userId: "u1", name: "Mill 2" }), (e) => e.code === "duplicate");
  await repo.insert("profiles", { userId: null, name: "Directory A" });
  await repo.insert("profiles", { name: "Directory B" });
  await repo.insert("profiles", { userId: null, name: "Directory C" });
  assert.equal(await repo.count("profiles", {}), 4);

  await repo.insert("quotes", { rfqId: "r1", supplierId: "s1" });
  await repo.insert("quotes", { rfqId: "r1", supplierId: "s2" });
  await repo.insert("quotes", { rfqId: "r2", supplierId: "s1" });
  await assert.rejects(repo.insert("quotes", { rfqId: "r1", supplierId: "s1" }), (e) => e.code === "duplicate");

  // simultaneous supplier registrations for one user: exactly one profile
  const race = await settle(Array.from({ length: 10 }, (_, i) => repo.insert("profiles", { userId: "u-race", name: `P${i}` })));
  assert.equal(race.ok.length, 1);
  assert.ok(race.err.every((e) => e.code === "duplicate"));
  const quoteRace = await settle(Array.from({ length: 10 }, () => repo.insert("quotes", { rfqId: "r9", supplierId: "s9" })));
  assert.equal(quoteRace.ok.length, 1);
});

parity("compare-and-set update and delete: 12 racers on one order status -> exactly one winner", async (_t, ctx) => {
  const repo = await open(ctx);
  const o = await repo.insert("orders", { merchantId: "m1", supplierId: "s1", status: "placed" });
  const r = await settle(Array.from({ length: 12 }, (_, i) => repo.update("orders", o._id, { status: i % 2 ? "accepted" : "rejected" }, { where: { status: "placed" } })));
  assert.equal(r.err.length, 0);
  assert.equal(r.ok.filter(Boolean).length, 1);
  const final = await repo.get("orders", o._id);
  assert.equal(final.version, 1, "only the winner bumped the version");
  assert.equal(await repo.update("orders", o._id, { status: "x" }, { where: { status: "placed" } }), null);
  assert.equal(await repo.remove("orders", o._id, { where: { status: "placed" } }), false);
  assert.equal(await repo.remove("orders", o._id, { where: { status: final.status } }), true);
});

parity("indexes: unique profile.userId (partial) and quote rfq+supplier exist", async () => {
  await open({ mongo: true });
  const models = require("../../../models/suppliers");
  await assertIndex(models.profiles, { userId: 1 }, { unique: true, partial: true });
  await assertIndex(models.quotes, { rfqId: 1, supplierId: 1 }, { unique: true });
}, { mongoOnly: true });

parity("restart persistence: supply data survives a reconnect and constraints still hold", async () => {
  const repo = await open({ mongo: true });
  const p = await repo.insert("profiles", { userId: "u-persist", name: "Mill" });
  await reconnect();
  const fresh = require("../repo/mongoRepo").createMongoRepo();
  await fresh.ready();
  assert.equal((await fresh.get("profiles", p._id)).name, "Mill");
  await assert.rejects(fresh.insert("profiles", { userId: "u-persist" }), (e) => e.code === "duplicate");
}, { mongoOnly: true });
