const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { startApp, SECRET } = require("./harness");
const { createKioskTokenService } = require("../kioskTokens");
const { KIOSK_TTL_SECONDS } = require("../constants");

async function world() {
  const api = await startApp();
  const a = await api.shop("Alpha", { sizes: ["S", "M"] });
  const b = await api.shop("Bravo");
  // a second store of merchant A, with its own exclusive product
  const a2 = await api.makeStore(a.m.token, "Second");
  const exclusive = await api.makeProduct(a.m.token, { name: "Alpha Second-Store Only" });
  await api.stock(a.m.token, exclusive.variants[0]._id, a2._id, 3);
  const kioskA = await api.startKiosk(a.m, a.store._id, "Door");
  return { api, a, b, a2, exclusive, kioskA, kt: kioskA.token };
}

test("kiosk token: starting requires a merchant account and an owned, active store", async (t) => {
  const { api, a, b } = await world();
  t.after(() => api.close());
  const customer = await api.registerCustomer();
  assert.equal((await api.post("/api/kiosk/staff/sessions", { storeId: a.store._id }, { token: customer.token })).status, 403);
  assert.equal((await api.post("/api/kiosk/staff/sessions", { storeId: a.store._id })).status, 401);
  // merchant B cannot start a kiosk on merchant A's store
  assert.equal((await api.post("/api/kiosk/staff/sessions", { storeId: a.store._id }, { token: b.m.token })).status, 404);
  assert.equal((await api.post("/api/kiosk/staff/sessions", { storeId: "nope" }, { token: a.m.token })).status, 400);
  assert.equal((await api.post("/api/kiosk/staff/sessions", {}, { token: a.m.token })).status, 400);
});

test("kiosk token: sees only its own store's published stock, never other stores or merchants", async (t) => {
  const { api, a, b, exclusive, kt } = await world();
  t.after(() => api.close());
  const cat = await api.get("/api/kiosk/catalog", { token: kt });
  assert.equal(cat.status, 200);
  const names = cat.data.items.map((p) => p.name);
  assert.deepEqual(names, ["Alpha Shirt"], "no Bravo product, no product stocked only at merchant A's other store");
  assert.ok(!names.includes("Bravo Shirt"));
  assert.ok(!cat.data.items.some((p) => p.productId === exclusive._id));
  for (const v of cat.data.items[0].variants) assert.equal(v.available, 5, "availability is this store's number");

  // asking for foreign ids explicitly still returns nothing
  const byIds = await api.get(`/api/kiosk/catalog?ids=${b.product._id},${exclusive._id}`, { token: kt });
  assert.equal(byIds.status, 200);
  assert.equal(byIds.data.total, 0);
});

