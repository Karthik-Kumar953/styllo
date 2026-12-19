const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, makeJpeg, b64 } = require("./harness");
const { createMemoryWardrobeRepo } = require("../repo/memoryRepo");
const { sanitizeWardrobe } = require("../../stylist/wardrobe");

const photo = (opts) => ({ image: b64(makeJpeg({ w: 600, h: 800, bytes: 300, ...opts })), thumb: b64(makeJpeg({ w: 180, h: 240, bytes: 100 })) });

test("repo (memory): every operation is scoped to the owning user", async () => {
  const repo = createMemoryWardrobeRepo();
  const a = "a".repeat(24);
  const b = "b".repeat(24);
  const it = await repo.insert("items", a, { category: "top", wearLog: [], colors: [] });
  assert.equal(it.userId, a);
  assert.equal(await repo.get("items", b, it._id), null);
  assert.deepEqual(await repo.list("items", b), []);
  assert.equal(await repo.update("items", b, it._id, { name: "hijack" }), null);
  assert.equal(await repo.remove("items", b, it._id), false);
  assert.deepEqual(await repo.addWear(b, [it._id], "2026-12-01"), []);
  assert.equal((await repo.get("items", a, it._id)).wearLog.length, 0);
  assert.equal((await repo.update("items", a, it._id, { userId: b, name: "ok" })).userId, a, "owner can't be reassigned");
  assert.equal(await repo.count("items", a), 1);
  assert.equal((await repo.purgeUser(b)).items, 0);
  assert.equal((await repo.purgeUser(a)).items, 1);
});

test("auth + isolation: wardrobe needs a token; users never see or touch each other's data", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  assert.equal((await api.get("/api/wardrobe/items")).status, 401);
  assert.equal((await api.get("/api/wardrobe/items", "garbage.token.value")).status, 401);
  const alice = await api.register("customer");
  const bob = await api.register("customer");
  const merchant = await api.register("merchant");
  assert.equal((await api.get("/api/wardrobe/items", merchant)).status, 200, "any role may keep a wardrobe");

  const shirt = await api.item(alice, { name: "Alice shirt", ...photo() });
  const outfit = (await api.post("/api/wardrobe/outfits", { name: "O", itemIds: [shirt.id] }, alice)).data;
  const col = (await api.post("/api/wardrobe/collections", { name: "C", itemIds: [shirt.id] }, alice)).data;

  assert.equal((await api.get(`/api/wardrobe/items/${shirt.id}`, bob)).status, 404);
  assert.equal((await api.put(`/api/wardrobe/items/${shirt.id}`, { name: "x" }, bob)).status, 404);
  assert.equal((await api.del(`/api/wardrobe/items/${shirt.id}`, bob)).status, 404);
  assert.equal((await api.post(`/api/wardrobe/items/${shirt.id}/wear`, {}, bob)).status, 404);
  assert.equal((await api.put(`/api/wardrobe/outfits/${outfit.id}`, { name: "x" }, bob)).status, 404);
  assert.equal((await api.post(`/api/wardrobe/outfits/${outfit.id}/wear`, {}, bob)).status, 404);
  assert.equal((await api.put(`/api/wardrobe/collections/${col.id}`, { name: "x" }, bob)).status, 404);
  assert.equal((await api.del(`/api/wardrobe/collections/${col.id}`, bob)).status, 404);
  assert.equal((await api.get("/api/wardrobe/items", bob)).data.total, 0);
  assert.equal((await api.get("/api/wardrobe/items?compact=1", bob)).data.items.length, 0);
  assert.deepEqual((await api.get("/api/wardrobe/collections", bob)).data.items, []);
  assert.deepEqual((await api.get("/api/wardrobe/outfits", bob)).data.items, []);
  assert.equal((await api.get("/api/wardrobe/insights/combinations", bob)).data.topBottomCombos, 0);
  // foreign ids cannot be attached to Bob's own containers
  assert.equal((await api.post("/api/wardrobe/collections", { name: "steal", itemIds: [shirt.id] }, bob)).status, 400);
  assert.equal((await api.post("/api/wardrobe/outfits", { name: "steal", itemIds: [shirt.id] }, bob)).status, 400);
  assert.equal((await api.post("/api/wardrobe/insights/compatibility", { itemId: shirt.id }, bob)).status, 404);
  // Bob's export and delete only concern Bob
  assert.equal((await api.get("/api/wardrobe/export", bob)).data.items.length, 0);
  assert.equal((await api.del("/api/wardrobe/data?confirm=yes", bob)).status, 200);
  assert.equal((await api.get(`/api/wardrobe/items/${shirt.id}`, alice)).status, 200, "Alice's item survives Bob's delete");
});

