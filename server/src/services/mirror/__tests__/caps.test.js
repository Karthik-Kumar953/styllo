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

const START = 20;
const withEnv = (vars, fn) => async (t) => {
  const prev = {};
  for (const k of Object.keys(vars)) { prev[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  t.after(() => { for (const k of Object.keys(vars)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; } });
  return fn(t);
};
const NOENV = { DEVELOPER_TRYON_MAX_GENERATIONS: undefined, MIRROR_MERCHANT_HOURLY_CAP: undefined, MIRROR_REQUIRE_ATTRIBUTION: undefined, MIRROR_ANON_DAILY_PER_IP: undefined };

test("M1: a try-on session may start only 3 generations by default; the 4th is 429 before any provider call or credit hold", withEnv(NOENV, async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  for (let i = 1; i <= 3; i += 1) assert.equal((await api.generate(api.body(`cap-session-0${i}`), { session })).status, 200);
  const calls = api.provider.calls;
  const used = api.store.liveCallsUsed();
  const over = await api.generate(api.body("cap-session-04"), { session });
  assert.equal(over.status, 429);
  assert.equal(over.json.code, "session_generation_cap");
  assert.equal(api.provider.calls, calls, "no provider call");
  assert.equal(api.store.liveCallsUsed(), used, "live-call cap untouched");
  assert.equal(await api.balance(m), START - 3, "no new credit hold");
  // A repeated key at the cap is a free reuse, not a new generation.
  assert.equal((await api.generate(api.body("cap-session-01"), { session })).json.reused, true);
  // A fresh session of the same merchant has its own allowance.
  assert.equal((await api.generate(api.body("cap-session-05"), { session: await api.session(m) })).status, 200);
}));

test("M1: DEVELOPER_TRYON_MAX_GENERATIONS is honoured and parallel requests cannot exceed it", withEnv({ ...NOENV, DEVELOPER_TRYON_MAX_GENERATIONS: "2" }, async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  const results = [];
  for (const k of ["par-cap-00001", "par-cap-00002", "par-cap-00003", "par-cap-00004"]) results.push(await api.generate(api.body(k), { session }));
  assert.deepEqual(results.map((r) => r.status), [200, 200, 429, 429]);
  // The atomic claim itself: concurrent claims on one session never exceed the allowance.
  const s2 = await api.session(m);
  const claims = await Promise.all(Array.from({ length: 10 }, () => api.kit.tryon.claimGeneration(s2)));
  assert.equal(claims.filter(Boolean).length, 2);
}));

test("M1: a generation that never ran or definitively failed gives its slot back", withEnv({ ...NOENV, DEVELOPER_TRYON_MAX_GENERATIONS: "1" }, async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const session = await api.session(m);
  const quiet = console.error;
  console.error = () => {};
  try {
    api.provider.behavior = async () => { throw new MirrorError("provider_unreachable", "down", 502); };
    assert.equal((await api.generate(api.body("slot-fail-0001"), { session })).status, 502);
    await until(async () => (await api.balance(m)) === START);
    api.provider.behavior = async () => ({ image: "AAAA", mimeType: "image/jpeg" });
    assert.equal((await api.generate(api.body("slot-fail-0002"), { session })).status, 200, "the failed attempt did not use the only slot");
    assert.equal((await api.generate(api.body("slot-fail-0003"), { session })).status, 429);
  } finally {
    console.error = quiet;
  }
  // Insufficient credits also frees the slot.
  const poor = await api.merchant("Poor");
  const ps = await api.session(poor);
  await storefront.spendAiCredits(poor, { amount: START, feature: "other", idempotencyKey: "drain-all-0002" }, { ctx: api.ctx });
  assert.equal((await api.generate(api.body("slot-poor-0001"), { session: ps })).status, 402);
  assert.equal(await api.kit.tryon.claimGeneration(ps), true, "slot still available after the 402");
}));

