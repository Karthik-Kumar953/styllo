const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./harness");
const { shop } = require("./fixtures");

test("auth: register, login, me, duplicates and validation", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const c = await api.registerCustomer("Asha");
  assert.equal(c.user.role, "customer");
  assert.equal(c.token.split(".").length, 3);
  const me = await api.get("/api/auth/me", { token: c.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.email, c.email);
  assert.equal(me.data.user.passwordHash, undefined);

  const dup = await api.post("/api/auth/register", { name: "x", email: c.email.toUpperCase(), password: "correct horse 9", accountType: "customer" });
  assert.equal(dup.status, 409);
  assert.equal(dup.error.code, "email_taken");
  assert.equal((await api.post("/api/auth/register", { name: "x", email: "bad", password: "correct horse 9" })).status, 400);
  assert.equal((await api.post("/api/auth/register", { name: "x", email: "a@b.co", password: "short" })).status, 400);
  assert.equal((await api.post("/api/auth/register", { name: "x", email: "z@b.co", password: "correct horse 9", accountType: "merchant" })).status, 400);
  assert.equal((await api.post("/api/auth/register", { name: "x", email: "z@b.co", password: "correct horse 9", accountType: "admin" })).status, 400);

  const login = await api.post("/api/auth/login", { email: c.email, password: "correct horse 9" });
  assert.equal(login.status, 200);
  assert.equal((await api.get("/api/auth/me", { token: login.data.token })).status, 200);
  const bad = await api.post("/api/auth/login", { email: c.email, password: "wrong password" });
  assert.equal(bad.status, 401);
  assert.equal(bad.error.code, "invalid_credentials");
  assert.equal((await api.post("/api/auth/login", { email: "nobody@example.test", password: "whatever123" })).status, 401);

  const m = await api.registerMerchant("Acme");
  assert.equal(m.user.role, "merchant_owner");
  assert.ok(m.user.merchantId);
  assert.equal((await api.get("/api/auth/me", { token: m.token })).data.merchant.name, "Acme");
});

test("auth: tampered tokens, missing tokens and wrong roles are rejected", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const c = await api.registerCustomer();
  const m = await api.registerMerchant();
  assert.equal((await api.get("/api/auth/me")).status, 401);
  assert.equal((await api.get("/api/auth/me", { token: c.token.slice(0, -2) + "xx" })).status, 401);
  const [h, body, sig] = c.token.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), role: "admin" })).toString("base64url");
  assert.equal((await api.get("/api/auth/me", { token: `${h}.${forged}.${sig}` })).status, 401);
  assert.equal((await api.get("/api/merchant/profile", { token: c.token })).status, 403);
  assert.equal((await api.get("/api/merchant/profile")).status, 401);
  const res = { variantId: "a".repeat(24), storeId: "b".repeat(24), qty: 1, idempotencyKey: "abcdefgh1" };
  assert.equal((await api.post("/api/marketplace/reservations", res, { token: m.token })).status, 403);
});

test("auth: login attempts are rate limited per email and IP", async (t) => {
  const api = await startApp({ loginMax: 3 });
  t.after(() => api.close());
  const c = await api.registerCustomer();
  for (let i = 0; i < 3; i++) assert.equal((await api.post("/api/auth/login", { email: c.email, password: "nope nope nope" })).status, 401);
  const blocked = await api.post("/api/auth/login", { email: c.email, password: "correct horse 9" });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  const other = await api.registerCustomer();
  assert.equal((await api.post("/api/auth/login", { email: other.email, password: "correct horse 9" })).status, 200);
});

test("auth: failed logins are also capped per IP across emails and per email across IPs", async (t) => {
  const api = await startApp({ loginMax: 100, authOpts: { loginIpMax: 6, loginEmailMax: 4 } });
  t.after(() => api.close());
  const victim = await api.registerCustomer();
  // per email: four wrong guesses (here from one address, but the bucket is not keyed by IP) lock that account out
  for (let i = 0; i < 4; i++) assert.equal((await api.post("/api/auth/login", { email: victim.email, password: "nope nope nope" })).status, 401);
  const lockedEmail = await api.post("/api/auth/login", { email: victim.email, password: "correct horse 9" });
  assert.equal(lockedEmail.status, 429);
  assert.equal(lockedEmail.json.success, false);
  assert.equal(lockedEmail.json.error.code, "rate_limited");
  assert.ok(Number(lockedEmail.headers.get("retry-after")) > 0);
  // a forwarded-for header is not trusted (no TRUST_PROXY), so it cannot dodge the per-email bucket
  assert.equal((await api.post("/api/auth/login", { email: victim.email, password: "correct horse 9" }, { headers: { "X-Forwarded-For": "203.0.113.9" } })).status, 429);
  // per IP: two more failures against different emails use up the IP bucket; then even a different valid account is refused
  for (const n of ["a", "b"]) assert.equal((await api.post("/api/auth/login", { email: `${n}-nobody@example.test`, password: "nope nope nope" })).status, 401);
  const other = await api.registerCustomer();
  const lockedIp = await api.post("/api/auth/login", { email: other.email, password: "correct horse 9" });
  assert.equal(lockedIp.status, 429);
});