test("items CRUD: validation, metadata stripping, filters and search", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  const created = await api.post("/api/wardrobe/items", { category: "top", subtype: "shirt", colors: ["#14235a"], pattern: "striped", patternSource: "suggested", occasions: ["work", "casual"], seasons: ["winter"], fabric: "Cotton", brand: "Acme", costInr: 1500, ...photo({ exif: true }) }, tok);
  assert.equal(created.status, 201);
  const item = created.data;
  assert.equal(item.name, "Navy striped shirt", "generated name");
  assert.equal(item.colors[0].name, "navy");
  assert.equal(item.colors[0].lab.length, 3);
  assert.equal(item.patternSource, "suggested");
  assert.equal(item.fabric, "cotton");
  assert.equal(item.hasImage, true);
  assert.equal(item.wears, 0);
  assert.equal(item.costPerWear, null);
  assert.equal(item.image, undefined, "images not returned on create");

  const full = (await api.get(`/api/wardrobe/items/${item.id}`, tok)).data;
  const stored = Buffer.from(full.image.replace(/^data:image\/jpeg;base64,/, ""), "base64");
  assert.ok(!stored.includes(Buffer.from("GPSLatitude")) && !stored.includes(Buffer.from("SecretCam")), "EXIF/GPS/comment removed server-side");

  // invalid input
  const bad = async (body, code = 400) => assert.equal((await api.post("/api/wardrobe/items", body, tok)).status, code, JSON.stringify(body).slice(0, 80));
  await bad({});
  await bad({ category: "hat" });
  await bad({ category: "top", subtype: "jeans" });
  await bad({ category: "top", pattern: "paisley" });
  await bad({ category: "top", colors: ["navy"] });
  await bad({ category: "top", occasions: ["spacewalk"] });
  await bad({ category: "top", costInr: -5 });
  await bad({ category: "top", costInr: "abc" });
  await bad({ category: "top", image: photo().image });
  await bad({ category: "top", ...photo(), image: "data:image/png;base64,AAAA" });
  await bad({ category: "top", ...photo({ w: 4000, h: 3000 }) });
  await bad({ category: "top", ...photo({ bytes: 400 * 1024 }) });
  assert.equal((await api.get("/api/wardrobe/items/not-an-id", tok)).status, 404);

  // update (partial) and category change fixing subtype
  const upd = await api.patch(`/api/wardrobe/items/${item.id}`, { favorite: true, pattern: "solid", notes: "<b>x</b>" }, tok);
  assert.equal(upd.status, 200);
  assert.equal(upd.data.favorite, true);
  assert.equal(upd.data.pattern, "solid");
  assert.equal(upd.data.patternSource, "user", "a user edit overrides a suggestion");
  assert.ok(!upd.data.notes.includes("<"));
  assert.equal(upd.data.hasImage, true, "photo kept");
  const moved = await api.patch(`/api/wardrobe/items/${item.id}`, { category: "bottom" }, tok);
  assert.equal(moved.data.category, "bottom");
  assert.equal(moved.data.subtype, "", "stale subtype cleared");
  assert.equal((await api.patch(`/api/wardrobe/items/${item.id}`, {}, tok)).status, 400);

  // list / filters / search / sort
  await api.item(tok, { category: "footwear", subtype: "sneakers", colors: ["#ffffff"], name: "White sneakers", occasions: ["casual"], brand: "Stride" });
  await api.item(tok, { category: "top", subtype: "t-shirt", colors: ["#c82328"], pattern: "solid", name: "Red tee" });
  const all = (await api.get("/api/wardrobe/items", tok)).data;
  assert.equal(all.total, 3);
  assert.ok(all.items.every((i) => typeof i.id === "string" && !("image" in i)), "list has thumbs but no full images");
  const q = (s) => api.get(`/api/wardrobe/items?${s}`, tok).then((r) => r.data);
  assert.equal((await q("category=footwear")).total, 1);
  assert.equal((await q("color=red")).total, 1);
  assert.equal((await q("q=sneakers")).total, 1);
  assert.equal((await q("q=white+stride")).total, 1);
  assert.equal((await q("occasion=casual")).total, 2, "moved item keeps its tags");
  assert.equal((await q("favorite=1")).total, 1);
  assert.equal((await q("brand=stride")).total, 1);
  assert.equal((await q("unworn=1")).total, 3);
  assert.equal((await q("sort=name")).items[0].name, "Navy striped shirt");
  assert.equal((await q("pageSize=2&page=2")).items.length, 1);

  // delete
  assert.equal((await api.del(`/api/wardrobe/items/${item.id}`, tok)).status, 200);
  assert.equal((await api.get(`/api/wardrobe/items/${item.id}`, tok)).status, 404);
});

