const test = require("node:test");
const assert = require("node:assert/strict");
const { createGroqService, createGroqStatusProbe, callWithRetry, AiServiceError } = require("../groqService");
const { env } = require("../../config/env");

const cfg = { GROQ_API_KEY: "gsk_SECRETKEY123", GROQ_TEXT_MODEL: "t1", GROQ_VISION_MODEL: "v1", GROQ_FALLBACK_MODELS: ["t2", "t3"], GROQ_TIMEOUT_MS: 30000 };
const quiet = () => {
  const w = console.warn, e = console.error;
  console.warn = () => {};
  console.error = () => {};
  return () => { console.warn = w; console.error = e; };
};
const apiErr = (status, extra = {}) => Object.assign(new Error(`HTTP ${status}`), { status, ...extra });
const reply = (content, finish_reason = "stop") => ({ choices: [{ finish_reason, message: { content } }] });

/** Fake Groq client: records model + whether response_format was sent + the abort signal. */
function fakeClient(handler) {
  const calls = [];
  return {
    calls,
    chat: { completions: { create: async (body, opts) => { calls.push({ model: body.model, json: !!body.response_format, body, signal: opts?.signal }); return handler(body, calls.length, opts); } } },
  };
}
const svcOf = (client, over = {}) => createGroqService({ client, getEnv: () => ({ ...cfg, ...over }), sleep: async () => {} });

test("default models are ones the account lists, not the 404 ids", () => {
  assert.equal(env.GROQ_TEXT_MODEL, "openai/gpt-oss-20b");
  assert.deepEqual(env.GROQ_FALLBACK_MODELS, ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]);
  assert.ok(!env.GROQ_FALLBACK_MODELS.includes("allam-2-7b"));
  assert.equal(env.GROQ_VISION_MODEL, "qwen/qwen3.8-27b");
});

test("fallback order: preferred, then fallbacks in order, de-duplicated", async () => {
  const restore = quiet();
  try {
    const client = fakeClient(() => { throw apiErr(404); });
    await assert.rejects(svcOf(client, { GROQ_FALLBACK_MODELS: ["t2", "t1", "t3"] }).generateText("s", "u"), (e) => e.code === "AI_MODEL_UNAVAILABLE");
    assert.deepEqual(client.calls.map((c) => c.model), ["t1", "t2", "t3"]);
  } finally { restore(); }
});

test("401 stops after ONE call with AI_AUTH_FAILED (502, generic message), no other models tried", async () => {
  const logs = [];
  const w = console.warn, e0 = console.error;
  console.warn = console.error = (...a) => logs.push(a.join(" "));
  try {
    const client = fakeClient(() => { throw apiErr(401, { message: "Invalid API Key gsk_SECRETKEY123" }); });
    await assert.rejects(svcOf(client).generateText("s", "u"), (e) => {
      assert.ok(e instanceof AiServiceError);
      assert.equal(e.code, "AI_AUTH_FAILED");
      assert.equal(e.status, 502);
      assert.equal(e.upstreamStatus, 401);
      assert.ok(!/gsk_|key|groq|t1/i.test(e.message), "client-facing message must be generic");
      return true;
    });
    assert.equal(client.calls.length, 1);
  } finally { console.warn = w; console.error = e0; }
  assert.ok(logs.some((l) => /401/.test(l) && /t1/.test(l)));
  assert.ok(!logs.join("\n").includes("SECRETKEY"), "logs must not contain the key");
});

test("403 is treated like 401", async () => {
  const restore = quiet();
  try {
    const client = fakeClient(() => { throw apiErr(403); });
    await assert.rejects(svcOf(client).generateText("s", "u"), (e) => e.code === "AI_AUTH_FAILED");
    assert.equal(client.calls.length, 1);
  } finally { restore(); }
});

test("404 model_not_found moves to the next model and reports the one that answered", async () => {
  const restore = quiet();
  try {
    const client = fakeClient((b) => { if (b.model === "t1") throw apiErr(404, { error: { error: { code: "model_not_found" } } }); return reply('{"a":1}'); });
    const out = await svcOf(client).generateText("s", "u");
    assert.deepEqual(out, { data: { a: 1 }, model: "t2" });
    assert.deepEqual(client.calls.map((c) => c.model), ["t1", "t2"]);
  } finally { restore(); }
});

test("429 retry is bounded: one retry per model, waits honour retry-after but are capped at 10s", async () => {
  const restore = quiet();
  try {
    const waits = [];
    const client = fakeClient(() => { throw apiErr(429, { headers: { "retry-after": "9999" } }); });
    const svc = createGroqService({ client, getEnv: () => cfg, sleep: async (ms) => waits.push(ms) });
    await assert.rejects(svc.generateText("s", "u"), (e) => e.code === "AI_RATE_LIMITED" && e.status === 429);
    assert.equal(client.calls.length, 6); // 3 models x (1 try + 1 retry)
    assert.deepEqual(waits, [10000, 10000, 10000]);
  } finally { restore(); }
});

