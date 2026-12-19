/**
 * S-FIX2 (live evaluation finding): Groq answered 429 for 22 of 40 attempts and the structured route retried each
 * 429 once, doubling the attempts during throttling. Optional interpretation calls now opt out of the retry.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createGroqService, AiServiceError, retryAfterMsOf } = require("../groqService");

const cfg = { GROQ_API_KEY: "gsk_SECRETKEY123", GROQ_TEXT_MODEL: "t1", GROQ_VISION_MODEL: "v1", GROQ_FALLBACK_MODELS: [], GROQ_TIMEOUT_MS: 30000 };
const apiErr = (status, extra = {}) => Object.assign(new Error(`HTTP ${status}`), { status, ...extra });
const SCHEMA = { type: "object", properties: { a: { type: "string" } }, required: ["a"], additionalProperties: false };
const ok = { choices: [{ finish_reason: "stop", message: { content: '{"a":"ok"}' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
const args = (extra = {}) => ({ model: "openai/gpt-oss-20b", system: "sys", user: "usr", schema: SCHEMA, ...extra });

function setup(handler) {
  const calls = [];
  const sleeps = [];
  const client = { chat: { completions: { create: async (body) => { calls.push(body); return handler(calls.length); } } } };
  const svc = createGroqService({ client, getEnv: () => cfg, sleep: async (ms) => { sleeps.push(ms); } });
  return { svc, calls, sleeps };
}
const quiet = () => {
  const w = console.warn;
  console.warn = () => {};
  return () => { console.warn = w; };
};

test("retryOnRateLimit:false makes exactly ONE attempt on a 429 and reports AI_RATE_LIMITED with the provider's retry-after", async () => {
  const restore = quiet();
  try {
    const { svc, calls, sleeps } = setup(() => { throw apiErr(429, { headers: { "retry-after": "7" } }); });
    await assert.rejects(svc.getStructuredJson(args({ retryOnRateLimit: false })), (e) => e instanceof AiServiceError && e.code === "AI_RATE_LIMITED" && e.status === 429 && e.retryAfterMs === 7000);
    assert.equal(calls.length, 1, "no retry");
    assert.deepEqual(sleeps, [], "no wait either");
  } finally { restore(); }
});

test("other callers keep the single bounded retry (default retryOnRateLimit is true)", async () => {
  const restore = quiet();
  try {
    const flaky = setup((n) => { if (n === 1) throw apiErr(429, { headers: { "retry-after": "1" } }); return ok; });
    const out = await flaky.svc.getStructuredJson(args());
    assert.deepEqual(out.value, { a: "ok" });
    assert.equal(flaky.calls.length, 2);
    assert.deepEqual(flaky.sleeps, [1000]);

    const explicit = setup((n) => { if (n === 1) throw apiErr(429, { headers: { "retry-after": "1" } }); return ok; });
    await explicit.svc.getStructuredJson(args({ retryOnRateLimit: true }));
    assert.equal(explicit.calls.length, 2);

    const always = setup(() => { throw apiErr(429, { headers: { "retry-after": "1" } }); });
    await assert.rejects(always.svc.getStructuredJson(args()), (e) => e.code === "AI_RATE_LIMITED");
    assert.equal(always.calls.length, 2, "one retry, never more");
  } finally { restore(); }
});

test("retryAfterMsOf reads the header or the 'try again in Xs' hint, uncapped, and null when the provider said nothing", () => {
  assert.equal(retryAfterMsOf({ headers: { "retry-after": "30" } }), 30000);
  assert.equal(retryAfterMsOf({ headers: { get: (k) => (k === "retry-after" ? "4" : null) } }), 4000);
  assert.equal(retryAfterMsOf({ message: "Rate limit reached. Please try again in 7.5s." }), 7700);
  assert.equal(retryAfterMsOf({ message: "busy" }), null);
  assert.equal(retryAfterMsOf(null), null);
});