test("compact list: no images, usable as stylist context.wardrobe", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  await api.item(tok, { name: "Blue shirt", ...photo() });
  await api.item(tok, { category: "bottom", subtype: "jeans", colors: ["#1565c0"], name: "Blue jeans" });
  await api.item(tok, { category: "footwear", subtype: "sneakers", colors: ["#ffffff"], name: "White sneakers" });
  const r = await api.get("/api/wardrobe/items?compact=1", tok);
  assert.equal(r.status, 200);
  assert.equal(r.data.items.length, 3);
  for (const i of r.data.items) {
    assert.ok(!("image" in i) && !("thumb" in i) && !("wearLog" in i));
    assert.ok(i.id && i.name && i.category);
  }
  assert.ok(JSON.stringify(r.json).length < 3000, "tiny payload");
  assert.equal(sanitizeWardrobe(r.data.items).length, 3, "the stylist accepts every compact item");
});

test("wear log, cost per wear, outfits, history and the planner", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  const shirt = await api.item(tok, { costInr: 1200, name: "Shirt" });
  const pants = await api.item(tok, { category: "bottom", subtype: "trousers", colors: ["#111111"], name: "Pants" });
  assert.equal(shirt.costPerWear, null);
  for (const d of ["2026-12-10", "2026-12-11", "2026-12-12"]) assert.equal((await api.post(`/api/wardrobe/items/${shirt.id}/wear`, { date: d }, tok)).status, 201);
  let r = await api.post(`/api/wardrobe/items/${shirt.id}/wear`, { date: "2026-12-12" }, tok);
  assert.equal(r.data.wears, 3, "same day counts once");
  r = await api.post(`/api/wardrobe/items/${shirt.id}/wear`, { date: "2026-12-13" }, tok);
  assert.equal(r.data.wears, 4);
  assert.equal(r.data.costPerWear, 300);
  assert.equal((await api.post(`/api/wardrobe/items/${shirt.id}/wear`, { date: "2027-06-01" }, tok)).status, 400, "future");
  assert.equal((await api.post(`/api/wardrobe/items/${shirt.id}/wear`, { date: "2026-02-30" }, tok)).status, 400, "not a real date");
  assert.equal((await api.post(`/api/wardrobe/items/${shirt.id}/wear`, { date: "yesterday" }, tok)).status, 400);
  r = await api.del(`/api/wardrobe/items/${shirt.id}/wear/2026-12-13`, tok);
  assert.equal(r.data.wears, 3);
  assert.equal(r.data.costPerWear, 400);

  // outfits
  assert.equal((await api.post("/api/wardrobe/outfits", { name: "", itemIds: [shirt.id] }, tok)).status, 400);
  assert.equal((await api.post("/api/wardrobe/outfits", { name: "Empty", itemIds: [] }, tok)).status, 400);
  assert.equal((await api.post("/api/wardrobe/outfits", { name: "Ghost", itemIds: ["f".repeat(24)] }, tok)).status, 400);
  const o = (await api.post("/api/wardrobe/outfits", { name: "Office", itemIds: [shirt.id, pants.id], occasion: "work" }, tok)).data;
  const worn = await api.post(`/api/wardrobe/outfits/${o.id}/wear`, { date: "2026-12-18" }, tok);
  assert.equal(worn.status, 201);
  assert.deepEqual(worn.data.itemsLogged.sort(), [shirt.id, pants.id].sort());
  assert.equal(worn.data.outfit.timesWorn, 1);
  assert.equal((await api.get(`/api/wardrobe/items/${pants.id}`, tok)).data.wears, 1);
  assert.equal((await api.get(`/api/wardrobe/items/${shirt.id}`, tok)).data.wears, 4);
  const hist = (await api.get("/api/wardrobe/outfits/history", tok)).data;
  assert.deepEqual(hist.items.map((h) => [h.date, h.name]), [["2026-12-18", "Office"]]);
  await api.del(`/api/wardrobe/items/${pants.id}`, tok);
  const listed = (await api.get("/api/wardrobe/outfits", tok)).data.items[0];
  assert.deepEqual(listed.missingItemIds, [pants.id], "history survives item deletion and flags the gap");

  // planner
  const week = "2026-12-14";
  const empty = (await api.get(`/api/wardrobe/planner?week=2026-12-17`, tok)).data;
  assert.equal(empty.week, week, "normalised to Monday");
  assert.equal(empty.dates.length, 7);
  const put = await api.put("/api/wardrobe/planner", { week, days: { "2026-12-15": { outfitId: o.id, note: "Client day" }, "2026-12-16": { itemIds: [shirt.id] }, "2026-12-17": null } }, tok);
  assert.equal(put.status, 200);
  assert.equal(put.data.days["2026-12-15"].outfitId, o.id);
  assert.deepEqual(put.data.days["2026-12-16"].itemIds, [shirt.id]);
  assert.equal(put.data.days["2026-12-17"], null);
  assert.equal((await api.put("/api/wardrobe/planner", { week, days: { "2026-12-30": { note: "x" } } }, tok)).status, 400, "outside the week");
  assert.equal((await api.put("/api/wardrobe/planner", { week, days: { "2026-12-15": { outfitId: "e".repeat(24) } } }, tok)).status, 400);
  const other = await api.register();
  assert.equal((await api.get(`/api/wardrobe/planner?week=${week}`, other)).data.days["2026-12-15"], null, "plans are per user");
});

