const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { startApp } = require("./harness");
const { verifySignature } = require("../webhooks");

const ORIGIN = "https://shop.example.test";

async function setup(opts) {
  const api = await startApp(opts);
  const m = await api.registerMerchant("Acme");
  const product = await api.makeProduct(m.token, { name: "Linen Shirt", sku: "ACME-1" });
  const sk = await api.makeKey(m.token, { type: "secret", name: "Server" });
  const pk = await api.makeKey(m.token, { type: "publishable", name: "Web", allowedOrigins: [ORIGIN] });
  return { api, m, product, sk, pk };
}

const asBrowser = (key, origin = ORIGIN) => ({ key, headers: { Origin: origin } });

test("management: owner creates keys, secret shown once, only owners may manage", async (t) => {
  const { api, m, sk, pk } = await setup();
  t.after(() => api.close());
  assert.match(sk.key, /^sk_test_/);
  assert.deepEqual(sk.scopes, ["catalog:read", "catalog:write", "tryon:create", "webhooks"]);
  assert.deepEqual(pk.scopes, ["catalog:read", "tryon:create"]);
  const listed = await api.get("/api/developer/keys", { token: m.token });
  assert.equal(listed.data.length, 2);
  assert.equal(listed.data.find((k) => k.type === "secret").key, undefined, "secret is not retrievable after creation");
  assert.equal(listed.data.find((k) => k.type === "publishable").key, pk.key);
  assert.equal(JSON.stringify(listed.data).includes("keyHash"), false);

  assert.equal((await api.get("/api/developer/keys")).status, 401);
  const customer = await api.post("/api/auth/register", { name: "C", email: "c@example.test", password: "correct horse 9", accountType: "customer" });
  assert.equal((await api.get("/api/developer/keys", { token: customer.data.token })).status, 403);

  const bad = await api.post("/api/developer/keys", { type: "publishable", name: "x", scopes: ["catalog:write"] }, { token: m.token });
  assert.equal(bad.status, 400);
  const wild = await api.post("/api/developer/keys", { type: "publishable", name: "x", allowedOrigins: ["https://*.example.com"] }, { token: m.token });
  assert.equal(wild.status, 400);
});

test("auth: missing, malformed, rotated and revoked keys are rejected", async (t) => {
  const { api, m, sk } = await setup();
  t.after(() => api.close());
  assert.equal((await api.get("/api/v1/products")).error.code, "invalid_api_key");
  assert.equal((await api.get("/api/v1/products", { key: "sk_test_nope" })).status, 401);
  assert.equal((await api.get("/api/v1/products", { key: m.token })).status, 401, "a user session token is not an API key");
  assert.equal((await api.get("/api/v1/products", { key: sk.key })).status, 200);

  const rotated = await api.post(`/api/developer/keys/${sk.id}/rotate`, {}, { token: m.token });
  assert.equal(rotated.status, 201);
  assert.equal((await api.get("/api/v1/products", { key: sk.key })).status, 401, "old key dead after rotate");
  assert.equal((await api.get("/api/v1/products", { key: rotated.data.key })).status, 200);
  assert.equal((await api.del(`/api/developer/keys/${rotated.data.id}`, { token: m.token })).status, 200);
  assert.equal((await api.get("/api/v1/products", { key: rotated.data.key })).status, 401, "revoked key rejected");
});

