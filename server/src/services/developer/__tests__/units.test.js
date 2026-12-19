const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKey, hashKey, verifyKey, keyType, normalizeOrigin, normalizeOrigins, normalizeScopes, createKeyService, isUsable } = require("../keys");
const { createTokenBucketLimiter } = require("../rateLimiter");
const { createMemoryStore } = require("../store/memoryStore");
const { signPayload, verifySignature, signatureHeaders, backoffMs, validateEndpointUrl, createDispatcher, isPrivateIp, assertPublicTarget, resolvePublicTarget, pinnedRequest, DEFAULT_MAX_ATTEMPTS } = require("../webhooks");

const PEPPER = "pepper-".padEnd(40, "p");

test("keys: format, hashing and verification", () => {
  const sk = generateKey("secret");
  const pk = generateKey("publishable");
  assert.match(sk, /^sk_test_[A-Za-z0-9_-]{32}$/);
  assert.match(pk, /^pk_test_[A-Za-z0-9_-]{32}$/);
  assert.equal(keyType(sk), "secret");
  assert.equal(keyType(pk), "publishable");
  assert.equal(keyType("Bearer nope"), null);
  assert.notEqual(generateKey("secret"), sk);
  const h = hashKey(sk, PEPPER);
  assert.match(h, /^[a-f0-9]{64}$/);
  assert.equal(h, hashKey(sk, PEPPER), "deterministic so lookups work");
  assert.notEqual(h, hashKey(sk, "another-pepper-".padEnd(40, "q")), "pepper changes the hash");
  assert.ok(!h.includes(sk.slice(8)), "hash does not contain the key");
  assert.equal(verifyKey(sk, h, PEPPER), true);
  assert.equal(verifyKey(sk + "x", h, PEPPER), false);
  assert.equal(verifyKey(pk, h, PEPPER), false);
  assert.equal(verifyKey(undefined, h, PEPPER), false);
  assert.equal(verifyKey(sk, "zz", PEPPER), false);
});

test("keys: service stores only the hash for secret keys, shows plaintext once, rotates and revokes", async () => {
  let t = 1_000_000;
  const store = createMemoryStore();
  const svc = createKeyService({ store, pepper: PEPPER, now: () => t });
  const merchant = "a".repeat(24);
  const { key, record } = await svc.create(merchant, { type: "secret", name: "Server" });
  assert.equal(record.key, key, "plaintext returned at creation");
  const stored = await store.getKey(record.id);
  assert.equal(JSON.stringify(stored).includes(key), false, "plaintext secret never persisted");
  assert.equal(stored.keyHash, hashKey(key, PEPPER));
  assert.equal((await svc.list(merchant))[0].key, undefined, "secret key is not listed again");
  assert.equal((await svc.authenticate(key)).merchantId, merchant);
  assert.equal(await svc.authenticate(key.slice(0, -1) + (key.endsWith("A") ? "B" : "A")), null);
  assert.equal(await svc.authenticate("sk_test_unknown"), null);

  const rotated = await svc.rotate(merchant, record.id, { graceSeconds: 60 });
  assert.notEqual(rotated.key, key);
  assert.ok(await svc.authenticate(key), "old key works during the grace window");
  assert.ok(await svc.authenticate(rotated.key));
  t += 61_000;
  assert.equal(await svc.authenticate(key), null, "old key stops after grace");
  await svc.revoke(merchant, rotated.record.id);
  assert.equal(await svc.authenticate(rotated.key), null, "revoked key is rejected");
  await assert.rejects(() => svc.rotate(merchant, rotated.record.id), /revoked/);
  assert.equal(isUsable({ status: "revoked" }, t), false);

  const pk = await svc.create(merchant, { type: "publishable", name: "Web" });
  assert.equal((await svc.list(merchant)).find((k) => k.id === pk.record.id).key, pk.key, "publishable key stays visible");
  await assert.rejects(() => svc.create("b".repeat(24), { type: "publishable", name: "x", scopes: ["catalog:write"] }), /cannot hold/);
  await assert.rejects(() => svc.create(merchant, { type: "secret", name: "x", scopes: ["bogus"] }), /Unknown scope/);
  await assert.rejects(() => svc.update("b".repeat(24), pk.record.id, { name: "hijack" }), /not found/);
});

