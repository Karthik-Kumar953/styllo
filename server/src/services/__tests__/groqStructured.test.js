const test = require("node:test");
const assert = require("node:assert/strict");
const { createGroqService, AiServiceError } = require("../groqService");

const cfg = { GROQ_API_KEY: "gsk_SECRETKEY123", GROQ_TEXT_MODEL: "t1", GROQ_VISION_MODEL: "v1", GROQ_FALLBACK_MODELS: ["t2", "t3"], GROQ_TIMEOUT_MS: 30000 };
const apiErr = (status, extra = {}) => Object.assign(new Error(`HTTP ${status}`), { status, ...extra });
const reply = (content, finish_reason = "stop", usage = { prompt_tokens: 120, completion_tokens: 40 }) => ({ choices: [{ finish_reason, message: { content } }], usage });
const SCHEMA = { type: "object", properties: { a: { type: "string" } }, required: ["a"], additionalProperties: false };

function fakeClient(handler) {
  const calls = [];
  return {
    calls,
    chat: { completions: { create: async (body, opts) => { calls.push({ body, signal: opts?.signal }); return handler(body, calls.length, opts); } } },
  };
}
const svcOf = (client, over = {}, sleeps = []) => createGroqService({ client, getEnv: () => ({ ...cfg, ...over }), sleep: async (ms) => { sleeps.push(ms); } });
const args = (extra = {}) => ({ model: "openai/gpt-oss-20b", system: "sys", user: "usr", schema: SCHEMA, schemaName: "unit_schema", ...extra });

function captureLogs() {
  const logs = [];
  const w = console.warn;
  const e = console.error;
  console.warn = console.error = (...a) => logs.push(a.join(" "));
  return { logs, restore: () => { console.warn = w; console.error = e; } };
}

test("forwards a strict json_schema response_format to ONE explicit model and returns value, model and usage", async () => {
  const client = fakeClient(() => reply('{"a":"x"}'));
  const out = await svcOf(client).getStructuredJson(args());
  assert.deepEqual(out.value, { a: "x" });
  assert.equal(out.model, "openai/gpt-oss-20b");
  assert.deepEqual(out.usage, { prompt_tokens: 120, completion_tokens: 40 });
  assert.equal(client.calls.length, 1);
  const body = client.calls[0].body;
  assert.equal(body.model, "openai/gpt-oss-20b");
  assert.deepEqual(body.response_format, { type: "json_schema", json_schema: { name: "unit_schema", strict: true, schema: SCHEMA } });
  assert.equal(body.temperature, 0);
  assert.equal(body.messages[0].role, "system");
  assert.equal(body.reasoning_effort, "low");
  assert.ok(client.calls[0].signal instanceof AbortSignal, "the request must carry an abort signal");
});

test("never uses the generic fallback chain: 404 is AI_STRUCTURED_UNSUPPORTED after exactly one call", async () => {
  const { restore } = captureLogs();
  try {
    const client = fakeClient(() => { throw apiErr(404); });
    await assert.rejects(svcOf(client).getStructuredJson(args()), (e) => e instanceof AiServiceError && e.code === "AI_STRUCTURED_UNSUPPORTED" && e.status === 503);
    assert.equal(client.calls.length, 1);
    assert.deepEqual(client.calls.map((c) => c.body.model), ["openai/gpt-oss-20b"], "no fallback model may be tried");
  } finally { restore(); }
});

test("a 400 that says the schema / response_format is unsupported is AI_STRUCTURED_UNSUPPORTED, not a fallback", async () => {
  const { restore } = captureLogs();
  try {
    const client = fakeClient(() => { throw apiErr(400, { error: { error: { message: "response_format json_schema is not supported with this model" } } }); });
    await assert.rejects(svcOf(client).getStructuredJson(args()), (e) => e.code === "AI_STRUCTURED_UNSUPPORTED");
    assert.equal(client.calls.length, 1);
  } finally { restore(); }
});

test("401 and 403 stop at once with AI_AUTH_FAILED; logs carry status and model only", async () => {
  for (const status of [401, 403]) {
    const { logs, restore } = captureLogs();
    try {
      const client = fakeClient(() => { throw apiErr(status, { message: "Invalid API Key gsk_SECRETKEY123", error: { error: { message: "PROVIDER-BODY-DETAIL" } } }); });
      await assert.rejects(svcOf(client).getStructuredJson(args()), (e) => {
        assert.equal(e.code, "AI_AUTH_FAILED");
        assert.equal(e.status, 502);
        assert.equal(e.upstreamStatus, status);
        assert.ok(!/gsk_|key|groq|PROVIDER/i.test(e.message), "client-facing message must be generic");
        return true;
      });
      assert.equal(client.calls.length, 1);
    } finally { restore(); }
    const text = logs.join("\n");
    assert.ok(text.includes(String(status)));
    assert.ok(!/SECRETKEY|PROVIDER-BODY/.test(text), "logs must not contain keys or provider bodies");
  }
});

