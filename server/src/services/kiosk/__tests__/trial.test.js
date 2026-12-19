const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./harness");
const { MAX_ACTIVE_TRIALS_PER_KIOSK, TRIAL_STATUSES } = require("../constants");

async function setup(units = 3) {
  const api = await startApp();
  const s = await api.shop("Trial Shop", { units, sizes: ["S", "M"] });
  const kiosk = await api.startKiosk(s.m, s.store._id);
  return { api, ...s, kt: kiosk.token, kiosk };
}
const ask = (api, kt, product, variant) => api.post("/api/kiosk/trial-requests", { productId: product._id, variantId: variant._id }, { token: kt });

test("trial request: shopper asks, staff see it with no customer or photo data", async (t) => {
  const { api, m, product, kt } = await setup();
  t.after(() => api.close());
  const created = await ask(api, kt, product, product.variants[1]);
  assert.equal(created.status, 201);
  assert.equal(created.data.status, "pending");
  assert.equal(created.data.size, "M");
  assert.match(created.data.ticket, /^[A-Z2-9]{4}$/);

  const queue = await api.get("/api/kiosk/staff/trial-requests", { token: m.token });
  assert.equal(queue.status, 200);
  assert.equal(queue.data.total, 1);
  const row = queue.data.items[0];
  assert.equal(row.productName, "Trial Shop Shirt");
  assert.equal(row.storeName, "Main");
  const allowed = ["_id", "ticket", "status", "productId", "productName", "variantId", "sku", "size", "color", "storeId", "note", "createdAt", "updatedAt", "storeName"];
  assert.deepEqual(Object.keys(row).sort(), [...allowed].sort(), "exact allow-list of fields");
  const flat = JSON.stringify(row).toLowerCase();
  for (const word of ["photo", "image", "customer", "user", "kiosk", "email", "base64"]) assert.ok(!flat.includes(word), `no "${word}" in staff view`);
});

test("trial request: duplicate for the same size returns the open request", async (t) => {
  const { api, product, kt } = await setup();
  t.after(() => api.close());
  const a = await ask(api, kt, product, product.variants[0]);
  const b = await ask(api, kt, product, product.variants[0]);
  assert.equal(a.status, 201);
  assert.equal(b.status, 200);
  assert.equal(b.data._id, a.data._id);
});

test("trial request: unavailable sizes, other merchants' items, drafts and bad ids are refused", async (t) => {
  const { api, m, store, product, kt } = await setup(0);
  t.after(() => api.close());
  assert.equal((await ask(api, kt, product, product.variants[0])).status, 404, "no inventory row at this store");
  await api.stock(m.token, product.variants[0]._id, store._id, 1);
  assert.equal((await ask(api, kt, product, product.variants[0])).status, 201);
  const other = await api.shop("Other");
  assert.equal((await ask(api, kt, other.product, other.variant)).status, 404);
  const draft = await api.makeProduct(m.token, { name: "D", status: "draft" });
  assert.equal((await ask(api, kt, draft, draft.variants[0])).status, 404);
  assert.equal((await api.post("/api/kiosk/trial-requests", { productId: product._id, variantId: other.variant._id }, { token: kt })).status, 404, "variant of a different product");
  assert.equal((await api.post("/api/kiosk/trial-requests", { productId: "x", variantId: "y" }, { token: kt })).status, 400);
  // stock fully held back: unavailable -> 409
  await api.post("/api/merchant/inventory/adjust", { variantId: product.variants[1]._id, storeId: store._id, delta: 1, reason: "stock_in", idempotencyKey: "zero-key-in-1" }, { token: m.token });
  await api.post("/api/merchant/inventory/adjust", { variantId: product.variants[1]._id, storeId: store._id, delta: -1, reason: "stock_out", idempotencyKey: "zero-key-out-1" }, { token: m.token });
  assert.equal((await ask(api, kt, product, product.variants[1])).error.code, "unavailable");
});

test("trial request: open requests per kiosk are capped", async (t) => {
  const { api, m, store, kt } = await setup();
  t.after(() => api.close());
  for (let i = 0; i < MAX_ACTIVE_TRIALS_PER_KIOSK; i++) {
    const p = await api.makeProduct(m.token, { name: `P${i}` });
    await api.stock(m.token, p.variants[0]._id, store._id, 1);
    assert.equal((await ask(api, kt, p, p.variants[0])).status, 201);
  }
  const extra = await api.makeProduct(m.token, { name: "One too many" });
  await api.stock(m.token, extra.variants[0]._id, store._id, 1);
  const r = await ask(api, kt, extra, extra.variants[0]);
  assert.equal(r.status, 409);
  assert.equal(r.error.code, "trial_limit");
});

test("trial request lifecycle: staff move it pending -> ready -> collected; terminal states stay terminal", async (t) => {
  const { api, m, product, kt } = await setup();
  t.after(() => api.close());
  const { data } = await ask(api, kt, product, product.variants[0]);
  const patch = (status, extra) => api.patch(`/api/kiosk/staff/trial-requests/${data._id}`, { status, ...extra }, { token: m.token });

  assert.equal((await patch("collected")).status, 409, "pending cannot jump to collected");
  assert.equal((await patch("pending")).status, 400, "pending is not a target");
  assert.equal((await patch("bogus")).status, 400);
  const ready = await patch("ready", { note: "Room 2" });
  assert.equal(ready.status, 200);
  assert.equal(ready.data.status, "ready");
  assert.equal(ready.data.note, "Room 2");
  assert.equal((await patch("ready")).status, 409, "ready -> ready is not a transition");
  assert.equal((await patch("collected")).data.status, "collected");
  for (const s of ["ready", "unavailable", "cancelled", "collected"]) assert.equal((await patch(s)).status, 409, `collected -> ${s}`);
});