test("keys: origin and scope normalization", () => {
  assert.equal(normalizeOrigin(" https://Shop.Example.com:8443 "), "https://shop.example.com:8443");
  assert.deepEqual(normalizeOrigins(["https://a.test", "https://a.test"]), ["https://a.test"]);
  for (const bad of ["*", "https://*.example.com", "ftp://a.test", "https://a.test/path", "not a url", "https://u:p@a.test"]) {
    assert.throws(() => normalizeOrigin(bad), undefined, bad);
  }
  assert.deepEqual(normalizeScopes("secret", ["catalog:read", "catalog:read"]), ["catalog:read"]);
  assert.throws(() => normalizeScopes("publishable", ["webhooks"]));
  assert.throws(() => normalizeScopes("secret", []));
});

test("rate limiter: token bucket burst, refill and per-key isolation", () => {
  let t = 0;
  const lim = createTokenBucketLimiter({ now: () => t });
  for (let i = 0; i < 3; i += 1) assert.equal(lim.take("a", 3).allowed, true);
  const blocked = lim.take("a", 3);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.retryAfterSec, 20, "3/min = one token per 20s");
  assert.equal(lim.take("b", 3).allowed, true, "other keys are independent");
  t += 20_000;
  assert.equal(lim.take("a", 3).allowed, true, "one token refilled");
  assert.equal(lim.take("a", 3).allowed, false);
  t += 10 * 60_000;
  assert.equal(lim.take("a", 3).remaining, 2, "refill is capped at capacity");
  lim.take("c", 3);
  t += 11 * 60_000;
  lim.take("zzz", 3);
  assert.ok(lim.size() <= 2, "idle buckets are swept");
});

test("webhook signature: valid, tampered, wrong secret and replay window", () => {
  const secret = "whsec_test";
  const body = JSON.stringify({ id: "evt_1", type: "catalog.synced" });
  const now = 1_800_000_000_000;
  const ts = Math.floor(now / 1000);
  const sig = `v1=${signPayload(secret, ts, body)}`;
  assert.deepEqual(verifySignature({ secret, body, timestamp: ts, signature: sig, nowMs: now }), { valid: true });
  assert.equal(verifySignature({ secret, body: body + " ", timestamp: ts, signature: sig, nowMs: now }).reason, "signature_mismatch");
  assert.equal(verifySignature({ secret: "other", body, timestamp: ts, signature: sig, nowMs: now }).valid, false);
  assert.equal(verifySignature({ secret, body, timestamp: ts + 1, signature: sig, nowMs: now }).valid, false, "timestamp is covered by the signature");
  // replay: a perfectly valid old delivery is rejected once outside the window
  assert.equal(verifySignature({ secret, body, timestamp: ts, signature: sig, nowMs: now + 299_000 }).valid, true);
  assert.equal(verifySignature({ secret, body, timestamp: ts, signature: sig, nowMs: now + 301_000 }).reason, "timestamp_outside_tolerance");
  assert.equal(verifySignature({ secret, body, timestamp: ts, signature: sig, nowMs: now - 301_000 }).reason, "timestamp_outside_tolerance");
  assert.equal(verifySignature({ secret, body, timestamp: "abc", signature: sig, nowMs: now }).reason, "malformed");
  const multi = `v1=${"0".repeat(64)}, ${sig}`;
  assert.equal(verifySignature({ secret, body, timestamp: ts, signature: multi, nowMs: now }).valid, true, "any listed signature may match");
  const headers = signatureHeaders({ secret, body, timestampSec: ts, eventId: "evt_1", type: "catalog.synced", attempt: 2 });
  assert.equal(headers["Styllo-Timestamp"], String(ts));
  assert.equal(headers["Styllo-Signature"], sig);
  assert.equal(headers["Styllo-Delivery-Attempt"], "2");
});