test("external abort cancels the in-flight request (even for a client that ignores the signal) and stops", async () => {
  const restore = quiet();
  try {
    const ctl = new AbortController();
    const client = fakeClient(() => new Promise(() => {})); // never settles, ignores signal
    const p = svcOf(client).generateText("s", "u", { signal: ctl.signal });
    await new Promise((r) => setImmediate(r));
    const sig = client.calls[0].signal;
    assert.equal(sig.aborted, false);
    ctl.abort();
    await assert.rejects(p, (e) => e.code === "AI_ABORTED");
    assert.equal(sig.aborted, true, "the signal handed to the HTTP client was aborted");
    assert.equal(client.calls.length, 1, "no fallback after cancellation");
  } finally { restore(); }
});

test("an already-aborted signal makes no upstream call", async () => {
  const ctl = new AbortController();
  ctl.abort();
  const client = fakeClient(() => reply("{}"));
  await assert.rejects(svcOf(client).generateText("s", "u", { signal: ctl.signal }), (e) => e.code === "AI_ABORTED");
  assert.equal(client.calls.length, 0);
});

test("timeout aborts the underlying request and moves on", async () => {
  const restore = quiet();
  try {
    const client = fakeClient((b, n, opts) => (n === 1 ? new Promise((_, rej) => opts.signal.addEventListener("abort", () => rej(new Error("aborted")))) : reply('{"ok":1}')));
    const out = await callWithRetry(async (model, signal) => {
      const r = await client.chat.completions.create({ model }, { signal });
      return r;
    }, "t1", ["t2"], { timeoutMs: 30, budgetMs: 5000 });
    assert.equal(out.model, "t2");
    assert.equal(client.calls[0].signal.aborted, true);
  } finally { restore(); }
});

test("timeout on every model surfaces AI_TIMEOUT (504)", async () => {
  const restore = quiet();
  try {
    await assert.rejects(
      callWithRetry(() => new Promise(() => {}), "t1", [], { timeoutMs: 20 }),
      (e) => e.code === "AI_TIMEOUT" && e.status === 504
    );
  } finally { restore(); }
});

test("malformed, truncated and empty completions are AI_BAD_RESPONSE (never a crash)", async () => {
  const restore = quiet();
  try {
    const cases = [
      reply("not json"),
      reply('{"a": [1, 2'),
      reply('{"a":1}', "length"), // truncated by max_tokens even though it parses
      reply(""),
      reply(null),
      { choices: [] },
      {},
      null,
    ];
    for (const c of cases) {
      const client = fakeClient(() => c);
      await assert.rejects(svcOf(client, { GROQ_FALLBACK_MODELS: [] }).generateText("s", "u"), (e) => e instanceof AiServiceError && e.code === "AI_BAD_RESPONSE", JSON.stringify(c));
    }
  } finally { restore(); }
});

test("a bad response from one model falls back to the next", async () => {
  const restore = quiet();
  try {
    const client = fakeClient((b) => (b.model === "t1" ? reply("garbage") : reply('{"ok":true}')));
    assert.equal((await svcOf(client).generateText("s", "u")).model, "t2");
  } finally { restore(); }
});

test("JSON mode rejected by the model: retried once on the same model without response_format", async () => {
  const restore = quiet();
  try {
    const client = fakeClient((b) => { if (b.response_format) throw apiErr(400, { error: { error: { code: "json_validate_failed", message: "Failed to generate JSON" } } }); return reply('```json\n{"ok":1}\n```'); });
    const out = await svcOf(client).generateText("s", "u");
    assert.deepEqual(out, { data: { ok: 1 }, model: "t1" });
    assert.deepEqual(client.calls.map((c) => [c.model, c.json]), [["t1", true], ["t1", false]]);
  } finally { restore(); }
});

test("gpt-oss models get low reasoning effort; others get no extra params", async () => {
  const a = fakeClient(() => reply("{}"));
  await svcOf(a, { GROQ_TEXT_MODEL: "openai/gpt-oss-20b" }).generateText("s", "u");
  assert.equal(a.calls[0].body.reasoning_effort, "low");
  const b = fakeClient(() => reply("{}"));
  await svcOf(b, { GROQ_TEXT_MODEL: "qwen/qwen3.8-27b" }).generateText("s", "u");
  assert.equal(b.calls[0].body.reasoning_effort, undefined);
});

test("vision: a 400 'does not support images' is a truthful AI_VISION_UNAVAILABLE and never falls back", async () => {
  const restore = quiet();
  try {
    const client = fakeClient(() => { throw apiErr(400, { error: { error: { message: "This model does not support image inputs" } } }); });
    await assert.rejects(svcOf(client).generateVision("s", "u", "QUJD"), (e) => e.code === "AI_VISION_UNAVAILABLE" && e.status === 503 && e.model === "v1");
    assert.deepEqual(client.calls.map((c) => c.model), ["v1"], "text models must never receive the image");
  } finally { restore(); }
});