test("scopes: enforced per endpoint and key type", async (t) => {
  const { api, m, sk, pk } = await setup();
  t.after(() => api.close());
  const readOnly = await api.makeKey(m.token, { type: "secret", name: "Read only", scopes: ["catalog:read"] });
  const sync = { items: [{ sku: "X-1", name: "Tee", price: 499 }] };

  const denied = await api.post("/api/v1/catalog/sync", sync, { key: readOnly.key });
  assert.equal(denied.status, 403);
  assert.equal(denied.error.code, "insufficient_scope");
  assert.equal(denied.error.details.required, "catalog:write");
  assert.equal((await api.get("/api/v1/webhooks", { key: readOnly.key })).error.code, "insufficient_scope");
  assert.equal((await api.post("/api/v1/tryon-sessions", { productId: "ACME-1" }, { key: readOnly.key })).error.code, "insufficient_scope");

  const pkSync = await api.post("/api/v1/catalog/sync", sync, { key: pk.key });
  assert.equal(pkSync.status, 403);
  assert.equal(pkSync.error.code, "secret_key_required");
  assert.equal((await api.get("/api/v1/usage", { key: pk.key })).error.code, "secret_key_required");

  assert.equal((await api.post("/api/v1/catalog/sync", sync, { key: sk.key })).status, 200);
  const noRead = await api.makeKey(m.token, { type: "publishable", name: "Try only", scopes: ["tryon:create"] });
  assert.equal((await api.get("/api/v1/products", { key: noRead.key })).error.code, "insufficient_scope");
  // narrowing a key's scopes takes effect immediately
  await api.patch(`/api/developer/keys/${sk.id}`, { scopes: ["catalog:read"] }, { token: m.token });
  assert.equal((await api.post("/api/v1/catalog/sync", sync, { key: sk.key })).status, 403);
});

test("origins: publishable keys are limited to their allowlist; secret keys are refused in browsers", async (t) => {
  const { api, sk, pk } = await setup();
  t.after(() => api.close());
  assert.equal((await api.get("/api/v1/products", asBrowser(pk.key))).status, 200);
  const evil = await api.get("/api/v1/products", asBrowser(pk.key, "https://evil.example.test"));
  assert.equal(evil.status, 403);
  assert.equal(evil.error.code, "origin_not_allowed");
  assert.equal(evil.headers.get("access-control-allow-origin"), "*", "the error stays readable cross-origin");
  assert.equal((await api.get("/api/v1/products", asBrowser(pk.key, "https://shop.example.test.evil.test"))).status, 403, "no prefix matching");
  assert.equal((await api.get("/api/v1/products", asBrowser(pk.key, "http://shop.example.test"))).status, 403, "scheme must match");
  assert.equal((await api.get("/api/v1/products", asBrowser(pk.key, "https://app.styllo.test"))).status, 200, "first-party origins (portal, demo store) are allowed");
  assert.equal((await api.get("/api/v1/products", asBrowser(pk.key, "http://localhost:5173"))).status, 200, "local dev origins outside production");

  const inBrowser = await api.get("/api/v1/products", asBrowser(sk.key));
  assert.equal(inBrowser.status, 403);
  assert.equal(inBrowser.error.code, "secret_key_in_browser");
  assert.equal((await api.get("/api/v1/products", asBrowser(sk.key, "https://app.styllo.test"))).status, 200, "Styllo's own API tester may use a secret key");
  assert.equal((await api.get("/api/v1/products", { key: sk.key })).status, 200, "server-to-server has no Origin");
});

test("origins: with no allowlist, browser origins are rejected in production", async (t) => {
  const api = await startApp({ kitOpts: { production: true, localDevOrigins: false } });
  t.after(() => api.close());
  const m = await api.registerMerchant("Prod");
  const pk = await api.makeKey(m.token, { type: "publishable", name: "Web" });
  assert.equal((await api.get("/api/v1/products", asBrowser(pk.key))).status, 403);
  assert.equal((await api.get("/api/v1/products", asBrowser(pk.key, "http://localhost:5173"))).status, 403);
  await api.patch(`/api/developer/keys/${pk.id}`, { allowedOrigins: [ORIGIN] }, { token: m.token });
  assert.equal((await api.get("/api/v1/products", asBrowser(pk.key))).status, 200);
});