test("webhook retry schedule doubles from 10s and is capped", () => {
  assert.deepEqual([1, 2, 3, 4, 5].map(backoffMs), [10_000, 20_000, 40_000, 80_000, 160_000]);
  assert.equal(backoffMs(30), 3_600_000);
  assert.equal(DEFAULT_MAX_ATTEMPTS, 6);
});

test("webhook endpoint urls: https in production, no private targets", async () => {
  assert.equal(validateEndpointUrl("https://hooks.example.com/x#frag", { production: true }), "https://hooks.example.com/x");
  for (const bad of ["http://hooks.example.com", "https://localhost/x", "https://127.0.0.1/x", "https://10.0.0.5/x", "https://169.254.169.254/latest", "https://[::1]/x", "https://svc.internal/x", "https://u:p@hooks.example.com", "javascript:alert(1)", "nope"]) {
    assert.throws(() => validateEndpointUrl(bad, { production: true }), undefined, bad);
  }
  assert.equal(validateEndpointUrl("http://localhost:4000/hook", { allowPrivate: true }), "http://localhost:4000/hook");
  assert.throws(() => validateEndpointUrl("http://localhost:4000/hook"), undefined, "private targets are refused by default, even outside production");
  assert.throws(() => validateEndpointUrl("http://example.com/hook", { allowPrivate: true }));
  assert.equal(isPrivateIp("192.168.1.2"), true);
  assert.equal(isPrivateIp("8.8.8.8"), false);
  assert.equal(isPrivateIp("::ffff:10.0.0.1"), true);
  await assert.rejects(() => assertPublicTarget("https://rebind.example.com/x", async () => [{ address: "10.1.1.1" }]), /private/);
  await assertPublicTarget("https://ok.example.com/x", async () => [{ address: "93.184.216.34" }]);
});

function dispatcherHarness({ responses }) {
  let t = Date.parse("2026-03-01T10:00:00Z");
  const store = createMemoryStore();
  const timers = [];
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, t });
    const r = responses.shift();
    if (r instanceof Error) throw r;
    return { status: r, body: null };
  };
  const d = createDispatcher({
    store,
    fetchImpl,
    now: () => t,
    setTimer: (fn, ms) => {
      const h = { fn, ms };
      timers.push(h);
      return h;
    },
    clearTimer: () => {},
    lookup: async () => [{ address: "93.184.216.34", family: 4 }], // public, so no real DNS in tests
    log: { error() {} },
  });
  const merchantId = "c".repeat(24);
  const advance = async () => {
    const h = timers.shift();
    t += h.ms;
    await d.attempt(h.fn.deliveryId || null);
  };
  return { d, store, timers, calls, merchantId, setNow: (v) => (t = v), now: () => t, advance };
}