test("tenant isolation: merchant B cannot read or change merchant A's data", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const a = await shop(api, { name: "Shop A", units: 3 });
  const b = await api.registerMerchant("Shop B");
  const bStore = await api.makeStore(b.token);
  const pid = a.product._id;

  assert.equal((await api.get(`/api/merchant/products/${pid}`, { token: b.token })).status, 404);
  assert.equal((await api.put(`/api/merchant/products/${pid}`, { name: "hijack" }, { token: b.token })).status, 404);
  assert.equal((await api.del(`/api/merchant/products/${pid}`, { token: b.token })).status, 404);
  assert.equal((await api.put(`/api/merchant/stores/${a.store._id}`, { name: "hijack" }, { token: b.token })).status, 404);
  const adj = { variantId: a.variant._id, storeId: bStore._id, delta: 5, reason: "stock_in", idempotencyKey: api.key() };
  assert.equal((await api.post("/api/merchant/inventory/adjust", adj, { token: b.token })).status, 404);
  assert.equal((await api.get("/api/merchant/products", { token: b.token })).data.total, 0);
  assert.equal((await api.get("/api/merchant/inventory", { token: b.token })).data.length, 0);
  assert.equal((await api.get(`/api/merchant/products/${pid}`, { token: a.m.token })).data.name, "Test Shirt");

  const cust = await api.registerCustomer();
  const r = await api.post("/api/marketplace/reservations", { variantId: a.variant._id, storeId: a.store._id, qty: 1, idempotencyKey: api.key() }, { token: cust.token });
  assert.equal(r.status, 201);
  assert.equal((await api.patch(`/api/merchant/reservations/${r.data._id}`, { status: "cancelled" }, { token: b.token })).status, 404);
  assert.equal((await api.get("/api/merchant/reservations", { token: b.token })).data.total, 0);
  const created = await api.post("/api/merchant/products", { name: "Mine", merchantId: a.m.user.merchantId }, { token: b.token });
  assert.equal(created.data.merchantId, b.user.merchantId);
});

test("staff: owner manages staff, staff are tenant-scoped and cannot manage staff", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const a = await shop(api, { units: 0 });
  const add = await api.post("/api/merchant/staff", { name: "Ravi", email: "ravi@example.test", password: "staff pass 123" }, { token: a.m.token });
  assert.equal(add.status, 201);
  assert.equal(add.data.role, "merchant_staff");
  const login = await api.post("/api/auth/login", { email: "ravi@example.test", password: "staff pass 123" });
  const staffToken = login.data.token;
  assert.equal((await api.get("/api/merchant/products", { token: staffToken })).data.total, 1);
  assert.equal((await api.get("/api/merchant/staff", { token: staffToken })).status, 403);
  assert.equal((await api.post("/api/merchant/staff", { name: "X", email: "x@example.test", password: "staff pass 123" }, { token: staffToken })).status, 403);
  assert.equal((await api.del(`/api/merchant/products/${a.product._id}`, { token: staffToken })).status, 403);
  assert.equal((await api.get("/api/merchant/staff", { token: a.m.token })).data.length, 2);
  assert.equal((await api.del(`/api/merchant/staff/${add.data.id}`, { token: a.m.token })).status, 200);
  assert.equal((await api.get("/api/merchant/products", { token: staffToken })).status, 401);
  assert.equal((await api.post("/api/merchant/staff", { name: "Ravi", email: "ravi@example.test", password: "staff pass 123" }, { token: a.m.token })).status, 409);
});