test("tenant isolation: a key only ever sees its own merchant's data", async (t) => {
  const { api, m, product, sk, pk } = await setup();
  t.after(() => api.close());
  const other = await api.registerMerchant("Rival");
  const theirs = await api.makeProduct(other.token, { name: "Rival Jacket", sku: "RIVAL-1" });
  const rivalSk = await api.makeKey(other.token, { type: "secret", name: "Rival" });
  const rivalPk = await api.makeKey(other.token, { type: "publishable", name: "Rival web", allowedOrigins: [ORIGIN] });

  const mine = await api.get("/api/v1/products", { key: sk.key });
  assert.deepEqual(mine.data.items.map((p) => p.name), ["Linen Shirt"]);
  assert.deepEqual((await api.get("/api/v1/products", { key: rivalSk.key })).data.items.map((p) => p.name), ["Rival Jacket"]);
  assert.equal((await api.get(`/api/v1/products/${theirs._id}`, { key: sk.key })).status, 404);
  assert.equal((await api.get(`/api/v1/variants/${theirs.variants[0]._id}`, { key: sk.key })).status, 404);
  assert.equal((await api.get("/api/v1/variants?sku=RIVAL-1", { key: sk.key })).data.total, 0);
  assert.equal((await api.get(`/api/v1/variants?productId=${theirs._id}`, { key: sk.key })).data.total, 0);
  assert.equal((await api.post("/api/v1/tryon-sessions", { productId: theirs._id }, asBrowser(pk.key))).status, 404);
  assert.equal((await api.post("/api/v1/tryon-sessions", { productId: "RIVAL-1" }, asBrowser(pk.key))).status, 404, "SKU lookup is merchant scoped too");
  assert.equal((await api.get(`/api/v1/products/${theirs._id}`, asBrowser(rivalPk.key))).status, 200);

  // sync never touches another merchant's SKUs
  const clash = await api.post("/api/v1/catalog/sync", { items: [{ sku: "RIVAL-1", name: "Mine", price: 1 }] }, { key: sk.key });
  assert.equal(clash.data.summary.created, 1, "the same SKU text is a different SKU per merchant");
  assert.equal((await api.get(`/api/v1/products/${theirs._id}`, { key: rivalSk.key })).data.name, "Rival Jacket");

  // management API: no cross-tenant key or webhook access
  const rivalKeys = await api.get("/api/developer/keys", { token: other.token });
  assert.ok(rivalKeys.data.every((k) => k.id !== sk.id));
  assert.equal((await api.del(`/api/developer/keys/${sk.id}`, { token: other.token })).status, 404);
  assert.equal((await api.post(`/api/developer/keys/${sk.id}/rotate`, {}, { token: other.token })).status, 404);
  assert.equal((await api.patch(`/api/developer/keys/${sk.id}`, { name: "hijack" }, { token: other.token })).status, 404);
  const ep = await api.post("/api/developer/webhooks", { url: "http://localhost:9/hook" }, { token: m.token });
  assert.equal((await api.del(`/api/developer/webhooks/${ep.data.id}`, { token: other.token })).status, 404);
  assert.equal((await api.get("/api/developer/webhooks", { token: other.token })).data.length, 0);
  assert.equal(product.merchantId, m.merchantId);
});

test("catalog read: drafts hidden from browser keys, availability is real, no embedded image data", async (t) => {
  const { api, m, sk, pk } = await setup();
  t.after(() => api.close());
  await api.makeProduct(m.token, { name: "Draft Coat", sku: "DRAFT-1", status: "draft" });
  const asPk = await api.get("/api/v1/products", asBrowser(pk.key));
  assert.deepEqual(asPk.data.items.map((p) => p.name), ["Linen Shirt"]);
  assert.equal((await api.get("/api/v1/products?status=all", asBrowser(pk.key))).data.total, 1, "status param is ignored for publishable keys");
  assert.equal((await api.get("/api/v1/products?status=all", { key: sk.key })).data.total, 2);
  assert.equal((await api.get("/api/v1/products?status=draft", { key: sk.key })).data.items[0].name, "Draft Coat");
  assert.equal((await api.get("/api/v1/products?status=nope", { key: sk.key })).status, 400);
  const v = asPk.data.items[0].variants[0];
  assert.equal(v.sku, "ACME-1");
  assert.equal(v.price, 1299);
  assert.equal(v.available, 0, "no stock recorded, so none is claimed");
  assert.equal((await api.get("/api/v1/variants?sku=acme-1", { key: sk.key })).data.items[0].id, v.id);
  assert.equal((await api.get(`/api/v1/variants/${v.id}`, asBrowser(pk.key))).data.sku, "ACME-1");
  assert.equal((await api.get("/api/v1/variants?sku=DRAFT-1", asBrowser(pk.key))).data.total, 0, "draft variants are hidden from publishable keys");
  assert.equal((await api.get("/api/v1/products/not-an-id", { key: sk.key })).status, 404);
});