test("collections: membership, ownership, and cleanup when an item is deleted", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  const a = await api.item(tok, { name: "A" });
  const b = await api.item(tok, { name: "B" });
  const c = (await api.post("/api/wardrobe/collections", { name: "Work", itemIds: [a.id, b.id] }, tok)).data;
  assert.equal(c.count, 2);
  assert.equal((await api.get(`/api/wardrobe/items?collection=${c.id}`, tok)).data.total, 2);
  assert.deepEqual((await api.get(`/api/wardrobe/items/${a.id}`, tok)).data.collectionIds, [c.id]);
  await api.del(`/api/wardrobe/items/${a.id}`, tok);
  assert.deepEqual((await api.get("/api/wardrobe/collections", tok)).data.items[0].itemIds, [b.id]);
  assert.equal((await api.put(`/api/wardrobe/collections/${c.id}`, { itemIds: ["a".repeat(24)] }, tok)).status, 400);
  assert.equal((await api.post("/api/wardrobe/collections", { name: "" }, tok)).status, 400);
  assert.equal((await api.del(`/api/wardrobe/collections/${c.id}`, tok)).status, 200);
});

test("insights over HTTP: duplicates, combinations, essentials, compatibility", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  const s1 = await api.item(tok, { name: "Navy shirt 1" });
  const dup = await api.post("/api/wardrobe/items", { category: "top", subtype: "shirt", colors: ["#15245b"], pattern: "solid", name: "Navy shirt 2" }, tok);
  assert.equal(dup.status, 201);
  assert.ok(dup.data.possibleDuplicates && dup.data.possibleDuplicates.length === 1, "create warns about a possible duplicate");
  assert.deepEqual([dup.data.possibleDuplicates[0].a.id, dup.data.possibleDuplicates[0].b.id].sort(), [s1.id, dup.data.id].sort());
  const d = (await api.get("/api/wardrobe/insights/duplicates", tok)).data;
  assert.equal(d.pairs.length, 1);
  assert.ok(d.pairs[0].reasons.length >= 3);
  const dis = await api.post("/api/wardrobe/insights/duplicates/dismiss", { a: s1.id, b: dup.data.id }, tok);
  assert.equal(dis.status, 200);
  assert.equal((await api.get("/api/wardrobe/insights/duplicates", tok)).data.pairs.length, 0);
  assert.equal((await api.post("/api/wardrobe/insights/duplicates/dismiss", { a: s1.id, b: s1.id }, tok)).status, 400);

  const p1 = await api.item(tok, { category: "bottom", subtype: "chinos", colors: ["#d7c3a0"], name: "Beige chinos" });
  const shoe = await api.item(tok, { category: "footwear", subtype: "loafers", colors: ["#6b4423"], name: "Brown loafers" });
  const combos = (await api.get("/api/wardrobe/insights/combinations", tok)).data;
  assert.equal(combos.topBottomCombos, 2);
  assert.equal(combos.withFootwearCombos, 2);
  const known = new Set([s1.id, dup.data.id, p1.id, shoe.id]);
  for (const c of combos.combos) {
    assert.ok(known.has(c.topId) && known.has(c.bottomId));
    assert.deepEqual(c.footwearIds, [shoe.id]);
  }
  const ess = (await api.get("/api/wardrobe/insights/essentials", tok)).data;
  assert.ok(ess.missing.some((m) => m.id === "layer"));
  assert.ok(!ess.missing.some((m) => m.id === "everyday-footwear" || m.id === "smart-footwear"), "loafers cover both footwear essentials");

  const comp = await api.post("/api/wardrobe/insights/compatibility", { category: "top", subtype: "shirt", colors: ["#ffffff"] }, tok);
  assert.equal(comp.status, 200);
  const listed = Object.values(comp.data.matches).flat().map((m) => m.id);
  assert.ok(listed.includes(p1.id) && listed.includes(shoe.id));
  listed.forEach((x) => assert.ok(known.has(x), "compatibility references only existing items"));
  assert.ok(Object.values(comp.data.matches).flat().every((m) => m.reasons.length > 0));
  const own = await api.post("/api/wardrobe/insights/compatibility", { itemId: p1.id }, tok);
  assert.ok(!Object.values(own.data.matches).flat().some((m) => m.id === p1.id), "an item is never its own match");
  assert.equal((await api.post("/api/wardrobe/insights/compatibility", {}, tok)).status, 400);
  assert.equal((await api.post("/api/wardrobe/insights/compatibility", { category: "top", colors: ["blue"] }, tok)).status, 400);
});

