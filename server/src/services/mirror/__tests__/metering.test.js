const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const { createContext } = require("../../commerce/context");
const { createMemoryRepo } = require("../../commerce/repo/memoryRepo");
const { createJobStore } = require("../jobStore");
const { MirrorError } = require("../imageInput");
const { createMirrorMeter } = require("../meter");
const { createMirrorRouter } = require("../../../routes/mirror");
const { getDeveloperKit } = require("../../developer/kit");
const storefront = require("../../storefront");
const { getStore } = require("../../storefront/store");
const { createKioskTokenService } = require("../../kiosk/kioskTokens");
const { getKioskStore } = require("../../kiosk");
const { startKiosk } = require("../../kiosk/kioskService");

const SECRET = "mirror-meter-secret-".padEnd(48, "x");
const jpeg = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
const ref = (id) => ({ id, version: 1, image: jpeg(400, 500).toString("base64") });
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("timed out");
};

const LIVE = { provider: "cloudflare", live: true, available: true, reason: null, model: "@cf/test/model", maxLiveCalls: 100, timeoutMs: 20000, inputMaxEdge: 500 };
const SAMPLE = { ...LIVE, provider: "fixture", live: false, model: "fixture" };

/** Programmable provider: counts calls; `behavior` decides each outcome. */
function fakeProvider({ cost = 1 } = {}) {
  const p = {
    calls: 0,
    behavior: async () => ({ image: "AAAA", mimeType: "image/jpeg" }),
    supports: () => true,
    liveCallCost: () => cost,
    async generate() {
      p.calls += 1;
      return p.behavior();
    },
  };
  return p;
}

