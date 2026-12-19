/**
 * Mongoose repository parity checks. Skipped unless COMMERCE_TEST_MONGO_URI is
 * set, and refuses anything but a localhost URI so it can never touch a real
 * database. Example (throwaway mongod on a spare port):
 *   COMMERCE_TEST_MONGO_URI=mongodb://127.0.0.1:27999/styllo_commerce_test node --test src/services/commerce/__tests__/mongo.test.js
 */
const test = require("node:test");
const assert = require("node:assert/strict");
// Required at the top level: the harness registers a root-level hook that closes the Mongo connection after the last test.
const { startApp } = require("./harness");
const { shop } = require("./fixtures");

const uri = process.env.COMMERCE_TEST_MONGO_URI || process.env.STYLLO_TEST_MONGO_URI;
const local = uri && /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/[\w-]*test[\w-]*(\?[\w=&.-]*)?$/i.test(uri);
const skip = !uri ? "set COMMERCE_TEST_MONGO_URI to a localhost test database" : !local ? "URI must be localhost and the database name must contain 'test'" : false;

test("mongo repo: atomic reservations, idempotent ledger, expiry, collected, search", { skip }, async (t) => {
  const mongoose = require("mongoose");
  const { createMongoRepo } = require("../repo/mongoRepo");
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  await mongoose.connection.dropDatabase();
  const api = await startApp({ repoFactory: ({ now }) => createMongoRepo({ now }) });
  t.after(async () => {
    await api.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  const { m, store, variant } = await shop(api, { units: 1 });
  const customers = await Promise.all(Array.from({ length: 10 }, (_, i) => api.registerCustomer(`C${i}`)));
  const results = await Promise.all(
    customers.map((c) => api.post("/api/marketplace/reservations", { variantId: variant._id, storeId: store._id, qty: 1, idempotencyKey: api.key("res") }, { token: c.token })),
  );
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal(results.filter((r) => r.status === 409).length, 9);
  let inv = (await api.get("/api/merchant/inventory", { token: m.token })).data[0];
  assert.deepEqual([inv.onHand, inv.reserved], [1, 1]);

  // idempotent ledger, never negative
  const adj = (delta, reason, key) => api.post("/api/merchant/inventory/adjust", { variantId: variant._id, storeId: store._id, delta, reason, idempotencyKey: key }, { token: m.token });
  const same = await Promise.all(Array.from({ length: 6 }, () => adj(5, "stock_in", "mongo-same-key")));
  assert.equal(same.filter((r) => r.status === 201).length, 1);
  assert.equal((await adj(-100, "stock_out", "mongo-too-much")).status, 409);
  inv = (await api.get("/api/merchant/inventory", { token: m.token })).data[0];
  assert.deepEqual([inv.onHand, inv.reserved, inv.available], [6, 1, 5]);

  // expiry releases, collect sells
  const winner = results.find((r) => r.status === 201).data;
  api.clock.t += 25 * 3600 * 1000;
  inv = (await api.get("/api/merchant/inventory", { token: m.token })).data[0];
  assert.equal(inv.reserved, 0);
  const c = customers[0];
  const r2 = await api.post("/api/marketplace/reservations", { variantId: variant._id, storeId: store._id, qty: 2, idempotencyKey: api.key() }, { token: c.token });
  assert.equal(r2.status, 201);
  assert.equal((await api.patch(`/api/merchant/reservations/${r2.data._id}`, { status: "collected" }, { token: m.token })).data.status, "collected");
  inv = (await api.get("/api/merchant/inventory", { token: m.token })).data[0];
  assert.deepEqual([inv.onHand, inv.reserved], [4, 0]);
  assert.ok(winner._id);

  // search + duplicate SKU + tenant scope
  assert.equal((await api.get("/api/merchant/products?q=test", { token: m.token })).data.total, 1);
  assert.equal((await api.get("/api/marketplace/products?q=.*")).data.total, 0);
  const dup = await api.post("/api/merchant/products", { name: "Dup", variants: [{ sku: variant.sku, price: 100 }] }, { token: m.token });
  assert.equal(dup.status, 409);
  const other = await api.registerMerchant("Other Mongo Shop");
  assert.equal((await api.get(`/api/merchant/products/${variant.productId}`, { token: other.token })).status, 404);
});