test("products: CRUD, variants, duplicate SKU rejection, publish rules", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant();
  const p = await api.makeProduct(m.token, { sku: "abc-1" });
  assert.equal(p.variants[0].sku, "ABC-1");
  assert.equal(p.status, "draft");

  const dupSame = await api.post("/api/merchant/products", { name: "Other", variants: [{ sku: "ABC-1", size: "L", price: 100 }] }, { token: m.token });
  assert.equal(dupSame.status, 409);
  assert.equal(dupSame.error.code, "duplicate_sku");
  assert.equal((await api.get("/api/merchant/products", { token: m.token })).data.total, 1);
  const dupInBody = await api.post("/api/merchant/products", { name: "Other", variants: [{ sku: "Z1", price: 100 }, { sku: "z1", price: 100 }] }, { token: m.token });
  assert.equal(dupInBody.status, 409);
  const other = await api.registerMerchant("Other");
  assert.equal((await api.post("/api/merchant/products", { name: "Theirs", variants: [{ sku: "ABC-1", price: 100 }] }, { token: other.token })).status, 201);

  assert.equal((await api.post("/api/merchant/products", { name: "", variants: [] }, { token: m.token })).status, 400);
  assert.equal((await api.post("/api/merchant/products", { name: "Bad price", variants: [{ sku: "B1", price: 12.555 }] }, { token: m.token })).status, 400);
  assert.equal((await api.post("/api/merchant/products", { name: "No variants", status: "published" }, { token: m.token })).status, 422);

  const body = { name: "Renamed", colors: ["Navy", "navy"], status: "published", variants: [{ _id: p.variants[0]._id, price: 1500 }, { sku: "abc-2", size: "L", price: 1600 }] };
  const upd = await api.put(`/api/merchant/products/${p._id}`, body, { token: m.token });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.name, "Renamed");
  assert.deepEqual(upd.data.colors, ["navy"]);
  assert.equal(upd.data.variants.length, 2);
  assert.equal(upd.data.variants[0].price, 1500);
  assert.equal((await api.put(`/api/merchant/products/${p._id}`, { variants: [{ sku: "ABC-1", price: 50 }] }, { token: m.token })).status, 409);

  const listed = await api.get("/api/merchant/products?pageSize=1&page=2", { token: m.token });
  assert.equal(listed.data.page, 2);
  assert.equal(listed.data.pageSize, 1);
  assert.equal(listed.data.items.length, 0);
  assert.equal((await api.get("/api/merchant/products?q=renam", { token: m.token })).data.total, 1);

  assert.equal((await api.del(`/api/merchant/products/${p._id}/variants/${upd.data.variants[1]._id}`, { token: m.token })).status, 200);
  assert.equal((await api.del(`/api/merchant/products/${p._id}`, { token: m.token })).status, 200);
  assert.equal((await api.get(`/api/merchant/products/${p._id}`, { token: m.token })).status, 404);
  assert.equal((await api.get("/api/merchant/products/not-an-id", { token: m.token })).status, 404);
});

test("products: a variant or product with stock cannot be deleted", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, product, variant } = await shop(api, { units: 2 });
  const blocked = await api.del(`/api/merchant/products/${product._id}`, { token: m.token });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.error.code, "has_stock");
  await api.post("/api/merchant/inventory/adjust", { variantId: variant._id, storeId: store._id, delta: -2, reason: "stock_out", idempotencyKey: api.key() }, { token: m.token });
  assert.equal((await api.del(`/api/merchant/products/${product._id}`, { token: m.token })).status, 200);
});

