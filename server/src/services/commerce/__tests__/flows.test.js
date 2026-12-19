const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./harness");
const { shop } = require("./fixtures");

const DAY = 24 * 3600 * 1000;

test("reservations: 10 concurrent holds on the last unit -> exactly one wins", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, variant } = await shop(api, { units: 1 });
  const customers = await Promise.all(Array.from({ length: 10 }, (_, i) => api.registerCustomer(`C${i}`)));
  const results = await Promise.all(
    customers.map((c) => api.post("/api/marketplace/reservations", { variantId: variant._id, storeId: store._id, qty: 1, idempotencyKey: api.key("res") }, { token: c.token })),
  );
  const wins = results.filter((r) => r.status === 201);
  assert.equal(wins.length, 1);
  assert.equal(wins[0].data.status, "held");
  const losses = results.filter((r) => r.status === 409);
  assert.equal(losses.length, 9);
  assert.ok(losses.every((r) => r.error.code === "insufficient_stock"));
  const inv = (await api.get("/api/merchant/inventory", { token: m.token })).data[0];
  assert.deepEqual([inv.onHand, inv.reserved, inv.available], [1, 1, 0]);
  assert.equal((await api.get("/api/merchant/reservations", { token: m.token })).data.total, 1);
});

test("reservations: simultaneous replays of one key that each hold most of the stock never 409 (regression)", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  // 5 units, 3 per hold: two replays can hold-and-fail on the shelf at the same time as the winner; every replay must
  // still resolve to the one reservation, and the shelf must end with exactly one hold (no leaked partial holds).
  const { m, store, variant } = await shop(api, { units: 5 });
  const c = await api.registerCustomer();
  let previous = null;
  for (let round = 0; round < 3; round += 1) {
    const body = { variantId: variant._id, storeId: store._id, qty: 3, idempotencyKey: `race-key-${round}-0001` };
    if (previous) assert.equal((await api.del(`/api/marketplace/reservations/${previous}`, { token: c.token })).status, 200);
    const rs = await Promise.all(Array.from({ length: 8 }, () => api.post("/api/marketplace/reservations", body, { token: c.token })));
    assert.deepEqual(rs.map((r) => r.status).filter((s) => s !== 200 && s !== 201), [], `round ${round}: ${rs.map((r) => r.status)}`);
    assert.equal(new Set(rs.map((r) => r.data._id)).size, 1);
    previous = rs[0].data._id;
    assert.equal(rs.filter((r) => r.status === 201).length, 1, "exactly one replay creates it");
    const inv = (await api.get("/api/merchant/inventory", { token: m.token })).data[0];
    assert.deepEqual([inv.onHand, inv.reserved], [5, 3]);
  }
});

test("reservations: same idempotency key replays; qty capped; draft products not reservable", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, variant } = await shop(api, { units: 5 });
  const c = await api.registerCustomer();
  const body = { variantId: variant._id, storeId: store._id, qty: 2, idempotencyKey: "same-key-0001" };
  const rs = await Promise.all(Array.from({ length: 5 }, () => api.post("/api/marketplace/reservations", body, { token: c.token })));
  assert.ok(rs.every((r) => r.status === 200 || r.status === 201));
  assert.equal(new Set(rs.map((r) => r.data._id)).size, 1);
  assert.equal(rs[0].data.snapshot.price, 1299);
  assert.equal(rs[0].data.snapshot.currency, "INR");
  assert.equal((await api.get("/api/merchant/inventory", { token: m.token })).data[0].reserved, 2);
  assert.equal((await api.post("/api/marketplace/reservations", { ...body, qty: 3 }, { token: c.token })).status, 409);
  assert.equal((await api.post("/api/marketplace/reservations", { ...body, idempotencyKey: "another-key-01", qty: 11 }, { token: c.token })).status, 400);
  assert.equal((await api.post("/api/marketplace/reservations", { ...body, idempotencyKey: "another-key-02", qty: 4 }, { token: c.token })).status, 409);
  const draft = await shop(api, { units: 3, status: "draft", name: "Hidden Shop" });
  const hid = { variantId: draft.variant._id, storeId: draft.store._id, qty: 1, idempotencyKey: "draft-key-0001" };
  assert.equal((await api.post("/api/marketplace/reservations", hid, { token: c.token })).status, 404);
});