test("catalog sync: idempotent upsert by SKU with per-row errors", async (t) => {
  const { api, sk, pk } = await setup();
  t.after(() => api.close());
  const batch = {
    items: [
      { sku: "tee-s", name: "Basic Tee", brand: "Acme", category: "Tshirt", size: "S", color: "Black", price: 499, images: ["https://img.example.test/tee.jpg"] },
      { sku: "TEE-M", name: "Basic Tee", brand: "Acme", size: "M", color: "black", price: 499 },
      { sku: "BAD PRICE", name: "Broken", price: 1 },
      { sku: "NOPE-1", name: "No price" },
      { sku: "TEE-S", name: "Dup in request", price: 1 },
      { name: "No sku", price: 10 },
    ],
  };
  const first = await api.post("/api/v1/catalog/sync", batch, { key: sk.key });
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.summary, { received: 6, created: 2, updated: 0, unchanged: 0, errors: 4 });
  const [a, b, bad, , dup, nosku] = first.data.results;
  assert.equal(a.status, "created");
  assert.equal(a.productId, b.productId, "same name and brand share one product with two variants");
  assert.notEqual(a.variantId, b.variantId);
  assert.equal(bad.status, "error");
  assert.equal(bad.error.code, "invalid_input");
  assert.equal(dup.error.code, "duplicate_sku_in_request");
  assert.equal(nosku.status, "error");

  const product = (await api.get(`/api/v1/products/${a.productId}`, asBrowser(pk.key))).data;
  assert.equal(product.status, "published");
  assert.equal(product.category, "tshirt");
  assert.deepEqual(product.variants.map((v) => v.sku), ["TEE-S", "TEE-M"]);

  const good = { items: batch.items.slice(0, 2) };
  const again = await api.post("/api/v1/catalog/sync", good, { key: sk.key });
  assert.deepEqual(again.data.summary, { received: 2, created: 0, updated: 0, unchanged: 2, errors: 0 }, "re-sending the same data changes nothing");
  assert.equal((await api.get("/api/v1/products?status=all", { key: sk.key })).data.total, 2, "no duplicate products");

  const changed = await api.post("/api/v1/catalog/sync", { items: [{ sku: "TEE-S", price: 549.5, color: "navy" }, { sku: "TEE-M", description: "Soft cotton" }] }, { key: sk.key });
  assert.deepEqual(changed.data.summary, { received: 2, created: 0, updated: 2, unchanged: 0, errors: 0 });
  const after = (await api.get(`/api/v1/products/${a.productId}`, { key: sk.key })).data;
  assert.equal(after.variants.find((v) => v.sku === "TEE-S").pricePaise, 54950);
  assert.equal(after.variants.find((v) => v.sku === "TEE-S").color, "navy");
  assert.equal(after.description, "Soft cotton");
  assert.equal((await api.post("/api/v1/catalog/sync", { items: [{ sku: "TEE-S", price: 549.5, color: "navy" }] }, { key: sk.key })).data.summary.unchanged, 1);

  assert.equal((await api.post("/api/v1/catalog/sync", { items: [] }, { key: sk.key })).status, 400);
  assert.equal((await api.post("/api/v1/catalog/sync", { items: Array(201).fill({ sku: "A", name: "n", price: 1 }) }, { key: sk.key })).status, 400);
  const dataImage = await api.post("/api/v1/catalog/sync", { items: [{ sku: "IMG-1", name: "Img", price: 1, images: ["data:image/png;base64,AAAA"] }] }, { key: sk.key });
  assert.equal(dataImage.data.results[0].status, "error", "embedded image data is not accepted over the API");
});