test("vision: model_not_found is AI_VISION_UNAVAILABLE, not AI_MODEL_UNAVAILABLE", async () => {
  const restore = quiet();
  try {
    const client = fakeClient(() => { throw apiErr(404); });
    await assert.rejects(svcOf(client).generateVision("s", "u", "QUJD"), (e) => e.code === "AI_VISION_UNAVAILABLE");
    assert.equal(client.calls.length, 1);
  } finally { restore(); }
});

test("vision: an unrelated 400 (e.g. image too large) is NOT reported as 'vision unavailable'", async () => {
  const restore = quiet();
  try {
    const client = fakeClient(() => { throw apiErr(400, { error: { error: { message: "Request too large for image payload" } } }); });
    await assert.rejects(svcOf(client).generateVision("s", "u", "QUJD"), (e) => e.code === "AI_UPSTREAM_ERROR");
  } finally { restore(); }
});

test("vision 401 stops with AI_AUTH_FAILED", async () => {
  const restore = quiet();
  try {
    const client = fakeClient(() => { throw apiErr(401); });
    await assert.rejects(svcOf(client).generateVision("s", "u", "QUJD"), (e) => e.code === "AI_AUTH_FAILED");
  } finally { restore(); }
});

test("back-compat helpers still resolve the parsed object and accept an optional signal", async () => {
  const client = fakeClient(() => reply('{"x":1}'));
  const svc = svcOf(client);
  assert.deepEqual(await svc.getStyleRecommendations("s", "u"), { x: 1 });
  assert.deepEqual(await svc.analyzeImageWithVision("s", "u", "QUJD", "image/png"), { x: 1 });
  assert.deepEqual(await svc.getStyleRecommendations("s", "u", { signal: new AbortController().signal }), { x: 1 });
});

// ── getGroqStatus ─────────────────────────────────────────────────────────────

function fakeFetch(handler) {
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init }); return handler(url, init, calls.length); };
  f.calls = calls;
  return f;
}
const modelsResponse = (ids, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => ({ data: ids.map((id) => ({ id })) }) });

test("getGroqStatus: reports availability, is cached for 10 minutes, and never exposes the key", async () => {
  let t = 1_000_000;
  const f = fakeFetch(() => modelsResponse(["t1", "other"]));
  const get = createGroqStatusProbe({ fetchImpl: f, getEnv: () => cfg, now: () => t });
  const a = await get();
  assert.equal(a.configured, true);
  assert.equal(a.keyValid, true);
  assert.deepEqual(a.textModel, { id: "t1", available: true });
  assert.deepEqual(a.visionModel, { id: "v1", available: false });
  assert.ok(typeof a.checkedAt === "string");
  assert.ok(!JSON.stringify(a).includes("SECRETKEY"));
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, "https://api.groq.com/openai/v1/models");
  assert.equal(f.calls[0].init.method, "GET");
  assert.ok(f.calls[0].init.signal, "request has a timeout signal");

  t += 9 * 60 * 1000;
  a.keyValid = "mutated";
  const b = await get();
  assert.equal(b.keyValid, true, "callers cannot corrupt the cache");
  assert.equal(f.calls.length, 1, "served from cache inside 10 minutes");

  t += 2 * 60 * 1000;
  await get();
  assert.equal(f.calls.length, 2, "refreshed after the TTL");
});

test("getGroqStatus: concurrent callers share one request", async () => {
  const f = fakeFetch(() => modelsResponse(["t1", "v1"]));
  const get = createGroqStatusProbe({ fetchImpl: f, getEnv: () => cfg });
  const [a, b] = await Promise.all([get(), get()]);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(a, b);
});

test("getGroqStatus: 401 => keyValid false; network failure / 500 => unknown; no key => no request", async () => {
  const restore = quiet();
  try {
    const f401 = fakeFetch(() => ({ ok: false, status: 401, json: async () => ({}) }));
    const s401 = await createGroqStatusProbe({ fetchImpl: f401, getEnv: () => cfg })();
    assert.equal(s401.keyValid, false);
    assert.equal(s401.textModel.available, null);

    const fNet = fakeFetch(() => { throw Object.assign(new Error("ECONNRESET with gsk_SECRETKEY123"), { name: "TypeError" }); });
    const sNet = await createGroqStatusProbe({ fetchImpl: fNet, getEnv: () => cfg })();
    assert.equal(sNet.keyValid, "unknown");
    assert.ok(!JSON.stringify(sNet).includes("SECRETKEY"));

    const f500 = fakeFetch(() => ({ ok: false, status: 500, json: async () => ({}) }));
    assert.equal((await createGroqStatusProbe({ fetchImpl: f500, getEnv: () => cfg })()).keyValid, "unknown");

    const fNone = fakeFetch(() => modelsResponse([]));
    const sNone = await createGroqStatusProbe({ fetchImpl: fNone, getEnv: () => ({ ...cfg, GROQ_API_KEY: "" }) })();
    assert.equal(sNone.configured, false);
    assert.equal(fNone.calls.length, 0);
  } finally { restore(); }
});

test("getGroqStatus: probe is not run at import time", () => {
  // Requiring the module (done at the top of this file) must not have made a network call or thrown without a key.
  assert.equal(typeof require("../groqService").getGroqStatus, "function");
});