test("reservations: cancel releases stock; held units cannot be sold from under a hold", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, variant } = await shop(api, { units: 3 });
  const c = await api.registerCustomer();
  const other = await api.registerCustomer();
  const hold = (qty) => api.post("/api/marketplace/reservations", { variantId: variant._id, storeId: store._id, qty, idempotencyKey: api.key() }, { token: c.token });
  const r = await hold(2);
  assert.equal(r.status, 201);
  const out = await api.post("/api/merchant/inventory/adjust", { variantId: variant._id, storeId: store._id, delta: -2, reason: "stock_out", idempotencyKey: api.key() }, { token: m.token });
  assert.equal(out.status, 409);
  assert.equal((await api.del(`/api/marketplace/reservations/${r.data._id}`, { token: other.token })).status, 404);
  assert.equal((await api.del(`/api/marketplace/reservations/${r.data._id}`, { token: c.token })).data.status, "cancelled");
  assert.equal((await api.del(`/api/marketplace/reservations/${r.data._id}`, { token: c.token })).status, 200);
  const inv = (await api.get("/api/merchant/inventory", { token: m.token })).data[0];
  assert.deepEqual([inv.onHand, inv.reserved], [3, 0]);
  assert.equal((await api.get("/api/marketplace/reservations", { token: c.token })).data.items[0].status, "cancelled");
  const r2 = await hold(3);
  assert.equal((await api.patch(`/api/merchant/reservations/${r2.data._id}`, { status: "cancelled" }, { token: m.token })).data.status, "cancelled");
  assert.equal((await api.get("/api/merchant/inventory", { token: m.token })).data[0].reserved, 0);
});

test("reservations: 24h expiry releases stock via the lazy sweep", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, variant } = await shop(api, { units: 1 });
  const c = await api.registerCustomer();
  const hold = (token) => api.post("/api/marketplace/reservations", { variantId: variant._id, storeId: store._id, qty: 1, idempotencyKey: api.key() }, { token });
  const r = await hold(c.token);
  assert.equal(r.status, 201);
  assert.equal(new Date(r.data.expiresAt) - new Date(r.data.createdAt), DAY);

  api.clock.t += 23 * 3600 * 1000;
  assert.equal((await api.get("/api/merchant/inventory", { token: m.token })).data[0].available, 0);
  api.clock.t += 2 * 3600 * 1000;
  assert.equal((await api.get("/api/merchant/inventory", { token: m.token })).data[0].available, 1);
  assert.equal((await api.get("/api/merchant/reservations", { token: m.token })).data.items[0].status, "expired");
  assert.equal((await api.patch(`/api/merchant/reservations/${r.data._id}`, { status: "collected" }, { token: m.token })).status, 409);
  assert.equal((await hold(c.token)).status, 201);
  api.clock.t += 25 * 3600 * 1000;
  const c2 = await api.registerCustomer();
  assert.equal((await hold(c2.token)).status, 201); // creating a hold sweeps overdue ones itself
});

test("reservations: held -> confirmed -> ready -> collected converts the hold into a sale", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, variant } = await shop(api, { units: 3 });
  const c = await api.registerCustomer();
  const r = await api.post("/api/marketplace/reservations", { variantId: variant._id, storeId: store._id, qty: 2, idempotencyKey: api.key() }, { token: c.token });
  const base = `/api/merchant/reservations/${r.data._id}`;
  assert.equal((await api.patch(base, { status: "confirmed" }, { token: m.token })).data.status, "confirmed");
  assert.equal((await api.patch(base, { status: "ready" }, { token: m.token })).data.status, "ready");
  assert.equal((await api.patch(base, { status: "held" }, { token: m.token })).status, 400);
  assert.equal((await api.patch(base, { status: "collected" }, { token: m.token })).data.status, "collected");
  assert.equal((await api.patch(base, { status: "collected" }, { token: m.token })).status, 200);
  const inv = (await api.get("/api/merchant/inventory", { token: m.token })).data[0];
  assert.deepEqual([inv.onHand, inv.reserved, inv.available], [1, 0, 1]);
  const sale = (await api.get("/api/merchant/inventory/movements", { token: m.token })).data.items.find((x) => x.refType === "reservation");
  assert.equal(sale.delta, -2);
  assert.equal(sale.reason, "stock_out");
  assert.equal((await api.patch(base, { status: "cancelled" }, { token: m.token })).status, 409);
  assert.equal((await api.del(`/api/marketplace/reservations/${r.data._id}`, { token: c.token })).status, 409);
});

