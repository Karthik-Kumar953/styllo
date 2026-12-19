const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const express = require("express");
const { createContext } = require("../../commerce/context");
const { createMemoryRepo } = require("../../commerce/repo/memoryRepo");
const { createAuthRouter } = require("../../../routes/auth");
const { createMerchantRouter } = require("../../../routes/merchant");
const { createMarketplaceRouter } = require("../../../routes/marketplace");
const { createDeveloperRouter } = require("../../../routes/developer");
const { getDeveloperKit, startWebhookDispatcher } = require("../kit");
const { createDispatcher } = require("../webhooks");
const { createMemoryStore } = require("../store/memoryStore");

const SECRET = "wh-delivery-secret-".padEnd(48, "x");
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("timed out waiting for condition");
};
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));

/** Local receiver. `statuses` are consumed one per request; `delayMs` simulates a slow endpoint. */
async function receiver({ statuses = [], delayMs = 0 } = {}) {
  const got = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      got.push({ headers: req.headers, body, at: Date.now() });
      setTimeout(() => {
        res.statusCode = statuses.shift() ?? 200;
        res.end("ok");
      }, delayMs);
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { got, url: `http://127.0.0.1:${server.address().port}/hook`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

/** The algorithm exactly as documented (docs/API_DOCUMENTATION.md "Webhooks"), independent of the server's own verifier. */
function documentedVerify({ secret, rawBody, timestamp, signatureHeader, toleranceSec = 300 }) {
  const ts = Number(timestamp);
  if (!Number.isInteger(ts) || Math.abs(Date.now() / 1000 - ts) > toleranceSec) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest();
  return signatureHeader.split(",").some((part) => {
    const [ver, sig] = part.trim().split("=");
    if (ver !== "v1" || !/^[a-f0-9]{64}$/.test(sig || "")) return false;
    const given = Buffer.from(sig, "hex");
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}

async function startApp({ dispatcher = {} } = {}) {
  const ctx = createContext({ repo: createMemoryRepo() });
  const kit = getDeveloperKit(ctx, { secret: SECRET, production: false, allowPrivateWebhooks: true, dispatcher: { log: { error() {} }, ...dispatcher } });
  const app = express();
  const routers = [
    createAuthRouter({ ctx, secret: SECRET, loginMax: 100 }),
    createMerchantRouter({ ctx, secret: SECRET, sweeper: false }),
    createMarketplaceRouter({ ctx, secret: SECRET, sweeper: false }),
    createDeveloperRouter({ ctx, secret: SECRET, kit }),
  ];
  app.use("/api/auth", routers[0]);
  app.use("/api/merchant", routers[1]);
  app.use("/api/marketplace", routers[2]);
  app.use("/api/developer", routers[3]);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let seq = 0;
  async function call(method, path, { token, body } = {}) {
    const h = {};
    if (token) h.Authorization = `Bearer ${token}`;
    if (body !== undefined) h["Content-Type"] = "application/json";
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    return { status: res.status, json, data: json && json.data, error: json && json.error };
  }
  const api = {
    ctx, kit, call,
    post: (p, body, o) => call("POST", p, { ...o, body }),
    async register(body) {
      const r = await call("POST", "/api/auth/register", { body: { email: `u${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`, password: "correct horse 9", ...body } });
      if (r.status !== 201) throw new Error(`register failed ${JSON.stringify(r.json)}`);
      return { token: r.data.token, merchantId: r.data.user.merchantId };
    },
    /** merchant with a store and one variant with `units` in stock */
    async shop(name, units = 5) {
      const m = await api.register({ name: `${name} Owner`, accountType: "merchant", businessName: name });
      const store = (await api.post("/api/merchant/stores", { name: "Main", lat: 17.4, lng: 78.4 }, { token: m.token })).data;
      const product = (await api.post("/api/merchant/products", { name: `${name} Shirt`, category: "shirt", colors: ["white"], status: "published", variants: [{ sku: `SKU-${++seq}`, size: "M", color: "white", price: 999 }] }, { token: m.token })).data;
      const variant = product.variants[0];
      await api.post("/api/merchant/inventory/adjust", { variantId: variant._id, storeId: store._id, delta: units, reason: "stock_in", idempotencyKey: `stock-${name}-${++seq}-aaaa` }, { token: m.token });
      return { m, store, product, variant };
    },
    endpoint: async (m, rx, events) => (await api.post("/api/developer/webhooks", { url: rx.url, ...(events ? { events } : {}) }, { token: m.token })).data,
    reserve: (customer, shop, extra = {}) => api.post("/api/marketplace/reservations", { variantId: shop.variant._id, storeId: shop.store._id, qty: 1, idempotencyKey: `res-${++seq}-${Math.random().toString(36).slice(2, 8)}`, ...extra }, { token: customer.token }),
    async close() {
      routers.forEach((r) => r.dispose && r.dispose());
      kit.dispose();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return api;
}

test("reservation.created: emitted once with only ids/qty/status/expiry, signed, filtered by subscription and merchant", async (t) => {
  const api = await startApp();
  const a = await api.shop("Alpha");
  const b = await api.shop("Bravo");
  const customer = await api.register({ name: "Shopper Sam", accountType: "customer" });
  const rxSub = await receiver();
  const rxOther = await receiver();
  const rxWildcard = await receiver();
  const rxWrongMerchant = await receiver();
  t.after(async () => {
    await api.close();
    await Promise.all([rxSub.close(), rxOther.close(), rxWildcard.close(), rxWrongMerchant.close()]);
  });
  const subscribed = await api.endpoint(a.m, rxSub, ["reservation.created"]);
  await api.endpoint(a.m, rxOther, ["catalog.synced"]); // not subscribed to reservations
  await api.endpoint(a.m, rxWildcard); // default "*"
  await api.endpoint(b.m, rxWrongMerchant); // another merchant's endpoint, "*"

  const body = { variantId: a.variant._id, storeId: a.store._id, qty: 2, idempotencyKey: "res-once-0001" };
  const first = await api.post("/api/marketplace/reservations", body, { token: customer.token });
  assert.equal(first.status, 201);
  await until(() => rxSub.got.length >= 1 && rxWildcard.got.length >= 1);
  await settle();

  assert.equal(rxSub.got.length, 1, "subscribed endpoint gets exactly one event");
  assert.equal(rxWildcard.got.length, 1, "wildcard endpoint gets it too");
  assert.equal(rxOther.got.length, 0, "an endpoint not subscribed to reservation.created gets nothing");
  assert.equal(rxWrongMerchant.got.length, 0, "another merchant's endpoint gets nothing");

  const d = rxSub.got[0];
  const event = JSON.parse(d.body);
  assert.equal(event.type, "reservation.created");
  assert.match(event.id, /^evt_[a-f0-9]{24}$/);
  assert.equal(d.headers["styllo-event-id"], event.id, "event id header equals the body id");
  assert.equal(d.headers["styllo-event-type"], "reservation.created");
  assert.deepEqual(Object.keys(event.data).sort(), ["expiresAt", "productId", "qty", "reservationId", "status", "storeId", "variantId"]);
  assert.equal(event.data.reservationId, first.data._id);
  assert.equal(event.data.qty, 2);
  assert.equal(event.data.status, "held");
  assert.equal(event.data.variantId, a.variant._id);
  assert.ok(!Number.isNaN(Date.parse(event.data.expiresAt)));
  const text = d.body;
  for (const forbidden of ["Shopper Sam", "customerId", "email", "customerName", customer.token]) assert.equal(text.includes(forbidden), false, `payload must not contain ${forbidden}`);
  assert.equal(documentedVerify({ secret: subscribed.secret, rawBody: d.body, timestamp: d.headers["styllo-timestamp"], signatureHeader: d.headers["styllo-signature"] }), true, "the documented algorithm verifies");
  assert.equal(documentedVerify({ secret: subscribed.secret, rawBody: d.body + " ", timestamp: d.headers["styllo-timestamp"], signatureHeader: d.headers["styllo-signature"] }), false, "a tampered body fails");
  assert.equal(documentedVerify({ secret: "whsec_wrong", rawBody: d.body, timestamp: d.headers["styllo-timestamp"], signatureHeader: d.headers["styllo-signature"] }), false, "a different secret fails");
  // The same event reaches the second subscriber with the SAME id (stable id for receiver-side dedupe).
  assert.equal(JSON.parse(rxWildcard.got[0].body).id, event.id);

  // A duplicate replay of the same request creates nothing and emits nothing new.
  const replay = await api.post("/api/marketplace/reservations", body, { token: customer.token });
  assert.equal(replay.status, 200);
  assert.equal(replay.data._id, first.data._id);
  await settle(150);
  assert.equal(rxSub.got.length, 1, "idempotent replay emits nothing");
  assert.equal(rxWildcard.got.length, 1);

  // Failures emit nothing: no stock, unknown variant, bad input, idempotency conflict.
  assert.equal((await api.reserve(customer, a, { qty: 10 })).status, 409);
  assert.equal((await api.post("/api/marketplace/reservations", { ...body, qty: 3 }, { token: customer.token })).status, 409, "same key, different request");
  assert.equal((await api.reserve(customer, a, { variantId: "nope" })).status, 400);
  await settle(150);
  assert.equal(rxSub.got.length, 1, "failed requests emit nothing");
});

test("reservation.created: parallel identical submissions create one reservation and emit one event", async (t) => {
  const api = await startApp();
  const a = await api.shop("Alpha", 9);
  const customer = await api.register({ name: "Shopper", accountType: "customer" });
  const rx = await receiver();
  t.after(async () => {
    await api.close();
    await rx.close();
  });
  await api.endpoint(a.m, rx, ["reservation.created"]);
  const body = { variantId: a.variant._id, storeId: a.store._id, qty: 1, idempotencyKey: "res-parallel-01" };
  const results = await Promise.all(Array.from({ length: 6 }, () => api.post("/api/marketplace/reservations", body, { token: customer.token })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 201]);
  assert.equal(new Set(results.map((r) => r.data._id)).size, 1);
  await until(() => rx.got.length >= 1);
  await settle(150);
  assert.equal(rx.got.length, 1, "exactly one event for one reservation");
  const inv = (await api.call("GET", "/api/merchant/inventory", { token: a.m.token })).data;
  assert.equal(inv[0].reserved, 1, "and exactly one hold");
});

test("delivery never blocks the HTTP request: a slow receiver does not slow reservation creation", async (t) => {
  const api = await startApp();
  const a = await api.shop("Alpha");
  const customer = await api.register({ name: "Shopper", accountType: "customer" });
  const rx = await receiver({ delayMs: 700 });
  t.after(async () => {
    await api.close();
    await rx.close();
  });
  await api.endpoint(a.m, rx, ["reservation.created"]);
  const t0 = Date.now();
  const r = await api.reserve(customer, a);
  const took = Date.now() - t0;
  assert.equal(r.status, 201);
  assert.ok(took < 500, `request returned in ${took}ms, before the 700ms receiver answered`);
  await until(() => rx.got.length === 1);
  assert.ok(rx.got[0].at - t0 >= 0);
});

test("retry with backoff after a temporary receiver failure, and recovery after a restart (persisted retry state)", async (t) => {
  const rx = await receiver({ statuses: [503, 200] });
  t.after(() => rx.close());
  const clock = { t: Date.now() };
  const store = createMemoryStore({ now: () => new Date(clock.t) });
  const ep = await store.insertEndpoint({ merchantId: "m1", url: rx.url, description: "", events: ["*"], secret: "whsec_testsecret", status: "active" });
  const timersA = [];
  const mk = (timers) => createDispatcher({ store, now: () => clock.t, allowPrivate: true, log: { error() {} }, setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length), clearTimer() {} });

  const A = mk(timersA);
  const { eventId, deliveries } = await A.enqueue("m1", "reservation.created", { reservationId: "r1" });
  assert.equal(deliveries.length, 1);
  assert.equal(timersA[0].ms, 0, "first attempt is scheduled immediately, not run inside enqueue");
  assert.equal(rx.got.length, 0, "enqueue itself never calls the receiver");
  timersA.shift().fn();
  const afterFail = await until(async () => {
    const d = await store.getDelivery(deliveries[0]._id);
    return d.attemptCount === 1 ? d : null;
  });
  assert.equal(afterFail.status, "pending");
  assert.equal(afterFail.lastStatus, 503);
  assert.equal(new Date(afterFail.nextAttemptAt).getTime(), clock.t + 10_000, "next attempt persisted: now + 10 s backoff");
  assert.equal(timersA[0].ms, 10_000);

  // "Restart": the old dispatcher and its timers are gone; a new instance only has the store.
  A.stop();
  const timersB = [];
  const B = mk(timersB);
  assert.equal(await B.start(), 1, "the pending delivery is found again");
  assert.equal(timersB[0].ms, 10_000, "it resumes at its persisted nextAttemptAt, not immediately");
  clock.t += 10_000;
  timersB.shift().fn();
  const done = await until(async () => {
    const d = await store.getDelivery(deliveries[0]._id);
    return d.status === "delivered" ? d : null;
  });
  assert.equal(done.attemptCount, 2);
  assert.deepEqual(done.log.map((e) => e.status), [503, 200]);
  assert.equal(rx.got.length, 2);
  assert.equal(JSON.parse(rx.got[0].body).id, eventId);
  assert.equal(JSON.parse(rx.got[1].body).id, eventId, "same event id on the retry (receiver dedupe key)");
  assert.equal(rx.got[1].headers["styllo-delivery-attempt"], "2");
  assert.equal(documentedVerify({ secret: ep.secret, rawBody: rx.got[1].body, timestamp: rx.got[1].headers["styllo-timestamp"], signatureHeader: rx.got[1].headers["styllo-signature"] }), true);
  assert.equal(B.pendingTimers(), 0);
  B.stop();
});

test("a delivery is attempted by one runner at a time (in-process guard and store claim)", async (t) => {
  const store = createMemoryStore();
  await store.insertEndpoint({ merchantId: "m1", url: "http://127.0.0.1:9/never", description: "", events: ["*"], secret: "whsec_x", status: "active" });
  let calls = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const mk = () =>
    createDispatcher({ store, allowPrivate: true, log: { error() {} }, setTimer: () => 0, clearTimer() {}, fetchImpl: async () => (calls += 1, await gate, { status: 200 }) });
  const A = mk();
  const { deliveries } = await A.enqueue("m1", "webhook.test", {});
  const id = deliveries[0]._id;
  const p1 = A.attempt(id);
  const p2 = A.attempt(id); // same dispatcher: guarded in process
  const B = mk();
  const p3 = B.attempt(id); // second dispatcher on the same store: the store lease refuses it
  await settle(30);
  release();
  const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
  assert.equal(calls, 1, "exactly one send");
  assert.equal(r1.status, "delivered");
  assert.equal(r2, null);
  assert.equal(r3, null);
  t.after(() => {
    A.stop();
    B.stop();
  });
});

test("startWebhookDispatcher resumes persisted deliveries at boot without any developer request", async () => {
  const ctx = createContext({ repo: createMemoryRepo() });
  const store = createMemoryStore();
  await store.insertEndpoint({ merchantId: "m1", url: "http://127.0.0.1:9/x", description: "", events: ["*"], secret: "whsec_x", status: "active" });
  const seed = createDispatcher({ store, allowPrivate: true, setTimer: () => 0, clearTimer() {}, log: { error() {} } });
  await seed.enqueue("m1", "webhook.test", {});
  const timers = [];
  const kit = getDeveloperKit(ctx, { secret: SECRET, store, allowPrivateWebhooks: true, dispatcher: { log: { error() {} }, setTimer: (fn, ms) => (timers.push({ fn, ms }), 1), clearTimer() {} } });
  assert.equal(timers.length, 0, "nothing scheduled before start");
  await startWebhookDispatcher(ctx);
  assert.equal(timers.length, 1, "the pending delivery was scheduled by the boot-time start");
  kit.dispose();
});

test("documented delivery semantics block exists at the top of webhooks.js", () => {
  const src = require("node:fs").readFileSync(require.resolve("../webhooks"), "utf8");
  const head = src.slice(0, 4000);
  for (const phrase of ["AT LEAST ONCE", "EVENT ID", "ORDERING IS NOT GUARANTEED", "RETRIES", "PERSISTENCE", "NON-BLOCKING"]) assert.ok(head.includes(phrase), phrase);
});