test("catalog sync: Idempotency-Key replays the stored result and rejects a changed body", async (t) => {
  const { api, sk } = await setup();
  t.after(() => api.close());
  const body = { items: [{ sku: "IDEM-1", name: "Idem Tee", price: 100 }] };
  const h = { "Idempotency-Key": "sync-2026-03-01" };
  const one = await api.post("/api/v1/catalog/sync", body, { key: sk.key, headers: h });
  assert.equal(one.data.summary.created, 1);
  assert.equal(one.headers.get("idempotent-replay"), null);
  const two = await api.post("/api/v1/catalog/sync", body, { key: sk.key, headers: h });
  assert.equal(two.headers.get("idempotent-replay"), "true");
  assert.deepEqual(two.data, one.data, "the original result is replayed");
  const conflict = await api.post("/api/v1/catalog/sync", { items: [{ sku: "IDEM-2", name: "Other", price: 5 }] }, { key: sk.key, headers: h });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.error.code, "idempotency_key_reuse");
  assert.equal((await api.post("/api/v1/catalog/sync", body, { key: sk.key, headers: { "Idempotency-Key": "bad key!" } })).status, 400);
});

test("try-on sessions: product context only, short-lived, origin required for browser keys", async (t) => {
  const { api, product, sk, pk } = await setup();
  t.after(() => api.close());
  const variantId = product.variants[0]._id;
  const post = (body) => api.post("/api/v1/tryon-sessions", body, asBrowser(pk.key));

  const noOrigin = await api.post("/api/v1/tryon-sessions", { productId: product._id }, { key: pk.key });
  assert.equal(noOrigin.error.code, "origin_required");

  const s = await post({ productId: product._id, variantId });
  assert.equal(s.status, 201);
  assert.match(s.data.sessionId, /^ts_[A-Za-z0-9_-]{32}$/);
  assert.equal(s.data.expiresInSec, 900);
  assert.equal(s.data.mirrorPath, `/mirror?session=${encodeURIComponent(s.data.sessionId)}`);
  assert.equal(s.data.product.name, "Linen Shirt");
  assert.equal(s.data.product.size, "M");
  assert.equal(s.data.product.source, "catalog");
  assert.equal(s.data._event, undefined, "the internal webhook payload is not leaked");

  // Body fields that look like customer images are never read, stored or returned.
  const sneaky = await post({ productId: product._id, customerImage: "data:image/png;base64,AAAA", person: "data:image/png;base64,AAAA" });
  assert.equal(sneaky.status, 201);
  const stored = await api.kit.store.getSession(sneaky.data.sessionId);
  assert.equal(JSON.stringify(stored).includes("base64"), false, "nothing image-like is stored");
  assert.equal(JSON.stringify(sneaky.data).includes("base64"), false);
  const ctxRes = await api.get(`/api/v1/tryon-sessions/${sneaky.data.sessionId}/context`);
  assert.equal(JSON.stringify(ctxRes.data).includes("base64"), false);

  assert.equal((await post({ productId: "ACME-1" })).data.product.productId, product._id, "a SKU resolves to the catalog product");
  assert.equal((await post({ productId: product._id, variantId: "a".repeat(24) })).status, 404);
  assert.equal((await post({ productId: "a".repeat(24) })).status, 404);
  assert.equal((await post({})).status, 400);

  const ext = await post({ productId: "DEMO-TEE-1", product: { name: "Demo Tee", imageUrl: "https://img.example.test/t.jpg", category: "Tshirt" } });
  assert.equal(ext.status, 201);
  assert.equal(ext.data.product.source, "external");
  assert.equal(ext.data.product.category, "tshirt");
  assert.equal((await post({ productId: "DEMO-TEE-1", product: { name: "x", imageUrl: "javascript:alert(1)" } })).status, 400);
  assert.equal((await post({ productId: "unknown-sku" })).status, 404);

  const server = await api.post("/api/v1/tryon-sessions", { productId: product._id }, { key: sk.key });
  assert.equal(server.status, 201, "secret keys can create sessions server-side without an Origin");
});