test("reorder suggestions: math from real sales movements, and insufficient data", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Reorder Shop");
  const store = await api.makeStore(m.token);
  const busy = (await api.makeProduct(m.token, { sku: "BUSY-1" })).variants[0];
  const quiet = (await api.makeProduct(m.token, { sku: "QUIET-1", name: "Quiet" })).variants[0];
  const fresh = (await api.makeProduct(m.token, { sku: "FRESH-1", name: "Fresh" })).variants[0];
  const { repo } = api.ctx;
  const merchantId = m.user.merchantId;
  const at = (daysAgo) => new Date(api.clock.t - daysAgo * DAY);
  const mk = (v, delta, reason, daysAgo, i) =>
    repo.insertMovement({ merchantId, variantId: v._id, storeId: store._id, delta, reason, idempotencyKey: `seed-${v.sku}-${i}`, createdAt: at(daysAgo) });
  const setOnHand = (v, onHand) => repo.applyInventoryDelta({ merchantId, variantId: v._id, storeId: store._id, onHand });

  await mk(busy, 100, "stock_in", 31, 0);
  for (let i = 0; i < 6; i++) await mk(busy, -10, "stock_out", 2 + i * 4, i + 1);
  await mk(busy, -5, "damaged", 3, 99);
  await mk(busy, -50, "stock_out", 45, 98);
  await setOnHand(busy, 4);
  await mk(quiet, 20, "stock_in", 10, 0);
  await mk(quiet, -1, "stock_out", 5, 1);
  await mk(quiet, -1, "stock_out", 4, 2);
  await setOnHand(quiet, 18);
  await setOnHand(fresh, 5);

  const r = await api.get("/api/merchant/reorder-suggestions?leadTimeDays=7", { token: m.token });
  assert.equal(r.status, 200);
  const bySku = Object.fromEntries(r.data.items.map((x) => [x.sku, x]));
  assert.equal(bySku["BUSY-1"].status, "reorder");
  assert.equal(bySku["BUSY-1"].unitsSold30d, 60);
  assert.equal(bySku["BUSY-1"].avgDailySales, 2);
  assert.equal(bySku["BUSY-1"].suggestedQty, 10);
  assert.equal(bySku["QUIET-1"].status, "insufficient_data");
  assert.equal(bySku["QUIET-1"].suggestedQty, null);
  assert.equal(bySku["FRESH-1"].status, "insufficient_data");
  assert.equal(r.data.items[0].sku, "BUSY-1");
  const longer = await api.get("/api/merchant/reorder-suggestions?leadTimeDays=14", { token: m.token });
  assert.equal(longer.data.items.find((x) => x.sku === "BUSY-1").suggestedQty, 24);
  assert.equal((await api.get("/api/merchant/reorder-suggestions?leadTimeDays=0", { token: m.token })).status, 400);

  const young = await api.registerMerchant("Young Shop");
  const yStore = await api.makeStore(young.token);
  const yv = (await api.makeProduct(young.token, { sku: "Y-1" })).variants[0];
  await api.stock(young.token, yv._id, yStore._id, 50);
  for (let i = 0; i < 6; i++) {
    const out = { variantId: yv._id, storeId: yStore._id, delta: -1, reason: "stock_out", idempotencyKey: api.key() };
    await api.post("/api/merchant/inventory/adjust", out, { token: young.token });
  }
  assert.equal((await api.get("/api/merchant/reorder-suggestions", { token: young.token })).data.items[0].status, "insufficient_data");
});

