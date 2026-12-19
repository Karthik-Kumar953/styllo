/** Wardrobe repository contract on the in-memory repo and on real MongoDB (skipped without STYLLO_TEST_MONGO_URI). */
const assert = require("node:assert/strict");
const { newId } = require("../../commerce/util");
const { createMemoryWardrobeRepo } = require("../repo/memoryRepo");
const { LIMITS } = require("../constants");
const { parity, clock, assertIndex, reconnect, settle, seam } = require("../../commerce/__tests__/parityKit");

async function open({ mongo }, clk = clock()) {
  if (!mongo) return createMemoryWardrobeRepo({ now: clk.now });
  await seam.prepare();
  const repo = require("../repo/mongoRepo").createMongoWardrobeRepo();
  await repo.ready();
  return repo;
}

const item = (over = {}) => ({ name: "Blue shirt", category: "top", colors: [], wearLog: [], image: "IMG", thumb: "THUMB", hasImage: true, ...over });

parity("CRUD for items, collections and outfits; list order; meta/thumb/full projections", async (_t, ctx) => {
  const repo = await open(ctx);
  const u = newId();
  const a = await repo.insert("items", u, item({ name: "A" }));
  const b = await repo.insert("items", u, item({ name: "B" }));
  assert.equal(typeof a._id, "string");
  assert.equal(a.userId, u);
  assert.deepEqual((await repo.list("items", u)).map((x) => x.name), ["A", "B"], "insertion order");
  const meta = (await repo.list("items", u))[0];
  assert.equal(meta.image, undefined);
  assert.equal(meta.thumb, undefined);
  assert.equal((await repo.get("items", u, a._id, { fields: "thumb" })).thumb, "THUMB");
  assert.equal((await repo.get("items", u, a._id, { fields: "thumb" })).image, undefined);
  assert.equal((await repo.get("items", u, a._id)).image, "IMG");
  assert.equal(await repo.count("items", u), 2);
  assert.equal((await repo.update("items", u, b._id, { name: "B2", favorite: true })).name, "B2");
  assert.equal(await repo.get("items", u, "nope"), null);
  assert.equal(await repo.update("items", u, "nope", { name: "x" }), null);
  const c = await repo.insert("collections", u, { name: "Work", itemIds: [a._id, b._id] });
  assert.deepEqual(c.itemIds, [a._id, b._id], "item ids come back as strings");
  const o = await repo.insert("outfits", u, { name: "Look", itemIds: [a._id], occasion: "casual" });
  assert.equal((await repo.get("outfits", u, o._id)).occasion, "casual");
  assert.equal(await repo.remove("items", u, a._id), true);
  assert.equal(await repo.remove("items", u, a._id), false);
  await repo.pullItem(u, a._id);
  assert.deepEqual((await repo.get("collections", u, c._id)).itemIds, [b._id]);
});

parity("tenant isolation: another user can never read, change, delete or reassign", async (_t, ctx) => {
  const repo = await open(ctx);
  const u1 = newId();
  const u2 = newId();
  const mine = await repo.insert("items", u1, item({ name: "Mine" }));
  const col = await repo.insert("collections", u1, { name: "C", itemIds: [mine._id] });
  assert.equal(await repo.get("items", u2, mine._id), null);
  assert.equal(await repo.update("items", u2, mine._id, { name: "Hacked" }), null);
  assert.equal(await repo.remove("items", u2, mine._id), false);
  assert.deepEqual(await repo.list("items", u2), []);
  assert.equal(await repo.count("items", u2), 0);
  const moved = await repo.update("items", u1, mine._id, { name: "Still mine", userId: u2 });
  assert.equal(moved.userId, u1, "userId is not reassignable");
  assert.equal((await repo.get("items", u1, mine._id)).name, "Still mine");
  assert.deepEqual(await repo.addWear(u2, [mine._id], "2026-06-01"), [], "cannot log wear on someone else's garment");
  assert.deepEqual((await repo.get("items", u1, mine._id)).wearLog, []);
  await repo.pullItem(u2, mine._id);
  assert.deepEqual((await repo.get("collections", u1, col._id)).itemIds, [mine._id]);
  assert.deepEqual(await repo.purgeUser(u2), { items: 0, collections: 0, outfits: 0, plans: 0 });
  assert.equal(await repo.count("items", u1), 1);
});