test("try-on sessions: expire, and the public context endpoint then reports 410", async (t) => {
  const { api, product, pk } = await setup({ kitOpts: { tryonTtlSec: 120 } });
  t.after(() => api.close());
  const s = await api.post("/api/v1/tryon-sessions", { productId: product._id }, asBrowser(pk.key));
  assert.equal(s.data.expiresInSec, 120);
  const first = await api.get(`/api/v1/tryon-sessions/${s.data.sessionId}/context`);
  assert.equal(first.status, 200);
  assert.equal(first.data.merchantName, "Acme");
  assert.equal(first.data.product.name, "Linen Shirt");
  api.clock.t += 119_000;
  assert.equal((await api.get(`/api/v1/tryon-sessions/${s.data.sessionId}/context`)).status, 200);
  api.clock.t += 2_000;
  const gone = await api.get(`/api/v1/tryon-sessions/${s.data.sessionId}/context`);
  assert.equal(gone.status, 410);
  assert.equal(gone.error.code, "session_expired");
  assert.equal((await api.get("/api/v1/tryon-sessions/ts_doesnotexistdoesnotexist1/context")).status, 404);
  assert.equal((await api.get("/api/v1/tryon-sessions/garbage/context")).status, 404);
});

test("rate limiting: per-key token bucket with headers, independent between keys", async (t) => {
  const { api, m, sk } = await setup();
  t.after(() => api.close());
  const slow = await api.makeKey(m.token, { type: "secret", name: "Slow", rateLimitPerMin: 3 });
  const r1 = await api.get("/api/v1/me", { key: slow.key });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get("x-ratelimit-limit"), "3");
  assert.equal(r1.headers.get("x-ratelimit-remaining"), "2");
  await api.get("/api/v1/me", { key: slow.key });
  await api.get("/api/v1/me", { key: slow.key });
  const limited = await api.get("/api/v1/me", { key: slow.key });
  assert.equal(limited.status, 429);
  assert.equal(limited.error.code, "rate_limited");
  assert.equal(limited.headers.get("retry-after"), "20");
  assert.equal((await api.get("/api/v1/me", { key: sk.key })).status, 200, "another key is unaffected");
  api.clock.t += 20_000;
  assert.equal((await api.get("/api/v1/me", { key: slow.key })).status, 200, "tokens refill over time");
});

test("usage: counters per day, route and outcome, scoped to the merchant", async (t) => {
  const { api, m, sk } = await setup();
  t.after(() => api.close());
  const other = await api.registerMerchant("Other");
  const osk = await api.makeKey(other.token, { type: "secret", name: "o" });
  await api.get("/api/v1/products", { key: sk.key });
  await api.get("/api/v1/products", { key: sk.key });
  await api.get("/api/v1/products/zzz", { key: sk.key });
  await api.get("/api/v1/products", { key: osk.key });
  await api.get("/api/v1/products", { key: "sk_test_invalid" }); // unauthenticated: counted against nobody
  await new Promise((r) => setTimeout(r, 30));
  const u = await api.get("/api/developer/usage?days=3", { token: m.token });
  assert.equal(u.status, 200);
  assert.equal(u.data.totals.total, 3);
  assert.equal(u.data.totals.ok, 2);
  assert.equal(u.data.totals.clientError, 1);
  assert.equal(u.data.byDay.length, 3);
  assert.equal(u.data.byDay.at(-1).total, 3);
  assert.deepEqual(u.data.byRoute.map((r) => [r.route, r.total]), [["GET /products", 2], ["GET /products/:id", 1]]);
  assert.equal(u.data.byKey[0].keyId, sk.id);
  const viaApi = await api.get("/api/v1/usage", { key: sk.key });
  assert.equal(viaApi.status, 200);
  assert.ok(viaApi.data.totals.total >= 3);
});