test("dispatcher: retries with exponential backoff, signs every attempt freshly, then succeeds", async () => {
  const h = dispatcherHarness({ responses: [500, new Error("ECONNRESET"), 204] });
  const ep = await h.store.insertEndpoint({ merchantId: h.merchantId, url: "https://hooks.example.test/in", events: ["catalog.synced"], secret: "whsec_abc", status: "active" });
  const { deliveries } = await h.d.enqueue(h.merchantId, "catalog.synced", { created: 1 });
  assert.equal(deliveries.length, 1);
  const id = deliveries[0]._id;
  assert.deepEqual(h.timers.map((x) => x.ms), [0]);
  h.timers.length = 0;

  let d = await h.d.attempt(id);
  assert.equal(d.status, "pending");
  assert.equal(d.attemptCount, 1);
  assert.equal(d.lastError, "HTTP 500");
  assert.equal(h.timers.at(-1).ms, 10_000, "first retry after 10s");
  h.setNow(h.now() + 10_000);
  d = await h.d.attempt(id);
  assert.equal(d.attemptCount, 2);
  assert.match(d.lastError, /ECONNRESET/);
  assert.equal(h.timers.at(-1).ms, 20_000, "second retry after 20s");
  h.setNow(h.now() + 20_000);
  d = await h.d.attempt(id);
  assert.equal(d.status, "delivered");
  assert.equal(d.log.length, 3);
  assert.deepEqual(d.log.map((e) => e.ok), [false, false, true]);

  // Every attempt carries a fresh timestamp and a signature that verifies.
  const stamps = h.calls.map((c) => c.init.headers["Styllo-Timestamp"]);
  assert.equal(new Set(stamps).size, 3);
  for (const c of h.calls) {
    const v = verifySignature({ secret: ep.secret, body: c.init.body, timestamp: c.init.headers["Styllo-Timestamp"], signature: c.init.headers["Styllo-Signature"], nowMs: c.t });
    assert.equal(v.valid, true);
    assert.equal(c.init.redirect, "manual");
  }
  assert.equal(JSON.parse(h.calls[0].init.body).id, h.calls[0].init.headers["Styllo-Event-Id"]);
  assert.equal(await h.d.attempt(id).then((x) => x.attemptCount), 3, "a delivered event is never re-sent");
  assert.equal(h.calls.length, 3);
});

test("dispatcher: gives up after max attempts and supports manual retry", async () => {
  const h = dispatcherHarness({ responses: Array(20).fill(503) });
  await h.store.insertEndpoint({ merchantId: h.merchantId, url: "https://hooks.example.test/in", events: ["*"], secret: "whsec_abc", status: "active" });
  const { deliveries } = await h.d.enqueue(h.merchantId, "tryon.session_created", {});
  const id = deliveries[0]._id;
  const delays = [];
  let d;
  for (let i = 0; i < 6; i += 1) {
    d = await h.d.attempt(id);
    if (d.status === "pending") delays.push(h.timers.at(-1).ms);
  }
  assert.equal(d.status, "failed");
  assert.equal(d.attemptCount, 6);
  assert.deepEqual(delays, [10_000, 20_000, 40_000, 80_000, 160_000]);
  assert.equal(d.nextAttemptAt, null);
  assert.equal(h.calls.length, 6, "no seventh attempt");
  await h.d.attempt(id);
  assert.equal(h.calls.length, 6, "failed deliveries are not retried automatically");
  await assert.rejects(() => h.d.retry("d".repeat(24), id), /not found/, "other merchants cannot retry it");
  const again = await h.d.retry(h.merchantId, id);
  assert.equal(again.status, "pending");
  assert.equal(again.attemptCount, 0);
});

test("dispatcher: respects event subscriptions and disabled endpoints, and reloads pending work on start", async () => {
  const h = dispatcherHarness({ responses: [200, 200] });
  await h.store.insertEndpoint({ merchantId: h.merchantId, url: "https://a.example.test", events: ["catalog.synced"], secret: "s", status: "active" });
  await h.store.insertEndpoint({ merchantId: h.merchantId, url: "https://b.example.test", events: ["*"], secret: "s", status: "disabled" });
  await h.store.insertEndpoint({ merchantId: "e".repeat(24), url: "https://other.example.test", events: ["*"], secret: "s", status: "active" });
  assert.equal((await h.d.enqueue(h.merchantId, "reservation.created", {})).deliveries.length, 0);
  const { deliveries } = await h.d.enqueue(h.merchantId, "catalog.synced", {});
  assert.equal(deliveries.length, 1, "only the active, subscribed endpoint of this merchant");
  assert.equal(deliveries[0].payload.type, "catalog.synced");
  h.d.stop();
  const fresh = dispatcherHarness({ responses: [] });
  await fresh.store.insertDelivery({ merchantId: fresh.merchantId, endpointId: "f".repeat(24), eventId: "evt_x", type: "catalog.synced", payload: {}, status: "pending", attemptCount: 1, maxAttempts: 6, nextAttemptAt: new Date(fresh.now() + 5000), log: [] });
  assert.equal(await fresh.d.start(), 1);
  assert.equal(fresh.timers[0].ms, 5000);
});

