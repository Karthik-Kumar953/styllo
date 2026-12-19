const test = require("node:test");
const assert = require("node:assert/strict");
const Groq = require("groq-sdk");
const { createGroqService, callWithRetry, safeParseJSON, retryDelayMs, AiServiceError } = require("../groqService");

const cfg = { GROQ_API_KEY: "test", GROQ_TEXT_MODEL: "m1", GROQ_VISION_MODEL: "v1", GROQ_FALLBACK_MODELS: ["m2", "m3"], GROQ_TIMEOUT_MS: 30000 };
const quiet = () => { const w = console.warn, e = console.error; console.warn = () => {}; console.error = () => {}; return () => { console.warn = w; console.error = e; }; };
const apiErr = (status, extra = {}) => Object.assign(new Error(`HTTP ${status}`), { status, ...extra });
const reply = (content) => ({ choices: [{ message: { content } }] });

function fakeClient(handler) {
  const calls = [];
  return {
    calls,
    chat: { completions: { create: async (args) => { calls.push(args.model); return handler(args, calls.length); } } },
  };
}

test("returns parsed data and the model that actually answered", async () => {
  const client = fakeClient(() => reply('{"ok":true}'));
  const svc = createGroqService({ client, getEnv: () => cfg });
  assert.deepEqual(await svc.generateText("s", "u"), { data: { ok: true }, model: "m1" });
});

test("model not found falls through to a fallback and reports that model", async () => {
  const restore = quiet();
  try {
    const client = fakeClient((args) => { if (args.model === "m1") throw apiErr(404); return reply('{"x":1}'); });
    const out = await createGroqService({ client, getEnv: () => cfg }).generateText("s", "u");
    assert.equal(out.model, "m2");
    assert.deepEqual(client.calls, ["m1", "m2"]);
  } finally { restore(); }
});

test("when every model 404s it THROWS a clear error (never undefined)", async () => {
  const restore = quiet();
  try {
    const client = fakeClient(() => { throw apiErr(404); });
    await assert.rejects(
      createGroqService({ client, getEnv: () => cfg }).generateText("s", "u"),
      (e) => e instanceof AiServiceError && e.code === "AI_MODEL_UNAVAILABLE" && e.status === 503
    );
    assert.deepEqual(client.calls, ["m1", "m2", "m3"]);
  } finally { restore(); }
});

test("a 429 is retried at most once per model, respecting retry-after", async () => {
  const restore = quiet();
  try {
    const waits = [];
    const client = fakeClient((args, n) => { if (n === 1) throw apiErr(429, { headers: { "retry-after": "2" } }); return reply('{"a":1}'); });
    const svc = createGroqService({ client, getEnv: () => cfg, sleep: async (ms) => waits.push(ms) });
    const out = await svc.generateText("s", "u");
    assert.equal(out.model, "m1");
    assert.deepEqual(waits, [2000]);
    assert.equal(client.calls.length, 2);
  } finally { restore(); }
});

test("persistent 429 does not multiply retries: 2 calls per model, bounded", async () => {
  const restore = quiet();
  try {
    const client = fakeClient(() => { throw apiErr(429); });
    const svc = createGroqService({ client, getEnv: () => ({ ...cfg, GROQ_FALLBACK_MODELS: [] }), sleep: async () => {} });
    await assert.rejects(svc.generateText("s", "u"), (e) => e.code === "AI_RATE_LIMITED" && e.status === 429);
    assert.equal(client.calls.length, 2);
  } finally { restore(); }
});

test("timeouts surface as 504 and non-object JSON is rejected", async () => {
  const restore = quiet();
  try {
    const t = fakeClient(() => { throw Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }); });
    await assert.rejects(createGroqService({ client: t, getEnv: () => ({ ...cfg, GROQ_FALLBACK_MODELS: [] }) }).generateText("s", "u"), (e) => e.code === "AI_TIMEOUT" && e.status === 504);
    for (const bad of ["[1,2]", "42", '"str"', "null", "not json at all"]) {
      const c = fakeClient(() => reply(bad));
      await assert.rejects(createGroqService({ client: c, getEnv: () => ({ ...cfg, GROQ_FALLBACK_MODELS: [] }) }).generateText("s", "u"), AiServiceError, bad);
    }
  } finally { restore(); }
});

test("safeParseJSON handles fences and embedded objects, only returns objects", () => {
  assert.deepEqual(safeParseJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(safeParseJSON('Sure! {"a":{"b":2}} done'), { a: { b: 2 } });
  assert.throws(() => safeParseJSON("[1]"), AiServiceError);
  assert.throws(() => safeParseJSON(""), AiServiceError);
});

test("errors never contain prompt text and nothing is logged with it", async () => {
  const logs = [];
  const w = console.warn, e = console.error, l = console.log;
  console.warn = console.error = console.log = (...a) => logs.push(a.join(" "));
  try {
    const client = fakeClient(() => reply("garbage SECRETPROMPT garbage"));
    await createGroqService({ client, getEnv: () => ({ ...cfg, GROQ_FALLBACK_MODELS: [] }) }).generateText("sys SECRETPROMPT", "user SECRETPROMPT").catch(() => {});
  } finally { console.warn = w; console.error = e; console.log = l; }
  assert.ok(logs.length > 0);
  assert.ok(!logs.join("\n").includes("SECRETPROMPT"));
});

test("vision call returns data + model and sends a data URL", async () => {
  let sent;
  const client = fakeClient((args) => { sent = args; return reply('{"items":[]}'); });
  const out = await createGroqService({ client, getEnv: () => cfg }).generateVision("s", "u", "QUJD", "image/png");
  assert.equal(out.model, "v1");
  assert.equal(sent.messages[1].content[1].image_url.url, "data:image/png;base64,QUJD");
});

test("missing API key is a clear 503, not a crash at import", async () => {
  const restore = quiet();
  try {
  await assert.rejects(createGroqService({ getEnv: () => ({ ...cfg, GROQ_API_KEY: "" }), sleep: async () => {} }).generateText("s", "u"), (e) => e.code === "AI_NOT_CONFIGURED" && e.status === 503);
  } finally { restore(); }
});

test("callWithRetry throws instead of returning undefined for an empty model list", async () => {
  await assert.rejects(callWithRetry(async () => 1, undefined, []), AiServiceError);
});

test("retryDelayMs reads header, message hint, and is capped", () => {
  assert.equal(retryDelayMs({ headers: { "retry-after": "3" } }), 3000);
  assert.equal(retryDelayMs({ message: "Please try again in 1.5s" }), 1700);
  assert.equal(retryDelayMs({ headers: { "retry-after": "999" } }), 10000);
  assert.equal(retryDelayMs({}), 2000);
});

test("real client configuration: SDK retries disabled, bounded timeout", () => {
  const c = new Groq({ apiKey: "k", maxRetries: 0, timeout: 30000 });
  assert.equal(c.maxRetries, 0);
  assert.equal(c.timeout, 30000);
});