test("digitization drafts: validated image, flagged suggestions, never published, AI failure tolerated", async (t) => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0"), Buffer.alloc(64, 1)]).toString("base64");
  const calls = [];
  const describeImage = async (_b64, mime, hints) => {
    calls.push({ mime, hints });
    return "A plain white cotton shirt.";
  };
  const api = await startApp({ describeImage });
  t.after(() => api.close());
  const m = await api.registerMerchant();
  const r = await api.post("/api/merchant/drafts", { imageBase64: jpeg, hints: { colors: ["White", "Blue"], category: "Shirt" } }, { token: m.token });
  assert.equal(r.status, 201);
  assert.equal(r.data.status, "draft");
  assert.equal(r.data._id, r.data.product._id);
  assert.equal(r.data.name, "White Shirt");
  assert.equal(r.data.category, "shirt");
  assert.deepEqual(r.data.colors, ["white", "blue"]);
  assert.deepEqual(r.data.tags, ["shirt", "white", "blue"]);
  assert.ok(r.data.images[0].startsWith("data:image/jpeg;base64,"));
  assert.ok(Array.isArray(r.data.suggestedFields) && r.data.suggestedFields.includes("description"));
  assert.ok(Array.isArray(r.data.notes) && r.data.notes.length >= 1);
  assert.equal(r.data.suggestions.name.suggested, true);
  assert.equal(r.data.suggestions.description.value, "A plain white cotton shirt.");
  assert.equal(r.data.suggestions.description.suggested, true);
  assert.deepEqual(calls[0].hints.colors, ["white", "blue"]);
  const id = r.data._id;
  const edited = await api.put(`/api/merchant/products/${id}`, { name: "Oxford Shirt" }, { token: m.token });
  assert.ok(!edited.data.suggestedFields.includes("name"));
  assert.ok(edited.data.suggestedFields.includes("category"));
  assert.equal((await api.put(`/api/merchant/products/${id}`, { status: "published" }, { token: m.token })).status, 422);
  assert.equal((await api.get(`/api/marketplace/products/${id}`)).status, 404);

  // the client-side detector's hint names are accepted too
  const viaDominant = await api.post("/api/merchant/drafts", { imageBase64: jpeg, hints: { mimeType: "image/jpeg", dominantColors: ["navy"], dominantHex: ["#001f3f"] } }, { token: m.token });
  assert.equal(viaDominant.status, 201);
  assert.deepEqual(viaDominant.data.colors, ["navy"]);

  const text = Buffer.from("this is not an image at all").toString("base64");
  assert.equal((await api.post("/api/merchant/drafts", { imageBase64: text }, { token: m.token })).status, 400);
  assert.equal((await api.post("/api/merchant/drafts", { imageBase64: "!!!" }, { token: m.token })).status, 400);
  assert.equal((await api.post("/api/merchant/drafts", {}, { token: m.token })).status, 400);
  assert.equal((await api.post("/api/merchant/drafts", { imageBase64: "A".repeat(950000) }, { token: m.token })).status, 413);
  const noHints = await api.post("/api/merchant/drafts", { imageBase64: `data:image/jpeg;base64,${jpeg}` }, { token: m.token });
  assert.equal(noHints.status, 201);
  assert.equal(noHints.data.name, "Untitled draft");
  assert.equal(noHints.data.suggestions.name, null);
  assert.deepEqual(noHints.data.suggestedFields, ["description"]);

  const failing = await startApp({ describeImage: async () => { throw new Error("vision down"); } });
  t.after(() => failing.close());
  const fm = await failing.registerMerchant();
  const ok = await failing.post("/api/merchant/drafts", { imageBase64: jpeg, hints: { category: "kurta" } }, { token: fm.token });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.suggestions.description, null);
  assert.equal(ok.data.visionUsed, false);
});

test("digitization drafts: the paid vision step is capped per merchant per day; drafts are still created", async (t) => {
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0"), Buffer.alloc(64, 1)]).toString("base64");
  let visionCalls = 0;
  const describeImage = async () => {
    visionCalls += 1;
    return "A shirt.";
  };
  const api = await startApp({ describeImage, merchantOpts: { draftVisionDaily: 2 } });
  t.after(() => api.close());
  const m = await api.registerMerchant("Capped");
  const draft = () => api.post("/api/merchant/drafts", { imageBase64: jpeg, hints: { category: "shirt" } }, { token: m.token });
  const bad = await api.post("/api/merchant/drafts", { imageBase64: "!!!" }, { token: m.token });
  assert.equal(bad.status, 400, "a rejected photo does not use the allowance");
  const a = await draft();
  const b = await draft();
  assert.equal(a.data.visionUsed, true);
  assert.equal(b.data.visionUsed, true);
  const c = await draft();
  assert.equal(c.status, 201, "still created");
  assert.equal(c.data.status, "draft");
  assert.equal(c.data.visionUsed, false);
  assert.equal(c.data.visionLimited, true);
  assert.equal(c.data.suggestions.description, null);
  assert.ok(c.data.notes.some((n) => /daily limit/i.test(n)), "says why there is no description");
  assert.equal(visionCalls, 2, "the vision model was not called over the cap");
  const other = await api.registerMerchant("Other Shop");
  assert.equal((await api.post("/api/merchant/drafts", { imageBase64: jpeg }, { token: other.token })).data.visionUsed, true, "the cap is per merchant");
  api.clock.t += 24 * 3600 * 1000; // next UTC day
  assert.equal((await draft()).data.visionUsed, true, "the allowance resets daily");
});