test("CSV import validates rows, reports per-row errors, never duplicates SKUs; export neutralises formulas", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant();
  await api.makeStore(m.token, "Main Store");
  const csv = [
    "product_name,brand,category,colors,sku,size,color,price_inr,quantity,store",
    "Linen Shirt,Acme,shirt,white|blue,LS-1,M,white,1299.50,5,Main Store",
    "Linen Shirt,Acme,shirt,white|blue,LS-2,L,white,1299,0,",
    "Linen Shirt,Acme,shirt,,LS-1,XL,white,1299,,",
    "Kurta,,kurta,,K-1,M,red,abc,,",
    ",,kurta,,K-2,M,red,999,,",
    "Kurta,,kurta,,K-3,M,red,999,4,Nowhere",
    '"=HYPERLINK(""x"")",,kurta,,K-4,M,red,100,,',
  ].join("\r\n");
  const post = (raw) => api.call("POST", "/api/merchant/products/import", { token: m.token, raw, headers: { "Content-Type": "text/csv" } });
  const r = await post(csv);
  assert.equal(r.status, 200);
  assert.equal(r.data.totalRows, 7);
  assert.equal(r.data.imported, 3);
  assert.equal(r.data.productsCreated, 2);
  assert.equal(r.data.stockPosted, 1);
  assert.deepEqual(r.data.errors.map((e) => e.row).sort(), [4, 5, 6, 7]);
  assert.match(r.data.errors.find((e) => e.row === 4).errors.join(" "), /SKU LS-1 appears more than once/);
  assert.match(r.data.errors.find((e) => e.row === 5).errors.join(" "), /price_inr/);
  assert.equal((await api.get("/api/merchant/inventory", { token: m.token })).data.find((x) => x.sku === "LS-1").onHand, 5);

  const again = await post(csv);
  assert.equal(again.data.imported, 0);
  assert.equal(again.data.skipped.length, 3);
  assert.equal((await api.get("/api/merchant/products", { token: m.token })).data.total, 2);
  assert.equal((await api.get("/api/merchant/inventory", { token: m.token })).data.find((x) => x.sku === "LS-1").onHand, 5);

  const viaJson = await api.post("/api/merchant/products/import", { csv: "product_name,sku,price_inr\nPants,P-1,799" }, { token: m.token });
  assert.equal(viaJson.data.imported, 1);
  const noCols = await api.post("/api/merchant/products/import", { csv: "name,price\nx,1" }, { token: m.token });
  assert.equal(noCols.status, 422);
  assert.equal(noCols.error.code, "invalid_csv");

  const exp = await api.get("/api/merchant/products/export", { token: m.token });
  assert.equal(exp.status, 200);
  assert.match(exp.headers.get("content-type"), /text\/csv/);
  assert.match(exp.text, /^product_name,brand,category/);
  assert.match(exp.text, /LS-1/);
  assert.match(exp.text, /1299\.50/);
  assert.ok(!/^=HYPERLINK/m.test(exp.text), "formula cells must be neutralised");
});

test("inventory: adjustments never go negative and are idempotent", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, variant } = await shop(api, { units: 0 });
  const adjust = (delta, reason, key) => api.post("/api/merchant/inventory/adjust", { variantId: variant._id, storeId: store._id, delta, reason, idempotencyKey: key }, { token: m.token });

  const empty = await adjust(-1, "stock_out", "empty-out-01");
  assert.equal(empty.status, 409);
  assert.equal(empty.error.code, "insufficient_stock");
  const first = await adjust(5, "stock_in", "stockin-0001");
  assert.equal(first.status, 201);
  assert.equal(first.data.inventory.onHand, 5);
  const replay = await adjust(5, "stock_in", "stockin-0001");
  assert.equal(replay.status, 200);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.inventory.onHand, 5);
  assert.equal(replay.data.movement._id, first.data.movement._id);
  assert.equal((await adjust(7, "stock_in", "stockin-0001")).status, 409);

  assert.equal((await adjust(-6, "adjustment", "adjust-neg-01")).status, 409);
  assert.equal((await adjust(2, "stock_out", "outbound-pos1")).data.inventory.onHand, 3);
  assert.equal((await adjust(-3, "damaged", "damaged-0001")).data.inventory.onHand, 0);
  assert.equal((await adjust(-1, "damaged", "damaged-0002")).status, 409);
  assert.equal((await adjust(-1, "stock_in", "bad-sign-0001")).status, 400);
  assert.equal((await adjust(0, "adjustment", "zero-delta-01")).status, 400);
  const noKey = { variantId: variant._id, storeId: store._id, delta: 1, reason: "stock_in" };
  assert.equal((await api.post("/api/merchant/inventory/adjust", noKey, { token: m.token })).status, 400);

  const mv = await api.get("/api/merchant/inventory/movements", { token: m.token });
  assert.equal(mv.data.total, 3);
  assert.deepEqual(mv.data.items.map((x) => x.delta).sort((a, b) => a - b), [-3, -2, 5]);
  assert.ok(!mv.data.items.some((x) => x.idempotencyKey === "empty-out-01"));

  const results = await Promise.all(Array.from({ length: 8 }, () => adjust(10, "stock_in", "concurrent-key1")));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  assert.equal((await api.get("/api/merchant/inventory", { token: m.token })).data[0].onHand, 10);
});

test("inventory: lowStock filter and threshold", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const { m, store, variant } = await shop(api, { units: 2 });
  assert.equal((await api.get("/api/merchant/inventory?lowStock=1", { token: m.token })).data.length, 1);
  const set = await api.patch("/api/merchant/inventory", { variantId: variant._id, storeId: store._id, lowStockThreshold: 1 }, { token: m.token });
  assert.equal(set.data.lowStockThreshold, 1);
  assert.equal((await api.get("/api/merchant/inventory?lowStock=1", { token: m.token })).data.length, 0);
  assert.equal((await api.get(`/api/merchant/inventory?storeId=${store._id}`, { token: m.token })).data.length, 1);
});
