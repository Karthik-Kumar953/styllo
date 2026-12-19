const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { getMirrorConfig, publicConfig } = require("../mirrorConfig");
const { parseReference, outputSize, MirrorError } = require("../imageInput");
const { cloudflareProvider, TRY_ON_PROMPT } = require("../providers");
const { createJobStore } = require("../jobStore");
const { createMirrorRouter } = require("../../../routes/mirror");

/** Minimal JPEG: SOI + SOF0 with dimensions + EOI (enough for header checks). */
function jpeg(width, height) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);
}
const ref = (id, w = 400, h = 500, version = 1) => ({ id, version, image: jpeg(w, h).toString("base64") });
const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).toString("base64");

function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) {
    saved[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

const CF_OK = {
  MIRROR_PROVIDER: "cloudflare",
  MIRROR_LIVE_ENABLED: "true",
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  CLOUDFLARE_API_TOKEN: "test-token",
  CLOUDFLARE_IMAGE_MODEL: undefined,
};

test("config: fixture by default, cloudflare needs live switch and a real account id", () => {
  withEnv({ MIRROR_PROVIDER: undefined, MIRROR_LIVE_ENABLED: undefined }, () => {
    const c = getMirrorConfig();
    assert.equal(c.provider, "fixture");
    assert.equal(c.available, true);
  });
  withEnv({ ...CF_OK, MIRROR_LIVE_ENABLED: "false" }, () => {
    const c = getMirrorConfig();
    assert.equal(c.available, false);
    assert.match(c.reason, /MIRROR_LIVE_ENABLED/);
  });
  withEnv({ ...CF_OK, CLOUDFLARE_ACCOUNT_ID: "x".repeat(53) }, () => {
    const c = getMirrorConfig();
    assert.equal(c.available, false);
    assert.match(c.reason, /CLOUDFLARE_ACCOUNT_ID/);
  });
  withEnv(CF_OK, () => {
    const c = getMirrorConfig();
    assert.equal(c.available, true);
    assert.equal(c.model, "@cf/black-forest-labs/flux-2-klein-4b");
    const pub = publicConfig(c, 3);
    assert.equal(pub.remainingLiveCalls, c.maxLiveCalls - 3);
    assert.equal("apiToken" in pub, false, "no token in public config");
    assert.equal("accountId" in pub, false, "no account id in public config");
  });
});

test("parseReference accepts small JPEGs and rejects everything else", () => {
  const ok = parseReference(ref("p1"), "person", 500);
  assert.equal(ok.width, 400);
  assert.equal(ok.height, 500);
  const bad = [
    [null, /missing/],
    [{ ...ref("p"), id: "" }, /id/],
    [{ ...ref("p"), version: 0 }, /version/],
    [{ ...ref("p"), image: "not base64!!" }, /base64/],
    [{ ...ref("p"), image: PNG_B64 }, /JPEG/],
    [ref("p", 800, 600), /at most 500/],
  ];
  for (const [input, pattern] of bad) {
    assert.throws(() => parseReference(input, "person", 500), (e) => e instanceof MirrorError && pattern.test(e.message));
  }
});

test("outputSize keeps the person's aspect ratio in multiples of 16", () => {
  assert.deepEqual(outputSize(400, 500), { width: 816, height: 1024 });
  assert.deepEqual(outputSize(500, 281), { width: 1024, height: 576 });
});

test("job store: same key reuses the job, a different key is busy, live calls counted once", async () => {
  const store = createJobStore();
  let calls = 0;
  let release;
  const work = () => new Promise((resolve) => { calls++; release = () => resolve({ image: "x" }); });
  const a = store.runOnce("key-aaaaaaaa", work, { countsAsLiveCall: true });
  const b = store.runOnce("key-aaaaaaaa", work, { countsAsLiveCall: true });
  assert.equal(a.job, b.job);
  assert.equal(b.reused, true);
  assert.throws(() => store.runOnce("key-bbbbbbbb", work, { countsAsLiveCall: true }), { code: "busy" });
  await new Promise((r) => setImmediate(r));
  release();
  const done = await a.job.promise;
  assert.equal(done.state, "ready");
  assert.equal(calls, 1, "provider called once");
  assert.equal(store.liveCallsUsed(), 1);
  // Failures are remembered under their key.
  const f = store.runOnce("key-cccccccc", () => Promise.reject(new Error("boom")), { countsAsLiveCall: false });
  assert.equal((await f.job.promise).state, "failed");
  assert.equal(store.runOnce("key-cccccccc", work, { countsAsLiveCall: false }).reused, true);
});

test("cloudflare provider: request shape and base64 result", async () => {
  const config = withEnv(CF_OK, () => getMirrorConfig());
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ success: true, result: { image: PNG_B64 } }), { status: 200 });
  };
  const person = parseReference(ref("p1"), "person", 500);
  const garment = parseReference(ref("g1", 500, 500), "shirt", 500);
  const out = await cloudflareProvider.generate({ person, garment, width: 816, height: 1024, prompt: TRY_ON_PROMPT, config, fetchImpl });
  assert.equal(seen.url, "https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/run/@cf/black-forest-labs/flux-2-klein-4b");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers.Authorization, "Bearer test-token");
  const form = seen.init.body;
  assert.ok(form instanceof FormData);
  assert.equal(form.get("prompt"), TRY_ON_PROMPT);
  assert.equal(form.get("width"), "816");
  assert.equal(form.get("height"), "1024");
  assert.equal(form.get("input_image_0").size, person.buffer.length);
  assert.equal(form.get("input_image_1").size, garment.buffer.length);
  assert.equal(out.mimeType, "image/png");
  assert.equal(out.sample, false);
});