test("profile: businessName and contactEmail round-trip; prices are rupees with currency", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Profile Shop");
  const put = await api.put("/api/merchant/profile", { businessName: "Renamed Shop", description: "d", phone: "123", contactEmail: "hi@example.test", website: "https://example.test" }, { token: m.token });
  assert.equal(put.status, 200);
  assert.equal(put.data.businessName, "Renamed Shop");
  assert.equal(put.data.contactEmail, "hi@example.test");
  assert.equal((await api.get("/api/merchant/profile", { token: m.token })).data.businessName, "Renamed Shop");
  assert.equal((await api.put("/api/merchant/profile", { contactEmail: "nope" }, { token: m.token })).status, 400);

  const p = await api.makeProduct(m.token, { sku: "RS-1", price: 1299.5 });
  assert.equal(p.variants[0].price, 1299.5);
  assert.equal(p.variants[0].pricePaise, 129950);
  assert.equal(p.variants[0].currency, "INR");
  const viaPaise = await api.post("/api/merchant/products", { name: "Paise", variants: [{ sku: "RS-2", pricePaise: 49900 }] }, { token: m.token });
  assert.equal(viaPaise.data.variants[0].price, 499);
  assert.equal((await api.get("/api/merchant/products", { token: m.token })).data.items[0].currency, "INR");
});

test("marketplace: filters, escaped text search, pagination, geo sorting, availability", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  assert.equal((await require("../demoSeed").seedDemo(api.ctx)).products, 40);

  const all = await api.get("/api/marketplace/products?pageSize=50");
  assert.equal(all.data.total, 40);
  assert.ok(all.data.items.every((p) => p.demo === true && p.currency === "INR"));
  for (const k of ["productId", "name", "category", "colors", "priceFrom", "images", "demo", "storeCount", "nearestStore"]) assert.ok(k in all.data.items[0], `missing ${k}`);

  const sarees = await api.get("/api/marketplace/products?category=saree&pageSize=50");
  assert.equal(sarees.data.total, 8);
  assert.ok(sarees.data.items.every((p) => p.category === "saree"));
  assert.equal((await api.get("/api/marketplace/products?category=saree&color=maroon")).data.total, 1);
  const priced = await api.get("/api/marketplace/products?category=shirt&minPrice=1500&maxPrice=1800&pageSize=50");
  assert.ok(priced.data.total > 0);
  assert.ok(priced.data.items.every((p) => p.priceFrom >= 1500 && p.priceFrom <= 1800));
  assert.equal((await api.get("/api/marketplace/products?minPrice=500&maxPrice=100")).status, 400);
  assert.ok((await api.get("/api/marketplace/products?q=silk")).data.total >= 4);
  assert.equal((await api.get("/api/marketplace/products?category=kurta&size=XL")).data.total, 8);
  assert.equal((await api.get("/api/marketplace/products?category=trousers&size=XXL")).data.total, 0);
  for (const q of [".*", "(", "[-", "\\", "|", "$^"]) {
    const rx = await api.get(`/api/marketplace/products?q=${encodeURIComponent(q)}`);
    assert.equal(rx.status, 200, `q=${q}`);
    assert.equal(rx.data.total, 0, `q=${q}`);
  }
  const page3 = await api.get("/api/marketplace/products?pageSize=15&page=3");
  assert.equal(page3.data.items.length, 10);
  assert.equal(page3.data.total, 40);
  assert.equal((await api.get("/api/marketplace/products?lat=95&lng=10")).status, 400);
  assert.equal((await api.get("/api/marketplace/products?lat=17")).status, 400);

  const hyd = await api.get("/api/marketplace/stores?lat=17.4483&lng=78.3915&radiusKm=30");
  assert.equal(hyd.data.total, 4);
  assert.match(hyd.data.items[0].name, /Madhapur/);
  assert.ok(hyd.data.items[0].distanceKm < 0.5);
  const d = hyd.data.items.map((s) => s.distanceKm);
  assert.deepEqual(d, [...d].sort((a, b) => a - b));
  assert.equal((await api.get("/api/marketplace/stores?lat=12.9784&lng=77.6408&radiusKm=30")).data.total, 3);
  assert.equal((await api.get("/api/marketplace/stores")).data.total, 7);
  assert.equal((await api.get(`/api/marketplace/stores/${hyd.data.items[0]._id}`)).data.demo, true);
  assert.equal((await api.get("/api/marketplace/stores/zzz")).status, 404);

  const near = await api.get("/api/marketplace/products?lat=12.9784&lng=77.6408&pageSize=50");
  const dists = near.data.items.filter((p) => p.nearestStore).map((p) => p.nearestStore.distanceKm);
  assert.ok(dists.length > 10);
  assert.deepEqual(dists, [...dists].sort((a, b) => a - b));
  assert.ok(dists[0] < 2);
  assert.equal((await api.get("/api/marketplace/products?sort=nearest")).status, 400);
  const cheap = (await api.get("/api/marketplace/products?sort=price_asc&pageSize=50")).data.items.map((p) => p.priceFrom);
  assert.deepEqual(cheap, [...cheap].sort((a, b) => a - b));

  const first = near.data.items.find((p) => p.nearestStore);
  const detail = await api.get(`/api/marketplace/products/${first.productId}?lat=12.9784&lng=77.6408`);
  assert.equal(detail.status, 200);
  const v0 = detail.data.variants[0];
  assert.equal(v0.currency, "INR");
  assert.ok(v0.availability.length >= 1);
  assert.ok(v0.availability.every((s) => Number.isInteger(s.available) && s.available >= 0 && s.storeName && s.storeId));
  assert.deepEqual(v0.availability.map((s) => s.storeId), v0.stores.map((s) => s.storeId));
  assert.equal((await api.get(`/api/marketplace/products/${"a".repeat(24)}`)).status, 404);
});