test("M1: per-merchant rolling hourly cap across sessions and kiosks; other merchants unaffected; refused before any provider call", withEnv({ ...NOENV, MIRROR_MERCHANT_HOURLY_CAP: "2" }, async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const a = await api.merchant("A");
  const b = await api.merchant("B");
  assert.equal((await api.generate(api.body("hour-cap-00001"), { session: await api.session(a) })).status, 200);
  assert.equal((await api.generate(api.body("hour-cap-00002"), { session: await api.session(a) })).status, 200);
  const third = await api.session(a);
  const over = await api.generate(api.body("hour-cap-00003"), { session: third });
  assert.equal(over.status, 429);
  assert.equal(over.json.code, "merchant_hourly_cap");
  assert.ok(over.json.details.retryAfterSec >= 1);
  assert.equal(api.provider.calls, 2);
  assert.equal(await api.balance(a), START - 2);
  assert.equal(await api.kit.tryon.claimGeneration(third), true, "the refused request did not consume its session slot");
  assert.equal((await api.generate(api.body("hour-cap-00004"), { session: await api.session(b) })).status, 200);
}));

test("M2: MIRROR_REQUIRE_ATTRIBUTION=1 refuses anonymous live calls (403) before any provider call; sample mode and attributed calls are unaffected", withEnv({ ...NOENV, MIRROR_REQUIRE_ATTRIBUTION: "1" }, async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const m = await api.merchant();
  const denied = await api.generate(api.body("req-attr-00001"));
  assert.equal(denied.status, 403);
  assert.equal(denied.json.code, "attribution_required");
  assert.equal(api.provider.calls, 0);
  assert.equal(api.store.liveCallsUsed(), 0);
  assert.equal((await api.generate(api.body("req-attr-00002"), { session: await api.session(m) })).status, 200);
  const sample = await setup({ config: SAMPLE });
  t.after(() => sample.close());
  assert.equal((await sample.generate(sample.body("req-attr-00003"))).status, 200);
}));

test("M2: default is off: anonymous live calls still work", withEnv(NOENV, async (t) => {
  const api = await setup();
  t.after(() => api.close());
  assert.equal((await api.generate(api.body("anon-default-001"))).status, 200);
}));

test("M2: anonymous live calls are capped per IP per day (default 5, MIRROR_ANON_DAILY_PER_IP); reuse is free; failures give the slot back", withEnv({ ...NOENV, MIRROR_ANON_DAILY_PER_IP: "2" }, async (t) => {
  const api = await setup();
  t.after(() => api.close());
  const quiet = console.error;
  console.error = () => {};
  try {
    api.provider.behavior = async () => { throw new MirrorError("provider_unreachable", "down", 502); };
    assert.equal((await api.generate(api.body("anon-cap-00001"))).status, 502);
    api.provider.behavior = async () => ({ image: "AAAA", mimeType: "image/jpeg" });
    assert.equal((await api.generate(api.body("anon-cap-00002"))).status, 200);
    assert.equal((await api.generate(api.body("anon-cap-00003"))).status, 200);
    assert.equal((await api.generate(api.body("anon-cap-00002"))).json.reused, true, "reuse is free");
    const over = await api.generate(api.body("anon-cap-00004"));
    assert.equal(over.status, 429);
    assert.equal(over.json.code, "anon_daily_cap");
  } finally {
    console.error = quiet;
  }
  assert.equal(api.provider.calls, 3, "no provider call for the refused request");
  assert.equal(api.meter.claimAnon("127.0.0.1").ok, false);
}));

test("M2: the anonymous allowance rolls over at UTC midnight and is per IP", withEnv({ ...NOENV, MIRROR_ANON_DAILY_PER_IP: "1" }, async () => {
  let t = Date.parse("2026-01-01T10:00:00Z");
  const meter = createMirrorMeter({ ctx: createContext({ repo: createMemoryRepo() }), secret: SECRET, now: () => t });
  assert.equal(meter.claimAnon("1.1.1.1").ok, true);
  assert.equal(meter.claimAnon("1.1.1.1").ok, false);
  assert.equal(meter.claimAnon("2.2.2.2").ok, true);
  t = Date.parse("2026-01-02T00:00:01Z");
  assert.equal(meter.claimAnon("1.1.1.1").ok, true);
}));