test("mongoose models accept the documents the services write", () => {
  const m = require("../../../models/developer");
  const oid = "a".repeat(24);
  const docs = [
    new m.ApiKey({ merchantId: oid, type: "secret", name: "n", keyHash: "h", hint: "sk_test_…abcd", scopes: ["catalog:read"], rateLimitPerMin: 10 }),
    new m.WebhookEndpoint({ merchantId: oid, url: "https://x.test", events: ["*"], secret: "whsec_x" }),
    new m.WebhookDelivery({ merchantId: oid, endpointId: oid, eventId: "evt_1", type: "catalog.synced", payload: { a: 1 } }),
    new m.TryOnSession({ sessionId: "ts_x", merchantId: oid, keyId: oid, context: { name: "x" }, expiresAt: new Date() }),
    new m.ApiUsage({ merchantId: oid, keyId: oid, day: "2026-03-01", route: "GET /products" }),
    new m.IdempotencyRecord({ merchantId: oid, key: "k", requestHash: "h", status: 200, response: { success: true } }),
  ];
  for (const d of docs) assert.equal(d.validateSync(), undefined);
  assert.ok(new m.ApiKey({ merchantId: oid, type: "root", name: "n", keyHash: "h", hint: "x" }).validateSync());
});

/* ---------- SSRF hardening ---------- */

const BYPASS_URLS = [
  "https://[::ffff:127.0.0.1]/x", // normalises to [::ffff:7f00:1]
  "https://[::ffff:7f00:1]/x",
  "https://[::ffff:a00:1]/x", // 10.0.0.1
  "https://[::ffff:a9fe:a9fe]/x", // 169.254.169.254
  "https://[::127.0.0.1]/x", // IPv4-compatible
  "https://[0:0:0:0:0:ffff:7f00:1]/x",
  "https://[64:ff9b::7f00:1]/x", // NAT64
  "https://[2002:7f00:1::]/x", // 6to4
  "https://[fec0::1]/x",
  "https://[fd00::1]/x",
  "https://[fe80::1]/x",
  "https://[::]/x",
  "https://[::1]/x",
  "https://2130706433/x", // decimal loopback
  "https://0x7f.1/x",
  "https://0/x",
  "https://127.1/x",
  "https://100.64.0.1/x", // CGNAT
  "https://0.0.0.0/x",
  "https://192.0.0.1/x",
  "https://198.18.0.1/x",
  "https://198.19.255.254/x",
  "https://192.0.2.5/x",
  "https://224.0.0.1/x",
  "https://240.0.0.1/x",
  "https://255.255.255.255/x",
  "https://localhost./x",
  "https://LOCALHOST/x",
];

test("webhook ssrf: IPv4-mapped IPv6, NAT64, 6to4, decimal/hex IPv4 and reserved ranges are refused in every mode", () => {
  for (const bad of BYPASS_URLS) {
    assert.throws(() => validateEndpointUrl(bad, { production: true }), undefined, `production: ${bad}`);
    assert.throws(() => validateEndpointUrl(bad), undefined, `development: ${bad}`);
  }
  for (const ip of ["::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.1.2.3", "::ffff:c0a8:101", "100.127.255.255", "172.31.0.1", "fc00::1", "fe80::abcd", "::"]) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "100.128.0.1", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "::ffff:808:808"]) assert.equal(isPrivateIp(ip), false, ip);
  assert.equal(isPrivateIp("not-an-ip"), true, "unparseable input is treated as private");
  assert.equal(validateEndpointUrl("https://hooks.example.com/x"), "https://hooks.example.com/x", "public https still fine outside production");
});