test("catalogQuery: stylist contract shape, rupee units, filters", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  await require("../demoSeed").seedDemo(api.ctx);
  const { searchProducts } = require("../catalogQuery");
  const rows = await searchProducts({ category: "shirt", maxPrice: 1500, limit: 5 }, { ctx: api.ctx });
  assert.ok(rows.length > 0 && rows.length <= 5);
  const keys = ["productId", "variantId", "name", "category", "color", "price", "storeId", "storeName", "available", "image", "demo"];
  for (const r of rows) {
    assert.deepEqual(Object.keys(r).sort(), [...keys].sort());
    assert.equal(r.category, "shirt");
    assert.ok(r.price > 0 && r.price <= 1500);
    assert.ok(r.available > 0);
    assert.equal(r.demo, true);
  }
  const geo = await searchProducts({ q: "saree", lat: 12.93, lng: 77.58 }, { ctx: api.ctx });
  assert.ok(geo.length > 0);
  assert.match(geo[0].storeName, /Indira|Koramangala/);
  assert.deepEqual(await searchProducts({ q: "zzzz-no-such-thing" }, { ctx: api.ctx }), []);
  assert.deepEqual(await searchProducts({ q: ".*" }, { ctx: api.ctx }), []);
  const empty = await shop(api, { units: 0, name: "Empty Shop" });
  const none = await searchProducts({ q: "test shirt" }, { ctx: api.ctx });
  assert.ok(!none.some((r) => r.productId === empty.product._id));
});