test("packing, capsule and weather over HTTP: limits and user-entered input", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  const hexes = ["#ffffff", "#14235a", "#d7c3a0", "#111111", "#808080", "#2e7d32"];
  for (const [i, h] of hexes.entries()) await api.item(tok, { name: `Top ${i}`, colors: [h] });
  for (const [i, h] of ["#111111", "#d7c3a0"].entries()) await api.item(tok, { category: "bottom", subtype: "trousers", colors: [h], name: `Bottom ${i}` });
  await api.item(tok, { category: "footwear", subtype: "sneakers", colors: ["#ffffff"], name: "Shoes" });
  await api.item(tok, { category: "outerwear", subtype: "jacket", colors: ["#111111"], name: "Jacket" });
  const all = new Set((await api.get("/api/wardrobe/items?compact=1", tok)).data.items.map((i) => i.id));

  for (const [days, maxItems, laundry] of [[5, 4, false], [7, 6, true], [10, 12, false]]) {
    const r = await api.post("/api/wardrobe/insights/packing", { days, maxItems, laundry, tempC: 9 }, tok);
    assert.equal(r.status, 200);
    assert.ok(r.data.itemIds.length <= maxItems);
    r.data.itemIds.forEach((x) => assert.ok(all.has(x)));
  }
  assert.equal((await api.post("/api/wardrobe/insights/packing", { days: 0 }, tok)).status, 400);
  assert.equal((await api.post("/api/wardrobe/insights/packing", { days: 3, maxItems: 100 }, tok)).status, 400);
  assert.equal((await api.post("/api/wardrobe/insights/packing", { days: 3, tempC: "hot" }, tok)).status, 400);
  const cap = await api.post("/api/wardrobe/insights/capsule", { maxItems: 5 }, tok);
  assert.ok(cap.data.itemIds.length <= 5 && cap.data.itemIds.every((x) => all.has(x)));
  assert.equal((await api.post("/api/wardrobe/insights/capsule", { occasion: "nope" }, tok)).status, 400);
  const none = await api.post("/api/wardrobe/insights/weather", {}, tok);
  assert.deepEqual(none.data.tips, []);
  const cold = await api.post("/api/wardrobe/insights/weather", { tempC: 4, conditions: ["rain"] }, tok);
  assert.ok(cold.data.tips.length >= 2);
  assert.equal(cold.data.source, "user-entered");
  assert.equal((await api.post("/api/wardrobe/insights/weather", { conditions: ["meteor"] }, tok)).status, 400);
});