test("CORS: preflight is answered without credentials and responses carry the headers", async (t) => {
  const { api } = await setup();
  t.after(() => api.close());
  const res = await fetch(`${api.base}/api/v1/tryon-sessions`, { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type" } });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  assert.match(res.headers.get("access-control-allow-headers"), /Authorization/);
  assert.match(res.headers.get("access-control-allow-methods"), /POST/);
  const plain = await api.get("/api/v1/me");
  assert.equal(plain.headers.get("access-control-allow-origin"), "*");
  assert.equal(plain.headers.get("styllo-api-version"), "v1");
  assert.equal(plain.headers.get("cache-control"), "no-store");
});

/** A tiny HTTP receiver for webhook deliveries. */
async function receiver(statuses = []) {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push({ headers: req.headers, body });
      res.statusCode = statuses.shift() ?? 200;
      res.end("ok");
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { got, url: `http://127.0.0.1:${server.address().port}/hook`, close: () => new Promise((r) => server.close(r)) };
}

const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("timed out waiting for condition");
};

test("webhooks end to end: events are signed, logged and filtered; test events work", async (t) => {
  const { api, m, product, sk, pk } = await setup();
  const rx = await receiver();
  t.after(async () => {
    await api.close();
    await rx.close();
  });
  const ep = await api.post("/api/developer/webhooks", { url: rx.url, events: ["catalog.synced", "tryon.session_created", "webhook.test"], description: "Primary" }, { token: m.token });
  assert.equal(ep.status, 201);
  assert.match(ep.data.secret, /^whsec_/);
  assert.equal((await api.get("/api/developer/webhooks", { token: m.token })).data[0].secret, undefined, "the signing secret is shown once");
  assert.equal((await api.post("/api/developer/webhooks", { url: "ftp://x" }, { token: m.token })).status, 400);
  assert.equal((await api.post("/api/developer/webhooks", { url: rx.url, events: ["nope"] }, { token: m.token })).status, 400);

  await api.post("/api/v1/catalog/sync", { items: [{ sku: "WH-1", name: "Hook Tee", price: 10 }] }, { key: sk.key });
  await api.post("/api/v1/tryon-sessions", { productId: product._id }, asBrowser(pk.key));
  await api.post("/api/v1/catalog/sync", { items: [{ sku: "WH-1", name: "Hook Tee", price: 10 }] }, { key: sk.key }); // unchanged, so no event
  await until(() => rx.got.length >= 2);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(rx.got.length, 2);

  for (const d of rx.got) {
    const h = d.headers;
    const v = verifySignature({ secret: ep.data.secret, body: d.body, timestamp: h["styllo-timestamp"], signature: h["styllo-signature"], nowMs: api.clock.t });
    assert.equal(v.valid, true);
    assert.equal(JSON.parse(d.body).id, h["styllo-event-id"]);
    assert.equal(h["content-type"], "application/json");
  }
  assert.deepEqual(rx.got.map((d) => JSON.parse(d.body).type).sort(), ["catalog.synced", "tryon.session_created"]);
  const synced = JSON.parse(rx.got.find((d) => d.headers["styllo-event-type"] === "catalog.synced").body);
  assert.equal(synced.data.created, 1);
  const sess = JSON.parse(rx.got.find((d) => d.headers["styllo-event-type"] === "tryon.session_created").body);
  assert.equal(sess.data.productId, product._id);
  assert.equal(JSON.stringify(sess).includes("ts_"), false, "session ids are not sent to webhooks");

  const log = await api.get("/api/developer/deliveries", { token: m.token });
  assert.equal(log.data.total, 2);
  assert.ok(log.data.items.every((d) => d.status === "delivered" && d.attemptCount === 1 && d.log[0].ok));
  assert.equal((await api.get("/api/developer/deliveries?status=failed", { token: m.token })).data.total, 0);

  const test1 = await api.post(`/api/developer/webhooks/${ep.data.id}/test`, {}, { token: m.token });
  assert.equal(test1.status, 202);
  await until(() => rx.got.length >= 3);

  const rotatedSecret = await api.post(`/api/developer/webhooks/${ep.data.id}/rotate-secret`, {}, { token: m.token });
  assert.notEqual(rotatedSecret.data.secret, ep.data.secret);
  await api.patch(`/api/developer/webhooks/${ep.data.id}`, { status: "disabled" }, { token: m.token });
  await api.post("/api/v1/tryon-sessions", { productId: product._id }, asBrowser(pk.key));
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(rx.got.length, 3, "disabled endpoints receive nothing");
});

test("webhooks: a failing endpoint is retried on a backoff and the delivery log shows each attempt", async (t) => {
  const timers = [];
  const setTimer = (fn, ms) => {
    timers.push({ fn, ms });
    return timers.length;
  };
  const { api, m, sk } = await setup({ kitOpts: { dispatcher: { setTimer, clearTimer() {} } } });
  const rx = await receiver([500, 200]);
  t.after(async () => {
    await api.close();
    await rx.close();
  });
  await api.post("/api/developer/webhooks", { url: rx.url }, { token: m.token });
  await api.post("/api/v1/catalog/sync", { items: [{ sku: "RT-1", name: "Retry Tee", price: 10 }] }, { key: sk.key });
  await until(() => timers.length >= 1);
  assert.equal(timers[0].ms, 0);
  timers.shift().fn(); // first attempt
  const failed = await until(async () => {
    const l = await api.get("/api/developer/deliveries", { token: m.token });
    return l.data.items[0].attemptCount === 1 ? l.data.items[0] : null;
  });
  assert.equal(failed.status, "pending");
  assert.equal(failed.lastStatus, 500);
  await until(() => timers.length >= 1);
  assert.equal(timers[0].ms, 10_000, "retry scheduled 10s out");
  timers.shift().fn();
  const done = await until(async () => {
    const l = await api.get("/api/developer/deliveries", { token: m.token });
    return l.data.items[0].status === "delivered" ? l.data.items[0] : null;
  });
  assert.equal(done.attemptCount, 2);
  assert.deepEqual(done.log.map((e) => e.status), [500, 200]);
  assert.equal(rx.got.length, 2);
  assert.equal(rx.got[1].headers["styllo-delivery-attempt"], "2");
});

test("webhooks via the public API need a secret key with the webhooks scope", async (t) => {
  const { api, m, sk, pk } = await setup();
  t.after(() => api.close());
  const created = await api.post("/api/v1/webhooks", { url: "http://localhost:4010/in", events: ["catalog.synced"] }, { key: sk.key });
  assert.equal(created.status, 201);
  assert.equal((await api.get("/api/v1/webhooks", { key: sk.key })).data.length, 1);
  assert.equal((await api.get("/api/v1/webhooks", { key: pk.key })).status, 403);
  assert.equal((await api.del(`/api/v1/webhooks/${created.data.id}`, { key: sk.key })).status, 200);
  assert.equal((await api.get("/api/developer/webhooks", { token: m.token })).data.length, 0);
});

test("webhooks ssrf: with the local-testing opt-in off (default) private and mapped-IPv6 endpoints are rejected over both APIs", async (t) => {
  const { api, m, sk } = await setup({ kitOpts: { allowPrivateWebhooks: false } });
  t.after(() => api.close());
  for (const url of ["https://[::ffff:127.0.0.1]/x", "https://[::ffff:7f00:1]/x", "http://localhost:4010/in", "https://169.254.169.254/latest", "https://[64:ff9b::a00:1]/x"]) {
    assert.equal((await api.post("/api/developer/webhooks", { url }, { token: m.token })).status, 400, `management: ${url}`);
    assert.equal((await api.post("/api/v1/webhooks", { url }, { key: sk.key })).status, 400, `public: ${url}`);
  }
  const ok = await api.post("/api/developer/webhooks", { url: "https://hooks.example.com/in" }, { token: m.token });
  assert.equal(ok.status, 201);
  const patch = await api.patch(`/api/developer/webhooks/${ok.data.id}`, { url: "https://[::ffff:127.0.0.1]/x" }, { token: m.token });
  assert.equal(patch.status, 400, "updating to a private target is refused too");
});