test("analytics: counts come only from recorded events and reservations", async (t) => {
  const api = await startApp({ marketplaceOpts: { eventDedupeMs: 0 } }); // this test records identical events on purpose; dedupe has its own test
  t.after(() => api.close());
  const { m, store, variant, product } = await shop(api, { units: 5 });
  const zero = (await api.get("/api/merchant/analytics", { token: m.token })).data;
  assert.deepEqual([zero.views, zero.tryOns, zero.shortlists, zero.reservations, zero.collected, zero.topProducts.length], [0, 0, 0, 0, 0, 0]);

  const c = await api.registerCustomer();
  const ev = (type, token) => api.post("/api/marketplace/events", { type, productId: product._id, storeId: store._id }, { token });
  for (let i = 0; i < 3; i++) assert.equal((await ev("view")).status, 201);
  assert.equal((await ev("try_on", c.token)).status, 201);
  assert.equal((await ev("shortlist", c.token)).status, 201);
  assert.equal((await api.post("/api/marketplace/events", { type: "collected", productId: product._id }, { token: c.token })).status, 400);
  assert.equal((await api.post("/api/marketplace/events", { type: "view", productId: "f".repeat(24) })).status, 404);
  assert.equal((await api.post("/api/marketplace/events", { type: "view" })).status, 400);

  const hold = () => api.post("/api/marketplace/reservations", { variantId: variant._id, storeId: store._id, qty: 1, idempotencyKey: api.key() }, { token: c.token });
  const r1 = await hold();
  const r2 = await hold();
  await api.patch(`/api/merchant/reservations/${r1.data._id}`, { status: "collected" }, { token: m.token });
  await api.del(`/api/marketplace/reservations/${r2.data._id}`, { token: c.token });

  const a = (await api.get("/api/merchant/analytics", { token: m.token })).data;
  assert.deepEqual([a.views, a.tryOns, a.shortlists, a.reservations, a.collected], [3, 1, 1, 2, 1]);
  assert.deepEqual([a.reservationsByStatus.collected, a.reservationsByStatus.cancelled, a.reservationsByStatus.held], [1, 1, 0]);
  assert.equal(a.topProducts[0].name, "Test Shirt");
  assert.equal(a.topProducts[0].views, 3);
  assert.equal((await api.get("/api/merchant/analytics?days=0", { token: m.token })).status, 400);
  const other = await api.registerMerchant("Other Shop");
  assert.equal((await api.get("/api/merchant/analytics", { token: other.token })).data.views, 0);
  api.clock.t += 40 * DAY;
  assert.equal((await api.get("/api/merchant/analytics?days=30", { token: m.token })).data.views, 0);
  assert.equal((await api.get("/api/merchant/analytics?days=60", { token: m.token })).data.views, 3);
});

test("public events: identical (ip, type, product) events within 60 s are stored once; the IP is rate limited", async (t) => {
  let t0 = 1_000_000;
  const api = await startApp({ marketplaceOpts: { nowMs: () => t0, eventMax: 8 } });
  t.after(() => api.close());
  const { m, product } = await shop(api, { units: 5 });
  const view = (extra = {}) => api.post("/api/marketplace/events", { type: "view", productId: product._id, ...extra });
  assert.equal((await view()).status, 201);
  for (let i = 0; i < 3; i++) {
    const dup = await view();
    assert.equal(dup.status, 200);
    assert.equal(dup.data.recorded, false);
  }
  assert.equal((await api.post("/api/marketplace/events", { type: "shortlist", productId: product._id })).status, 201, "a different type is a different event");
  t0 += 61_000;
  assert.equal((await view()).status, 201, "allowed again after the window");
  assert.equal((await api.get("/api/merchant/analytics", { token: m.token })).data.views, 2, "only two views were stored");
  // invalid bodies are never swallowed by the dedupe
  assert.equal((await api.post("/api/marketplace/events", { type: "view", productId: ["x"] })).status, 400);
  assert.equal((await api.post("/api/marketplace/events", { type: "bogus", productId: product._id })).status, 400);
  // the per-IP limiter (8 per minute here; 60 by default) answers 429
  let limited = 0;
  for (let i = 0; i < 6; i++) if ((await view()).status === 429) limited += 1;
  assert.ok(limited >= 1, "the IP rate limit applies");
});

test("embedded images are served through the image route, not inlined in lists", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.alloc(80, 7)]);
  const m = await api.registerMerchant("Image Shop");
  const draft = await api.post("/api/merchant/drafts", { imageBase64: jpeg.toString("base64"), hints: { category: "shirt" } }, { token: m.token });
  const id = draft.data._id;
  const pub = await api.put(`/api/merchant/products/${id}`, { status: "published", variants: [{ sku: "IMG-1", price: 999 }] }, { token: m.token });
  assert.equal(pub.status, 200);
  assert.equal((await api.get(`/api/marketplace/products/${id}`)).data.images[0], `/api/marketplace/products/${id}/image/0`);
  const res = await api.call("GET", `/api/marketplace/products/${id}/image/0`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/jpeg");
  assert.equal((await api.get(`/api/marketplace/products/${id}/image/3`)).status, 404);
  const list = (await api.get("/api/merchant/products", { token: m.token })).data.items[0];
  assert.equal(list.imageCount, 1);
  assert.deepEqual(list.images, []);
});