test("cloudflare provider: maps errors to clear codes", async () => {
  const config = withEnv(CF_OK, () => getMirrorConfig());
  const person = parseReference(ref("p1"), "person", 500);
  const garment = parseReference(ref("g1"), "shirt", 500);
  const call = (fetchImpl) => cloudflareProvider.generate({ person, garment, width: 816, height: 1024, prompt: "x", config, fetchImpl });
  const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
  const original = console.error;
  console.error = () => {};
  try {
    await assert.rejects(call(reply(401, { success: false, errors: [{ message: "Authentication error" }] })), { code: "provider_auth" });
    await assert.rejects(call(reply(404, { success: false })), { code: "provider_not_found" });
    await assert.rejects(call(reply(429, { success: false })), { code: "provider_quota" });
    await assert.rejects(call(reply(400, { success: false, errors: [{ message: "bad input" }] })), (e) => e.code === "provider_rejected" && /bad input/.test(e.message));
    await assert.rejects(call(reply(200, { success: true, result: {} })), { code: "provider_bad_response" });
    await assert.rejects(call(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }), (e) => e.code === "provider_timeout" && e.statusUnknown === true);
  } finally {
    console.error = original;
  }
});

async function withServer(router, fn) {
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  app.use("/api/mirror", router);
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/mirror`;
  try {
    return await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("route: fixture generation end to end, dedupe and validation", async () => {
  const fixtureConfig = () => withEnv({ MIRROR_PROVIDER: "fixture", MIRROR_LIVE_ENABLED: "false" }, () => getMirrorConfig());
  await withServer(createMirrorRouter({ configFn: fixtureConfig }), async (base) => {
    const cfg = await (await fetch(`${base}/config`)).json();
    assert.equal(cfg.config.provider, "fixture");
    assert.equal(cfg.config.available, true);

    const body = { requestKey: "p1@1|g1@1|v1#1", person: ref("p1"), garment: ref("g1"), consent: { accepted: true, provider: "fixture" } };
    const post = () => fetch(`${base}/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const [r1, r2] = await Promise.all([post(), post()]);
    const [j1, j2] = [await r1.json(), await r2.json()];
    assert.equal(j1.status, "ready");
    assert.equal(j1.sample, true);
    assert.equal(j1.jobId, j2.jobId, "double submit returns the same job");
    assert.equal(j1.person.id, "p1");
    assert.equal(j1.garment.version, 1);

    const bad = await fetch(`${base}/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, requestKey: "x" }) });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, "invalid_input");
  });
});

test("route: live mode needs consent and respects the live-call cap", async () => {
  const store = createJobStore();
  const liveConfig = () => withEnv({ ...CF_OK, MIRROR_MAX_LIVE_CALLS: "0" }, () => getMirrorConfig());
  await withServer(createMirrorRouter({ store, configFn: liveConfig }), async (base) => {
    const send = (extra) => fetch(`${base}/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestKey: "p1@1|g1@1|v1#1", person: ref("p1"), garment: ref("g1"), ...extra }) });
    const noConsent = await send({});
    assert.equal(noConsent.status, 403);
    assert.equal((await noConsent.json()).code, "consent_required");
    const capped = await send({ consent: { accepted: true, provider: "cloudflare" } });
    assert.equal(capped.status, 429);
    assert.equal((await capped.json()).code, "budget_exhausted");
    assert.equal(store.liveCallsUsed(), 0, "no provider call was made");
  });
});

test("route: unavailable config explains why", async () => {
  const offConfig = () => withEnv({ ...CF_OK, MIRROR_LIVE_ENABLED: "false" }, () => getMirrorConfig());
  await withServer(createMirrorRouter({ configFn: offConfig }), async (base) => {
    const res = await fetch(`${base}/generate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(res.status, 503);
    assert.match((await res.json()).message, /MIRROR_LIVE_ENABLED/);
  });
});