test("429 is retried at most ONCE, honouring retry-after, then reported", async () => {
  const { restore } = captureLogs();
  try {
    const sleeps = [];
    let n = 0;
    const flaky = fakeClient(() => { n += 1; if (n === 1) throw apiErr(429, { headers: { "retry-after": "1" } }); return reply('{"a":"ok"}'); });
    const out = await svcOf(flaky, {}, sleeps).getStructuredJson(args());
    assert.deepEqual(out.value, { a: "ok" });
    assert.equal(flaky.calls.length, 2);
    assert.deepEqual(sleeps, [1000]);

    const always = fakeClient(() => { throw apiErr(429, { headers: { "retry-after": "1" } }); });
    await assert.rejects(svcOf(always, {}, []).getStructuredJson(args()), (e) => e.code === "AI_RATE_LIMITED");
    assert.equal(always.calls.length, 2, "one retry, never more");
    assert.deepEqual(always.calls.map((c) => c.body.model), ["openai/gpt-oss-20b", "openai/gpt-oss-20b"], "the retry stays on the same model");
  } finally { restore(); }
});

test("429 is not retried when the remaining time budget is shorter than the retry delay", async () => {
  const { restore } = captureLogs();
  try {
    const client = fakeClient(() => { throw apiErr(429, { headers: { "retry-after": "5" } }); });
    await assert.rejects(svcOf(client).getStructuredJson(args({ timeoutMs: 1500 })), (e) => e.code === "AI_RATE_LIMITED");
    assert.equal(client.calls.length, 1);
  } finally { restore(); }
});

test("a signal aborted before the call sends nothing; aborting mid-flight really aborts the HTTP request", async () => {
  const pre = new AbortController();
  pre.abort();
  const never = fakeClient(() => reply("{}"));
  await assert.rejects(svcOf(never).getStructuredJson(args({ signal: pre.signal })), (e) => e.code === "AI_ABORTED");
  assert.equal(never.calls.length, 0);

  const ctl = new AbortController();
  let reqSignal;
  const hanging = fakeClient((_b, _n, opts) => { reqSignal = opts.signal; return new Promise(() => {}); });
  const p = svcOf(hanging).getStructuredJson(args({ signal: ctl.signal }));
  setTimeout(() => ctl.abort(), 10);
  await assert.rejects(p, (e) => e.code === "AI_ABORTED");
  assert.equal(reqSignal.aborted, true, "the in-flight request signal must be aborted");
});

test("a request that outlives timeoutMs is aborted and reported as AI_TIMEOUT", async () => {
  const { restore } = captureLogs();
  try {
    let reqSignal;
    const hanging = fakeClient((_b, _n, opts) => { reqSignal = opts.signal; return new Promise(() => {}); });
    await assert.rejects(svcOf(hanging).getStructuredJson(args({ timeoutMs: 30 })), (e) => e.code === "AI_TIMEOUT" && e.status === 504);
    assert.equal(reqSignal.aborted, true);
    assert.equal(hanging.calls.length, 1);
  } finally { restore(); }
});

test("truncated, empty or non-JSON output is AI_BAD_RESPONSE and is not retried", async () => {
  for (const r of [reply('{"a":'), reply("", "stop"), reply('{"a":"x"}', "length"), reply("not json at all")]) {
    const client = fakeClient(() => r);
    await assert.rejects(svcOf(client).getStructuredJson(args()), (e) => e.code === "AI_BAD_RESPONSE");
    assert.equal(client.calls.length, 1);
  }
});

test("a missing key is AI_NOT_CONFIGURED; malformed requests are rejected before any call", async () => {
  const svc = createGroqService({ getEnv: () => ({ ...cfg, GROQ_API_KEY: "" }) });
  await assert.rejects(svc.getStructuredJson(args()), (e) => e.code === "AI_NOT_CONFIGURED");
  const client = fakeClient(() => reply("{}"));
  await assert.rejects(svcOf(client).getStructuredJson({ model: "m", system: "s", user: "u" }), (e) => e.code === "AI_BAD_REQUEST");
  assert.equal(client.calls.length, 0);
});

test("generateText and the other exports are unchanged", async () => {
  const mod = require("../groqService");
  for (const name of ["generateText", "generateVision", "getStyleRecommendations", "analyzeImageWithVision", "createGroqService", "AiServiceError", "getGroqStatus", "createGroqStatusProbe", "callWithRetry", "safeParseJSON", "retryDelayMs", "getStructuredJson"]) {
    assert.ok(mod[name], `${name} must still be exported`);
  }
  const client = fakeClient((body) => { assert.deepEqual(body.response_format, { type: "json_object" }); return reply('{"x":1}'); });
  const out = await svcOf(client).generateText("s", "u");
  assert.deepEqual(out.data, { x: 1 });
});