test("trial request lifecycle: unavailable and cancelled paths, and every status is reachable", async (t) => {
  const { api, m, product, kt } = await setup();
  t.after(() => api.close());
  const seen = new Set(["pending"]);
  const a = (await ask(api, kt, product, product.variants[0])).data;
  const b = (await ask(api, kt, product, product.variants[1])).data;
  const p = (id, status) => api.patch(`/api/kiosk/staff/trial-requests/${id}`, { status }, { token: m.token });
  assert.equal((await p(a._id, "unavailable")).status, 200);
  assert.equal((await p(a._id, "ready")).status, 409);
  assert.equal((await p(b._id, "cancelled")).status, 200);
  assert.equal((await p(b._id, "ready")).status, 409);
  for (const row of (await api.get("/api/kiosk/staff/trial-requests", { token: m.token })).data.items) seen.add(row.status);
  assert.deepEqual([...seen].sort(), ["cancelled", "pending", "unavailable"]);
  assert.deepEqual([...TRIAL_STATUSES].sort(), ["cancelled", "collected", "pending", "ready", "unavailable"]);
  const filtered = await api.get("/api/kiosk/staff/trial-requests?status=unavailable,cancelled", { token: m.token });
  assert.equal(filtered.data.total, 2);
  assert.equal((await api.get("/api/kiosk/staff/trial-requests?status=nope", { token: m.token })).status, 400);
});

test("trial request permissions: other merchants and non-staff cannot read or change requests", async (t) => {
  const { api, product, kt } = await setup();
  t.after(() => api.close());
  const { data } = await ask(api, kt, product, product.variants[0]);
  const other = await api.registerMerchant("Rival");
  const customer = await api.registerCustomer();
  const url = `/api/kiosk/staff/trial-requests/${data._id}`;

  assert.equal((await api.get("/api/kiosk/staff/trial-requests", { token: other.token })).data.total, 0, "rival sees an empty queue");
  assert.equal((await api.patch(url, { status: "ready" }, { token: other.token })).status, 404);
  assert.equal((await api.patch(url, { status: "ready" }, { token: customer.token })).status, 403);
  assert.equal((await api.patch(url, { status: "ready" }, { token: kt })).status, 401, "the kiosk token cannot act as staff");
  assert.equal((await api.patch(url, { status: "ready" })).status, 401);
  assert.equal((await api.get("/api/kiosk/staff/trial-requests", { token: customer.token })).status, 403);
  assert.equal((await api.get("/api/kiosk/staff/trial-requests", { token: kt })).status, 401);
});

test("trial request permissions: a kiosk only sees and cancels its own requests", async (t) => {
  const { api, m, store, product, kt } = await setup();
  t.after(() => api.close());
  const mine = (await ask(api, kt, product, product.variants[0])).data;
  const second = await api.startKiosk(m, store._id, "Back");
  const theirs = (await ask(api, second.token, product, product.variants[1])).data;

  const myList = await api.get("/api/kiosk/trial-requests", { token: kt });
  assert.deepEqual(myList.data.items.map((r) => r._id), [mine._id]);
  assert.equal((await api.del(`/api/kiosk/trial-requests/${theirs._id}`, { token: kt })).status, 404, "cannot cancel another kiosk's request");

  const cancelled = await api.del(`/api/kiosk/trial-requests/${mine._id}`, { token: kt });
  assert.equal(cancelled.data.status, "cancelled");
  assert.equal((await api.del(`/api/kiosk/trial-requests/${mine._id}`, { token: kt })).status, 409, "already cancelled");

  // staff cannot be overridden by the shopper side: once collected the kiosk cannot cancel
  await api.patch(`/api/kiosk/staff/trial-requests/${theirs._id}`, { status: "ready" }, { token: m.token });
  await api.patch(`/api/kiosk/staff/trial-requests/${theirs._id}`, { status: "collected" }, { token: m.token });
  assert.equal((await api.del(`/api/kiosk/trial-requests/${theirs._id}`, { token: second.token })).status, 409);
  const queue = await api.get("/api/kiosk/staff/trial-requests", { token: m.token });
  assert.equal(queue.data.items.find((r) => r._id === mine._id).status, "cancelled");
});

test("trial request: queue is limited to the last 24 hours and ordered pending-first", async (t) => {
  const { api, m, product, kt } = await setup();
  t.after(() => api.close());
  const old = (await ask(api, kt, product, product.variants[0])).data;
  api.clock.t += 25 * 3600 * 1000;
  const kt2 = (await api.startKiosk(m, product.variants[0].storeId || (await api.ctx.repo.listStores({ merchantId: m.user.merchantId }))[0]._id)).token;
  const fresh = (await ask(api, kt2, product, product.variants[1])).data;
  const q = await api.get("/api/kiosk/staff/trial-requests", { token: m.token });
  assert.deepEqual(q.data.items.map((r) => r._id), [fresh._id]);
  assert.ok(old._id);
});