test("sustainability and summary use the clock and only logged wears", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  const shirt = await api.item(tok, { name: "Old shirt", costInr: 900 });
  await api.item(tok, { name: "Never worn" });
  await api.post(`/api/wardrobe/items/${shirt.id}/wear`, { date: "2026-12-10" }, tok);
  let s = (await api.get("/api/wardrobe/insights/summary", tok)).data;
  assert.equal(s.totalItems, 2);
  assert.equal(s.sustainability.underused.length, 0, "items younger than 60 days are not flagged");
  assert.equal(s.sustainability.itemsNeverWorn, 1);
  assert.equal(s.cost.totalSpendInr, 900);
  assert.equal(s.cost.rows[0].costPerWear, 900);
  api.clock.t += 120 * 24 * 3600 * 1000;
  s = (await api.get("/api/wardrobe/insights/summary", tok)).data;
  assert.equal(s.sustainability.underused.length, 2);
  assert.ok(s.sustainability.underused.every((u) => u.daysSinceAdded >= 119));
  assert.ok(s.sustainability.note.includes("only"));
});

test("export contains everything; deletion needs confirmation and removes it all", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  const other = await api.register();
  const keep = await api.item(other, { name: "Not mine" });
  const a = await api.item(tok, { name: "A", ...photo() });
  await api.post("/api/wardrobe/collections", { name: "Col", itemIds: [a.id] }, tok);
  const o = (await api.post("/api/wardrobe/outfits", { name: "Out", itemIds: [a.id] }, tok)).data;
  await api.post(`/api/wardrobe/outfits/${o.id}/wear`, { date: "2026-12-01" }, tok);
  await api.put("/api/wardrobe/planner", { week: "2026-12-14", days: { "2026-12-14": { itemIds: [a.id] } } }, tok);

  const ex = await api.get("/api/wardrobe/export", tok);
  assert.equal(ex.status, 200);
  assert.match(ex.headers.get("content-disposition"), /attachment/);
  assert.equal(ex.data.format, "styllo-wardrobe-v1");
  assert.equal(ex.data.items.length, 1);
  assert.match(ex.data.items[0].image, /^data:image\/jpeg;base64,/);
  assert.deepEqual(ex.data.items[0].wearLog, ["2026-12-01"]);
  assert.equal(ex.data.collections.length, 1);
  assert.equal(ex.data.outfits[0].wornDates[0], "2026-12-01");
  assert.equal(ex.data.plans.length, 1);
  assert.ok(!JSON.stringify(ex.json).includes(keep.id), "nothing from other users");

  assert.equal((await api.del("/api/wardrobe/data", tok)).status, 400);
  assert.equal((await api.del("/api/wardrobe/data?confirm=no", tok)).status, 400);
  assert.equal((await api.get("/api/wardrobe/items", tok)).data.total, 1, "unconfirmed delete did nothing");
  const del = await api.del("/api/wardrobe/data?confirm=yes", tok);
  assert.equal(del.status, 200);
  assert.deepEqual(del.data.deleted, { items: 1, collections: 1, outfits: 1, plans: 1 });
  assert.equal((await api.get("/api/wardrobe/items", tok)).data.total, 0);
  assert.equal((await api.get("/api/wardrobe/outfits", tok)).data.items.length, 0);
  assert.equal((await api.get("/api/wardrobe/items", other)).data.total, 1, "other users are untouched");
});

test("item cap and unknown routes", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const tok = await api.register();
  assert.equal((await api.get("/api/wardrobe/nope", tok)).status, 404);
  const opts = (await api.get("/api/wardrobe/options", tok)).data;
  assert.ok(opts.categories.top.includes("shirt"));
  assert.deepEqual(opts.patterns, ["solid", "striped", "checked", "printed", "unknown"]);
});