test("webhook ssrf: the explicit local-testing opt-in lifts the check but never in production", () => {
  assert.equal(validateEndpointUrl("http://127.0.0.1:4000/h", { allowPrivate: true }), "http://127.0.0.1:4000/h");
  assert.equal(validateEndpointUrl("https://[::ffff:127.0.0.1]/x", { allowPrivate: true }), "https://[::ffff:7f00:1]/x");
  assert.throws(() => validateEndpointUrl("https://[::ffff:127.0.0.1]/x", { allowPrivate: true, production: true }));
  assert.throws(() => validateEndpointUrl("http://10.0.0.1/x", { allowPrivate: true }), undefined, "plain http is for localhost only");
});

test("webhook ssrf: DNS results are checked and the checked address is the one pinned for the request", async () => {
  await assert.rejects(() => resolvePublicTarget("https://evil.example/x", async () => [{ address: "93.184.216.34", family: 4 }, { address: "::ffff:7f00:1", family: 6 }]), /private/);
  await assert.rejects(() => resolvePublicTarget("https://evil.example/x", async () => []), /private/);
  assert.deepEqual(await resolvePublicTarget("https://ok.example/x", async () => [{ address: "93.184.216.34", family: 4 }]), { address: "93.184.216.34", family: 4 });
  await assert.rejects(() => resolvePublicTarget("https://[::ffff:7f00:1]/x"), /private/);

  // Rebinding: the name resolves publicly for the check and privately afterwards. The request must carry the checked address.
  let lookups = 0;
  const seen = [];
  const store = createMemoryStore();
  const d = createDispatcher({
    store,
    lookup: async () => (++lookups === 1 ? [{ address: "93.184.216.34", family: 4 }] : [{ address: "127.0.0.1", family: 4 }]),
    fetchImpl: async (url, init) => {
      seen.push({ url, pinned: init.pinnedAddress });
      return { status: 204, body: null };
    },
    setTimer: () => 0,
    clearTimer: () => {},
    log: { error() {} },
  });
  const merchantId = "d".repeat(24);
  await store.insertEndpoint({ merchantId, url: "https://rebind.example/in", events: ["*"], secret: "whsec_x", status: "active" });
  const { deliveries } = await d.enqueue(merchantId, "catalog.synced", {});
  const done = await d.attempt(deliveries[0]._id);
  assert.equal(done.status, "delivered");
  assert.equal(lookups, 1, "the name is resolved once");
  assert.deepEqual(seen[0].pinned, { address: "93.184.216.34", family: 4 });

  // A target that resolves privately is never contacted and the delivery records why.
  seen.length = 0;
  lookups = 1; // every later lookup is private
  const second = await d.enqueue(merchantId, "catalog.synced", {});
  const failed = await d.attempt(second.deliveries[0]._id);
  assert.equal(seen.length, 0);
  assert.match(failed.lastError, /private address/);
});

test("webhook ssrf: pinnedRequest connects to the pinned address, ignoring DNS, and keeps the original Host", async () => {
  const http = require("http");
  const got = [];
  const server = http.createServer((req, res) => {
    got.push({ host: req.headers.host, body: "" });
    req.on("data", (c) => (got[got.length - 1].body += c));
    req.on("end", () => res.end("ok"));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = server.address().port;
    // "never-resolves.invalid" cannot be resolved by DNS: only the pin can make this connect.
    const res = await pinnedRequest(`http://never-resolves.invalid:${port}/hook`, { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"a":1}', pinnedAddress: { address: "127.0.0.1", family: 4 } });
    assert.equal(res.status, 200);
    assert.equal(got[0].host, `never-resolves.invalid:${port}`);
    assert.equal(got[0].body, '{"a":1}');
  } finally {
    await new Promise((r) => server.close(r));
  }
});