test("kiosk token: lookup by SKU / URL is scoped to the kiosk store and merchant", async (t) => {
  const { api, a, b, exclusive, kt } = await world();
  t.after(() => api.close());
  const own = await api.get(`/api/kiosk/lookup?code=${encodeURIComponent(a.variant.sku.toLowerCase())}`, { token: kt });
  assert.equal(own.status, 200);
  assert.equal(own.data.matchedVariantId, a.variant._id);
  assert.equal(own.data.product.productId, a.product._id);

  const viaUrl = await api.get(`/api/kiosk/lookup?code=${encodeURIComponent(`https://example.test/shop/product/${a.product._id}?variant=${a.variant._id}`)}`, { token: kt });
  assert.equal(viaUrl.status, 200);
  assert.equal(viaUrl.data.matchedVariantId, a.variant._id);

  assert.equal((await api.get(`/api/kiosk/lookup?code=${encodeURIComponent(b.variant.sku)}`, { token: kt })).status, 404, "other merchant's SKU");
  assert.equal((await api.get(`/api/kiosk/lookup?code=${b.product._id}`, { token: kt })).status, 404, "bare id is not a code");
  assert.equal((await api.get(`/api/kiosk/lookup?code=${encodeURIComponent(`https://x.test/shop/product/${b.product._id}`)}`, { token: kt })).status, 404);
  assert.equal((await api.get(`/api/kiosk/lookup?code=${encodeURIComponent(exclusive.variants[0].sku)}`, { token: kt })).status, 404, "same merchant, different store");
  assert.equal((await api.get("/api/kiosk/lookup?code=%00%00", { token: kt })).status, 400);
  assert.equal((await api.get("/api/kiosk/lookup", { token: kt })).status, 400);
});

test("kiosk token: cannot be used on merchant, auth or staff endpoints", async (t) => {
  const { api, kt } = await world();
  t.after(() => api.close());
  for (const path of ["/api/merchant/products", "/api/merchant/reservations", "/api/merchant/inventory", "/api/merchant/stores", "/api/auth/me", "/api/kiosk/staff/trial-requests", "/api/kiosk/staff/sessions"]) {
    const r = await api.get(path, { token: kt });
    assert.equal(r.status, 401, path);
  }
  assert.equal((await api.post("/api/kiosk/staff/sessions", { storeId: "x" }, { token: kt })).status, 401);
});

test("kiosk token: user tokens are not accepted on kiosk-device endpoints", async (t) => {
  const { api, a } = await world();
  t.after(() => api.close());
  const customer = await api.registerCustomer();
  for (const tok of [a.m.token, customer.token]) {
    for (const path of ["/api/kiosk/context", "/api/kiosk/catalog", "/api/kiosk/trial-requests"]) {
      assert.equal((await api.get(path, { token: tok })).status, 401, path);
    }
  }
  assert.equal((await api.get("/api/kiosk/context")).status, 401);
});

test("kiosk token: forged, wrong-secret, wrong-store-claim and tampered tokens are rejected", async (t) => {
  const { api, a, b, kioskA, kt } = await world();
  t.after(() => api.close());
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 200);

  const real = createKioskTokenService({ secret: SECRET, now: () => api.clock.t });
  const wrongSecret = createKioskTokenService({ secret: "another-secret-".padEnd(48, "y"), now: () => api.clock.t });
  const forge = (svc, over = {}) => svc.issue({ kioskId: kioskA.kiosk._id, merchantId: a.m.user.merchantId, storeId: a.store._id, ttlSeconds: 600, ...over }).token;

  assert.equal((await api.get("/api/kiosk/context", { token: forge(wrongSecret) })).status, 401);
  // validly signed, but claims another store: the stored kiosk record disagrees
  assert.equal((await api.get("/api/kiosk/context", { token: forge(real, { storeId: b.store._id }) })).status, 401);
  assert.equal((await api.get("/api/kiosk/context", { token: forge(real, { merchantId: b.m.user.merchantId }) })).status, 401);
  assert.equal((await api.get("/api/kiosk/context", { token: forge(real, { kioskId: "f".repeat(24) }) })).status, 401);
  // a user-style token (v1.) built with the same secret is not a kiosk token
  const body = "v1." + Buffer.from(JSON.stringify({ sub: kioskA.kiosk._id, role: "merchant_owner", merchantId: a.m.user.merchantId, exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
  const userStyle = `${body}.${crypto.createHmac("sha256", SECRET).update(body).digest("base64url")}`;
  assert.equal((await api.get("/api/kiosk/context", { token: userStyle })).status, 401);
  // tampered payload
  const parts = kt.split(".");
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
  claims.storeId = b.store._id;
  const tampered = [parts[0], Buffer.from(JSON.stringify(claims)).toString("base64url"), parts[2]].join(".");
  assert.equal((await api.get("/api/kiosk/context", { token: tampered })).status, 401);
  assert.equal((await api.get("/api/kiosk/context", { token: "garbage" })).status, 401);
});

test("kiosk token: expires, can be ended by staff, and dies with its store, merchant or starter", async (t) => {
  const { api, a } = await world();
  t.after(() => api.close());

  const k1 = await api.startKiosk(a.m, a.store._id);
  api.clock.t += (KIOSK_TTL_SECONDS - 5) * 1000;
  assert.equal((await api.get("/api/kiosk/context", { token: k1.token })).status, 200);
  api.clock.t += 10 * 1000;
  assert.equal((await api.get("/api/kiosk/context", { token: k1.token })).status, 401, "expired");

  const k2 = await api.startKiosk(a.m, a.store._id);
  const list = await api.get("/api/kiosk/staff/sessions", { token: a.m.token });
  assert.ok(list.data.items.some((k) => k._id === k2.kiosk._id));
  assert.equal((await api.del(`/api/kiosk/staff/sessions/${k2.kiosk._id}`, { token: a.m.token })).status, 200);
  assert.equal((await api.get("/api/kiosk/context", { token: k2.token })).status, 401, "ended by staff");

  const k3 = await api.startKiosk(a.m, a.store._id);
  await api.ctx.repo.updateStore(a.store._id, a.m.user.merchantId, { active: false });
  assert.equal((await api.get("/api/kiosk/context", { token: k3.token })).status, 401, "store deactivated");
  await api.ctx.repo.updateStore(a.store._id, a.m.user.merchantId, { active: true });
  assert.equal((await api.get("/api/kiosk/context", { token: k3.token })).status, 200);
  await api.ctx.repo.updateUser(a.m.user.id, { active: false });
  assert.equal((await api.get("/api/kiosk/context", { token: k3.token })).status, 401, "starter deactivated");
});

test("kiosk token: a merchant cannot end or list another merchant's kiosks", async (t) => {
  const { api, b, kioskA, kt } = await world();
  t.after(() => api.close());
  assert.equal((await api.del(`/api/kiosk/staff/sessions/${kioskA.kiosk._id}`, { token: b.m.token })).status, 404);
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 200, "still running");
  const list = await api.get("/api/kiosk/staff/sessions", { token: b.m.token });
  assert.equal(list.data.total, 0);
});

test("kiosk token: ending itself needs the owner-provisioned staff PIN (no default), after which the token is dead", async (t) => {
  const { api, a, kt } = await world();
  t.after(() => api.close());
  // Nobody can end it by tapping: no PIN set means the device-side exit is refused, whatever is sent.
  for (const body of [{}, { pin: "123456" }, { pin: "000000" }]) {
    const r = await api.post("/api/kiosk/end", body, { token: kt });
    assert.notEqual(r.status, 200);
  }
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 200, "still running");
  assert.equal((await api.put("/api/kiosk/staff/exit-pin", { pin: "482915" }, { token: a.m.token })).status, 200);
  assert.equal((await api.post("/api/kiosk/end", { pin: "482915" }, { token: kt })).status, 200);
  assert.equal((await api.get("/api/kiosk/context", { token: kt })).status, 401);
});

test("kiosk catalog shows real availability, hides drafts and sold-out products", async (t) => {
  const { api, a } = await world();
  t.after(() => api.close());
  const draft = await api.makeProduct(a.m.token, { name: "Hidden Draft", status: "draft" });
  await api.stock(a.m.token, draft.variants[0]._id, a.store._id, 4);
  const soldOut = await api.makeProduct(a.m.token, { name: "Sold Out" });
  await api.stock(a.m.token, soldOut.variants[0]._id, a.store._id, 1);
  await api.post("/api/merchant/inventory/adjust", { variantId: soldOut.variants[0]._id, storeId: a.store._id, delta: -1, reason: "stock_out", idempotencyKey: "sold-out-key-1" }, { token: a.m.token });
  const k = await api.startKiosk(a.m, a.store._id);
  const cat = await api.get("/api/kiosk/catalog", { token: k.token });
  const names = cat.data.items.map((p) => p.name);
  assert.ok(names.includes("Alpha Shirt"));
  assert.ok(!names.includes("Hidden Draft"));
  assert.ok(!names.includes("Sold Out"));
  const q = await api.get("/api/kiosk/catalog?q=alpha", { token: k.token });
  assert.equal(q.data.total, 1);
  const refreshed = await api.get(`/api/kiosk/catalog?ids=${soldOut._id}`, { token: k.token });
  assert.equal(refreshed.data.items[0].inStock, false, "a shortlisted item that sold out is shown as out of stock");
});
