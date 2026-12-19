const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./harness");
const { shop } = require("./fixtures");

async function reserve(api, customer, { variant, store }, qty = 1) {
  const r = await api.post("/api/marketplace/reservations", { variantId: variant._id, storeId: store._id, qty, idempotencyKey: api.key("res") }, { token: customer.token });
  assert.equal(r.status, 201, r.text);
  return r.data;
}

test("reservation lists carry product, variant and store display names; merchant also gets the customer name", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, product, variant } = await shop(api, { units: 5, name: "Display Shop" });
  const c = await api.registerCustomer("Asha Rao");
  const created = await reserve(api, c, { variant, store }, 2);

  // create response is enriched too
  assert.equal(created.productName, product.name);
  assert.equal(created.storeName, store.name);

  const mine = (await api.get("/api/marketplace/reservations", { token: c.token })).data.items;
  assert.equal(mine.length, 1);
  const r = mine[0];
  assert.equal(r.productName, product.name);
  assert.deepEqual(r.variant, { size: variant.size, color: variant.color, sku: variant.sku });
  assert.equal(r.storeName, store.name);
  assert.equal(r.storeCity, "Hyderabad");
  assert.equal(r.itemListed, true);
  // existing id fields are untouched, and the customer view does not add a customer name or contact details
  assert.equal(r.productId, product._id);
  assert.equal(r.variantId, variant._id);
  assert.equal(r.storeId, store._id);
  assert.equal(r.qty, 2);
  assert.equal("customerName" in r, false);
  assert.equal(JSON.stringify(r).includes(c.email), false);

  const theirs = (await api.get("/api/merchant/reservations", { token: m.token })).data.items;
  assert.equal(theirs.length, 1);
  assert.equal(theirs[0].productName, product.name);
  assert.equal(theirs[0].storeName, store.name);
  assert.equal(theirs[0].customerName, "Asha Rao");
  const raw = JSON.stringify(theirs[0]);
  assert.equal(raw.includes(c.email), false, "merchant view must not expose the customer's email");
  assert.equal(/"(email|phone)"/.test(raw), false);

  // status updates return the same enriched shape
  const patched = await api.patch(`/api/merchant/reservations/${r._id}`, { status: "confirmed" }, { token: m.token });
  assert.equal(patched.data.productName, product.name);
  assert.equal(patched.data.customerName, "Asha Rao");
});

test("reservation display: tenant isolation holds and a live rename is picked up", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const a = await shop(api, { units: 3, name: "Shop A" });
  const b = await shop(api, { units: 3, name: "Shop B" });
  const c1 = await api.registerCustomer("One");
  const c2 = await api.registerCustomer("Two");
  await reserve(api, c1, a);
  await reserve(api, c2, b);

  const aList = (await api.get("/api/merchant/reservations", { token: a.m.token })).data.items;
  assert.equal(aList.length, 1);
  assert.equal(aList[0].customerName, "One");
  assert.equal((await api.get("/api/marketplace/reservations", { token: c2.token })).data.items.length, 1);
  assert.equal((await api.get("/api/marketplace/reservations", { token: c2.token })).data.items[0].storeName, b.store.name);

  const renamed = await api.put(`/api/merchant/stores/${a.store._id}`, { name: "Renamed Store" }, { token: a.m.token });
  assert.equal(renamed.status, 200, renamed.text);
  const after = (await api.get("/api/marketplace/reservations", { token: c1.token })).data.items[0];
  assert.equal(after.storeName, "Renamed Store");
});

test("reservation display: a deleted product falls back to the snapshot and is flagged as no longer listed", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, product, variant } = await shop(api, { units: 2 });
  const c = await api.registerCustomer("Gone");
  const made = await reserve(api, c, { variant, store });
  assert.equal((await api.del(`/api/marketplace/reservations/${made._id}`, { token: c.token })).status, 200);
  const out = await api.post("/api/merchant/inventory/adjust", { variantId: variant._id, storeId: store._id, delta: -2, reason: "stock_out", idempotencyKey: api.key("out") }, { token: m.token });
  assert.equal(out.status, 201, out.text);
  const del = await api.del(`/api/merchant/products/${product._id}`, { token: m.token });
  assert.equal(del.status, 200, del.text);

  const r = (await api.get("/api/marketplace/reservations", { token: c.token })).data.items[0];
  assert.equal(r.itemListed, false);
  assert.equal(r.productName, product.name); // snapshot taken at reservation time
  assert.equal(r.storeName, store.name);
  const row = (await api.get("/api/merchant/reservations", { token: m.token })).data.items[0];
  assert.equal(row.itemListed, false);
  assert.equal(row.customerName, "Gone");
});

test("merchant-facing reservation responses omit customerId; the customer's own views keep it", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, variant } = await shop(api, { units: 5, name: "Privacy Shop" });
  const c = await api.registerCustomer("Ravi Kumar");
  const created = await reserve(api, c, { variant, store });
  assert.ok(created.customerId, "the customer's create response keeps customerId");
  const mine = (await api.get("/api/marketplace/reservations", { token: c.token })).data.items;
  assert.equal(mine[0].customerId, created.customerId);

  const listed = (await api.get("/api/merchant/reservations", { token: m.token })).data.items;
  assert.equal(listed.length, 1);
  assert.equal("customerId" in listed[0], false);
  assert.equal(JSON.stringify(listed).includes(created.customerId), false);
  const patched = await api.patch(`/api/merchant/reservations/${created._id}`, { status: "confirmed" }, { token: m.token });
  assert.equal("customerId" in patched.data, false);
  const again = await api.patch(`/api/merchant/reservations/${created._id}`, { status: "confirmed" }, { token: m.token });
  assert.equal("customerId" in again.data, false);
});