parity("wear log: set semantics, kept sorted, per-day removal, cap, outfit worn dates sorted", async (_t, ctx) => {
  const repo = await open(ctx);
  const u = newId();
  const a = await repo.insert("items", u, item());
  for (const d of ["2026-06-10", "2026-06-02", "2026-06-10", "2026-06-05"]) await repo.addWear(u, [a._id], d);
  assert.deepEqual((await repo.get("items", u, a._id)).wearLog, ["2026-06-02", "2026-06-05", "2026-06-10"]);
  await repo.removeWear(u, [a._id], "2026-06-05");
  assert.deepEqual((await repo.get("items", u, a._id)).wearLog, ["2026-06-02", "2026-06-10"]);
  assert.deepEqual(await repo.addWear(u, [a._id, newId()], "2026-06-11"), [a._id], "reports only the ids that exist");

  const full = await repo.insert("items", u, item({ wearLog: Array.from({ length: LIMITS.wearLog }, (_, i) => `2020-01-${String((i % 28) + 1).padStart(2, "0")}-${i}`) }));
  await repo.addWear(u, [full._id], "2026-06-01");
  assert.equal((await repo.get("items", u, full._id)).wearLog.length, LIMITS.wearLog, "cap holds");

  const o = await repo.insert("outfits", u, { name: "Look", itemIds: [a._id], wornDates: [] });
  for (const d of ["2026-06-09", "2026-06-03", "2026-06-09"]) await repo.addOutfitWorn(u, o._id, d);
  assert.deepEqual((await repo.get("outfits", u, o._id)).wornDates, ["2026-06-03", "2026-06-09"]);
  assert.deepEqual((await repo.removeOutfitWorn(u, o._id, "2026-06-03")).wornDates, ["2026-06-09"]);
  assert.equal(await repo.addOutfitWorn(newId(), o._id, "2026-06-01"), null);
});

parity("wear log: 15 simultaneous logs of different days lose nothing and duplicate nothing", async (_t, ctx) => {
  const repo = await open(ctx);
  const u = newId();
  const a = await repo.insert("items", u, item());
  const days = Array.from({ length: 15 }, (_, i) => `2026-07-${String(i + 1).padStart(2, "0")}`);
  const r = await settle([...days, ...days.slice(0, 5)].map((d) => repo.addWear(u, [a._id], d)));
  assert.equal(r.err.length, 0);
  assert.deepEqual((await repo.get("items", u, a._id)).wearLog, days);
});

parity("plans: upsert per user and week, concurrent writers leave one document", async (_t, ctx) => {
  const repo = await open(ctx);
  const u = newId();
  assert.equal(await repo.getPlan(u, "2026-06-01"), null);
  const r = await settle(Array.from({ length: 10 }, (_, i) => repo.putPlan(u, "2026-06-01", { "2026-06-02": { itemIds: [], note: `n${i}` } })));
  assert.equal(r.err.length, 0, r.err.map((e) => e.message).join(","));
  await repo.putPlan(u, "2026-06-08", {});
  await repo.putPlan(newId(), "2026-06-01", {});
  const plans = await repo.listPlans(u);
  assert.deepEqual(plans.map((p) => p.week), ["2026-06-01", "2026-06-08"]);
  assert.ok((await repo.getPlan(u, "2026-06-01")).days["2026-06-02"].note.startsWith("n"));
});

parity("dismissed duplicates: set semantics under concurrent writers; purgeUser removes everything of that user only", async (_t, ctx) => {
  const repo = await open(ctx);
  const u = newId();
  const other = newId();
  assert.deepEqual(await repo.getDismissed(u), []);
  const r = await settle(["a|b", "a|b", "c|d", "a|b", "e|f"].map((k) => repo.addDismissed(u, k)));
  assert.equal(r.err.length, 0, r.err.map((e) => e.message).join(","));
  assert.deepEqual([...(await repo.getDismissed(u))].sort(), ["a|b", "c|d", "e|f"]);
  await repo.insert("items", u, item());
  await repo.insert("collections", u, { name: "C" });
  await repo.insert("outfits", u, { name: "O" });
  await repo.putPlan(u, "2026-06-01", {});
  await repo.insert("items", other, item());
  assert.deepEqual(await repo.purgeUser(u), { items: 1, collections: 1, outfits: 1, plans: 1 });
  assert.deepEqual(await repo.getDismissed(u), []);
  assert.equal(await repo.count("items", u), 0);
  assert.equal(await repo.count("items", other), 1);
});

parity("indexes: unique plan per user+week, unique meta per user", async () => {
  await open({ mongo: true });
  const m = require("../../../models/wardrobe");
  await assertIndex(m.Plan, { userId: 1, week: 1 }, { unique: true });
  await assertIndex(m.Meta, { userId: 1 }, { unique: true });
}, { mongoOnly: true });

parity("restart persistence: wardrobe survives a reconnect", async () => {
  const repo = await open({ mongo: true });
  const u = newId();
  const a = await repo.insert("items", u, item({ name: "Persist" }));
  await repo.addWear(u, [a._id], "2026-06-01");
  await repo.putPlan(u, "2026-06-01", { "2026-06-02": { itemIds: [a._id], note: "x" } });
  await reconnect();
  const fresh = require("../repo/mongoRepo").createMongoWardrobeRepo();
  await fresh.ready();
  assert.deepEqual((await fresh.get("items", u, a._id)).wearLog, ["2026-06-01"]);
  assert.equal((await fresh.getPlan(u, "2026-06-01")).days["2026-06-02"].note, "x");
  assert.equal(await fresh.count("items", u), 1);
}, { mongoOnly: true });