async function setup({ config = LIVE, provider = fakeProvider(), store = createJobStore(), meterWrap } = {}) {
  const ctx = createContext({ repo: createMemoryRepo() });
  const meter = createMirrorMeter({ ctx, secret: SECRET });
  const router = createMirrorRouter({ store, configFn: () => config, getProviderFn: () => provider, meter: meterWrap ? meterWrap(meter) : meter });
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api/mirror", router);
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/mirror`;
  let seq = 0;
  const kit = getDeveloperKit(ctx, { secret: SECRET, production: false });
  const api = {
    ctx, store, provider, base, kit, meter,
    async merchant(name = "Shop") {
      const m = await ctx.repo.createMerchant({ name });
      return String(m._id);
    },
    async session(merchantId, { ttlMs = 600_000 } = {}) {
      const sessionId = `ts_${"a".repeat(10)}${++seq}${"b".repeat(12)}`;
      await kit.store.insertSession({ sessionId, merchantId: String(merchantId), keyId: "k1", origin: "", context: { productId: "p1" }, expiresAt: new Date(ctx.now().getTime() + ttlMs) });
      return sessionId;
    },
    balance: (merchantId) => storefront.getAiCreditBalance(merchantId, { ctx }),
    ledger: async (merchantId) => (await getStore(ctx).find("creditLedger", { merchantId: String(merchantId) }, { limit: 500 })).items.filter((e) => e.feature === "mirror_generate"),
    body: (key, extra = {}) => ({ requestKey: key, person: ref("p1"), garment: ref("g1"), consent: { accepted: true, provider: config.provider }, ...extra }),
    async generate(body, { session, kiosk } = {}) {
      const headers = { "Content-Type": "application/json" };
      if (session) headers["X-Styllo-Tryon-Session"] = session;
      if (kiosk) headers["X-Styllo-Kiosk-Token"] = kiosk;
      const res = await fetch(`${base}/generate`, { method: "POST", headers, body: JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    },
    async close() {
      kit.dispose();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return api;
}

const START = 20; // the free plan's monthly credits

test("policy: sample mode never charges, even when a valid attribution is presented", async (t) => {
  const api = await setup({ config: SAMPLE });
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  const r = await api.generate(api.body("sample-key-0001"), { session });
  assert.equal(r.status, 200);
  assert.equal(await api.balance(m), START);
  assert.equal((await api.ledger(m)).length, 0);
  // Even a garbage attribution is ignored in sample mode (nothing to charge).
  assert.equal((await api.generate(api.body("sample-key-0002"), { session: "not-a-session" })).status, 200);
});

test("policy: unattributed live requests are not metered and keep the global cap", async (t) => {
  const api = await setup({ config: { ...LIVE, maxLiveCalls: 1 } });
  t.after(() => api.close());
  const m = await api.merchant();
  await api.balance(m); // create the account so we can see it stay put
  const first = await api.generate(api.body("anon-key-00001"));
  assert.equal(first.status, 200);
  assert.equal(api.provider.calls, 1);
  assert.equal(api.store.liveCallsUsed(), 1);
  assert.equal(await api.balance(m), START);
  const second = await api.generate(api.body("anon-key-00002"));
  assert.equal(second.status, 429);
  assert.equal(second.json.code, "budget_exhausted");
});

test("attributed live success charges once; duplicates, retries and parallel same-key requests never charge twice", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  const body = api.body("charge-once-001");
  const results = await Promise.all(Array.from({ length: 6 }, () => api.generate(body, { session })));
  assert.ok(results.every((r) => r.status === 200 && r.json.status === "ready"));
  assert.equal(new Set(results.map((r) => r.json.jobId)).size, 1, "one job");
  assert.equal(api.provider.calls, 1, "one provider call");
  assert.equal(await api.balance(m), START - 1, "one credit");
  const again = await api.generate(body, { session });
  assert.equal(again.json.reused, true);
  assert.equal(await api.balance(m), START - 1, "a later retry with the same key is free");
  const led = await api.ledger(m);
  assert.equal(led.length, 1);
  assert.equal(led[0].hold, "settled");
  assert.equal(led[0].delta, -1);
  assert.equal(api.store.liveCallsUsed(), 1);
  // A different garment under the same request key is a different job and a second charge.
  const other = await api.generate(api.body("charge-once-001", { category: "trousers" }), { session });
  assert.equal(other.status, 200);
  assert.equal(await api.balance(m), START - 2);
});

test("a multi-call generation charges one credit per provider call", async (t) => {
  const api = await setup({ provider: fakeProvider({ cost: 2 }) });
  t.after(() => api.close());
  const m = await api.merchant();
  const r = await api.generate(api.body("two-call-0001"), { session: await api.session(m) });
  assert.equal(r.status, 200);
  assert.equal(await api.balance(m), START - 2);
  assert.equal(api.store.liveCallsUsed(), 2);
});

test("parallel different keys: one render at a time; the rejected ones are refunded and only one credit is spent", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  let release;
  const gate = new Promise((r) => (release = r));
  api.provider.behavior = async () => (await gate, { image: "AAAA", mimeType: "image/jpeg" });
  const pending = ["par-key-00001", "par-key-00002", "par-key-00003", "par-key-00004"].map((k) => api.generate(api.body(k), { session }));
  await until(() => api.provider.calls === 1);
  await new Promise((r) => setTimeout(r, 60));
  release();
  const results = await Promise.all(pending);
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.deepEqual(results.filter((r) => r.status !== 200).map((r) => [r.status, r.json.code]), [[409, "busy"], [409, "busy"], [409, "busy"]]);
  assert.equal(api.provider.calls, 1);
  assert.equal(await api.balance(m), START - 1, "refunds restored the credits of the rejected requests");
  const led = await api.ledger(m);
  assert.equal(led.filter((e) => e.kind === "spend" && e.hold === "settled").length, 1);
  assert.equal(led.filter((e) => e.kind === "spend" && e.hold === "refunded").length, led.filter((e) => e.kind === "refund").length);
  assert.equal(led.reduce((s, e) => s + e.delta, 0), -1, "ledger nets to exactly one credit");
});

test("definite provider failure is refunded; retrying the same key does not charge again", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  const quiet = console.error;
  console.error = () => {};
  api.provider.behavior = async () => {
    throw new MirrorError("provider_unreachable", "down", 502);
  };
  try {
    const failed = await api.generate(api.body("fail-key-00001"), { session });
    assert.equal(failed.status, 502);
    await until(async () => (await api.balance(m)) === START);
    const again = await api.generate(api.body("fail-key-00001"), { session });
    assert.equal(again.status, 502, "the failed job is remembered under its key");
  } finally {
    console.error = quiet;
  }
  assert.equal(api.provider.calls, 1);
  assert.equal(await api.balance(m), START);
  const led = await api.ledger(m);
  assert.deepEqual(led.map((e) => [e.kind, e.hold || null, e.delta]).sort(), [["refund", null, 1], ["spend", "refunded", -1]]);
  // A new key after a failure is a fresh, chargeable attempt.
  api.provider.behavior = async () => ({ image: "AAAA", mimeType: "image/jpeg" });
  assert.equal((await api.generate(api.body("fail-key-00002"), { session })).status, 200);
  assert.equal(await api.balance(m), START - 1);
});

test("unknown outcome (provider timeout) keeps the charge: the provider may have billed", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const quiet = console.error;
  console.error = () => {};
  api.provider.behavior = async () => {
    throw new MirrorError("provider_timeout", "slow", 504, { statusUnknown: true });
  };
  try {
    const r = await api.generate(api.body("timeout-key-001"), { session: await api.session(m) });
    assert.equal(r.status, 504);
    assert.equal(r.json.statusUnknown, true);
  } finally {
    console.error = quiet;
  }
  const led = await until(async () => {
    const l = await api.ledger(m);
    return l.length && l[0].hold === "settled" ? l : null;
  });
  assert.equal(led[0].hold, "settled");
  assert.match(led[0].settleNote, /unknown outcome/);
  assert.equal(await api.balance(m), START - 1);
});

test("settlement does not depend on the shopper staying connected", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  let release;
  api.provider.behavior = () => new Promise((r) => (release = () => r({ image: "AAAA", mimeType: "image/jpeg" })));
  const ctrl = new AbortController();
  const req = fetch(`${api.base}/generate`, { method: "POST", headers: { "Content-Type": "application/json", "X-Styllo-Tryon-Session": session }, body: JSON.stringify(api.body("drop-key-00001")), signal: ctrl.signal }).catch(() => null);
  await until(() => api.provider.calls === 1);
  ctrl.abort();
  await req;
  release();
  const led = await until(async () => {
    const l = await api.ledger(m);
    return l.length && l[0].hold === "settled" ? l : null;
  });
  assert.equal(led.length, 1, "settled by the job, not by the request");
  assert.equal(await api.balance(m), START - 1);
});

test("insufficient credits: 402 before any provider call and before the live-call cap is touched", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  await storefront.spendAiCredits(m, { amount: START, feature: "other", idempotencyKey: "drain-all-0001" }, { ctx: api.ctx });
  assert.equal(await api.balance(m), 0);
  const r = await api.generate(api.body("poor-key-00001"), { session });
  assert.equal(r.status, 402);
  assert.equal(r.json.code, "insufficient_credits");
  assert.equal(r.json.details.required, 1);
  assert.equal(api.provider.calls, 0, "no provider call");
  assert.equal(api.store.liveCallsUsed(), 0, "the cap counter did not move");
  assert.equal(api.store.has("m:" + m + ":poor-key-00001"), false, "no job was created");
  assert.equal((await api.ledger(m)).length, 0);
  // Topping up (sandbox) lets the same request go through.
  await storefront.getStorefrontKit(api.ctx).credits.topUp(m, { credits: 3, idempotencyKey: "topup-poor-0001" });
  assert.equal((await api.generate(api.body("poor-key-00001"), { session })).status, 200);
  assert.equal(await api.balance(m), 2);
});

test("cancellation before the provider call: no charge and no provider call", async (t) => {
  // The hold waits until the shopper's connection is really gone (deterministic, no timing guesses).
  let holdStarted;
  const started = new Promise((r) => (holdStarted = r));
  let shopperGone;
  const gone = new Promise((r) => (shopperGone = r));
  const slowHold = (meter) => ({
    ...meter,
    credits: () => ({ ...storefront, holdAiCredits: async (...a) => (holdStarted(), await gone, await new Promise((r) => setTimeout(r, 100)), storefront.holdAiCredits(...a)) }),
  });
  const api = await setup({ meterWrap: slowHold });
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  const payload = JSON.stringify(api.body("cancel-key-0001"));
  await new Promise((resolve) => {
    const req = http.request(`${api.base}/generate`, { method: "POST", headers: { "Content-Type": "application/json", "X-Styllo-Tryon-Session": session, "Content-Length": Buffer.byteLength(payload) } });
    req.on("error", () => {});
    req.on("close", resolve);
    req.end(payload);
    started.then(() => req.destroy()); // the shopper leaves while the hold is in flight
  });
  shopperGone();
  await until(async () => (await api.balance(m)) === START && (await api.ledger(m)).some((e) => e.kind === "refund"), 3000);
  assert.equal(api.provider.calls, 0);
  assert.equal(api.store.liveCallsUsed(), 0);
  assert.equal(await api.balance(m), START);
});

test("tenant isolation: attribution decides the payer; merchants never share jobs, results or credits", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const a = await api.merchant("A");
  const b = await api.merchant("B");
  const sa = await api.session(a);
  const sb = await api.session(b);
  const ra = await api.generate(api.body("shared-key-001"), { session: sa });
  const rb = await api.generate(api.body("shared-key-001"), { session: sb });
  assert.equal(ra.status, 200);
  assert.equal(rb.status, 200);
  assert.notEqual(ra.json.jobId, rb.json.jobId, "the same request key does not share a job across merchants");
  assert.equal(rb.json.reused, false);
  assert.equal(api.provider.calls, 2);
  assert.equal(await api.balance(a), START - 1);
  assert.equal(await api.balance(b), START - 1);
  // An unattributed request with that key gets neither merchant's job.
  const anon = await api.generate(api.body("shared-key-001"));
  assert.equal(anon.json.reused, false);
  assert.equal(await api.balance(a), START - 1);
  // Only merchant A is charged when A's session is used, regardless of anything else in the body.
  await api.generate(api.body("shared-key-002", { merchantId: b }), { session: sa });
  assert.equal(await api.balance(a), START - 2);
  assert.equal(await api.balance(b), START - 1);
  // Two sessions of different merchants in one request is refused.
  const both = await fetch(`${api.base}/generate`, { method: "POST", headers: { "Content-Type": "application/json", "X-Styllo-Tryon-Session": sa }, body: JSON.stringify(api.body("shared-key-004", { attribution: { tryOnSessionId: sb } })) });
  assert.equal(both.status, 400);
  assert.equal((await both.json()).code, "attribution_conflict");
});

test("bad attribution is an error, never a silent free ride", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const expired = await api.session(m, { ttlMs: -1000 });
  const calls = () => api.provider.calls;
  assert.equal((await api.generate(api.body("bad-attr-0001"), { session: "garbage" })).status, 401);
  assert.equal((await api.generate(api.body("bad-attr-0002"), { session: `ts_${"z".repeat(24)}` })).status, 401, "well-formed but unknown");
  const gone = await api.generate(api.body("bad-attr-0003"), { session: expired });
  assert.equal(gone.status, 410);
  assert.equal(gone.json.code, "session_expired");
  assert.equal((await api.generate(api.body("bad-attr-0004"), { kiosk: "k1.forged.token" })).status, 401);
  assert.equal(calls(), 0);
  assert.equal(await api.balance(m), START);
  // The body form works too.
  const viaBody = await api.generate(api.body("body-attr-0001", { attribution: { tryOnSessionId: await api.session(m) } }));
  assert.equal(viaBody.status, 200);
  assert.equal(await api.balance(m), START - 1);
});

test("a kiosk device token attributes to its merchant; an ended kiosk does not", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const user = await api.ctx.repo.createUser({ name: "Owner", email: "owner@example.test", role: "merchant_owner", merchantId: m, passwordHash: "x" });
  const store = await api.ctx.repo.createStore({ merchantId: m, name: "Main" });
  const kstore = getKioskStore(api.ctx);
  const tokens = createKioskTokenService({ secret: SECRET, now: () => api.ctx.now().getTime() });
  const started = await startKiosk({ ctx: api.ctx, kstore, tokens }, { merchantId: m, userId: user._id, storeId: store._id, label: "Door" });
  const ok = await api.generate(api.body("kiosk-key-0001"), { kiosk: started.token });
  assert.equal(ok.status, 200);
  assert.equal(await api.balance(m), START - 1);
  const led = await api.ledger(m);
  assert.match(led[0].note, /kiosk/);
  await kstore.endKiosk(started.kiosk._id, { merchantId: m, at: api.ctx.now() });
  const ended = await api.generate(api.body("kiosk-key-0002"), { kiosk: started.token });
  assert.equal(ended.status, 401);
  assert.equal(await api.balance(m), START - 1);
});

test("DELETE /jobs only discards the caller's own job", async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const a = await api.merchant("A");
  const b = await api.merchant("B");
  const sa = await api.session(a);
  const sb = await api.session(b);
  await api.generate(api.body("del-key-000001"), { session: sa });
  await api.generate(api.body("del-key-000001"), { session: sb });
  await fetch(`${api.base}/jobs/del-key-000001`, { method: "DELETE", headers: { "X-Styllo-Tryon-Session": sa } });
  assert.equal(api.store.has(`m:${a}:del-key-000001`), false);
  assert.equal(api.store.has(`m:${b}:del-key-000001`), true);
});
