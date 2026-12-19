/**
 * S-FIX2 (live evaluation finding): during throttling every message re-asked a 429-ing provider (and the structured
 * route retried each 429 once). One 429 on the interpretation route now opens a cooldown: the next messages are
 * answered by the rules with no provider call, and the model is asked again only after the cooldown.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createLlm } = require("../llm");
const { createGroqService } = require("../../groqService");
const { interpretMessage, resetEscalationBudget, dailyBudget } = require("../intelligence/interpret");

const cfg = { GROQ_API_KEY: "gsk_SECRETKEY123", GROQ_TEXT_MODEL: "t1", GROQ_VISION_MODEL: "v1", GROQ_FALLBACK_MODELS: [], GROQ_TIMEOUT_MS: 30000 };
const apiErr = (status, extra = {}) => Object.assign(new Error(`HTTP ${status}`), { status, ...extra });
const quiet = () => {
  const w = console.warn;
  console.warn = () => {};
  return () => { console.warn = w; };
};

/** The real structured route (groqService) over a fake Groq client, behind the real llm layer, on a fake clock. */
function rig({ handler, llmOpts = {} }) {
  const calls = [];
  const sleeps = [];
  const client = { chat: { completions: { create: async (body) => { calls.push(body); return handler(calls.length); } } } };
  const svc = createGroqService({ client, getEnv: () => cfg, sleep: async (ms) => { sleeps.push(ms); } });
  const clock = { t: 1_000_000 };
  const llm = createLlm({ enabled: true, structuredCall: (a) => svc.getStructuredJson(a), now: () => clock.t, ...llmOpts });
  return { llm, calls, sleeps, clock };
}
const ask = (llm) => llm.interpretR({ system: "s", user: "u", schema: { type: "object", properties: {}, required: [], additionalProperties: false }, schemaName: "x" });
const MODEL_OK = { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ intent: "unclear" }) } }], usage: {} };

test("one 429 is exactly one provider attempt (no structured retry) and reports rate_limited", async () => {
  const restore = quiet();
  try {
    const r = rig({ handler: () => { throw apiErr(429, { headers: { "retry-after": "2" } }); } });
    const out = await ask(r.llm);
    assert.equal(out.value, null);
    assert.equal(out.reason, "rate_limited");
    assert.equal(r.calls.length, 1, "exactly one attempt");
    assert.deepEqual(r.sleeps, [], "no retry wait");
  } finally { restore(); }
});

test("while the provider's retry-after cooldown is open the next calls make ZERO attempts; after it, the model is asked again", async () => {
  const restore = quiet();
  try {
    const r = rig({ handler: (n) => { if (n === 1) throw apiErr(429, { headers: { "retry-after": "2" } }); return MODEL_OK; } });
    assert.equal((await ask(r.llm)).reason, "rate_limited");
    assert.equal(r.calls.length, 1);

    r.clock.t += 1500; // inside the 2 s cooldown
    const during = await ask(r.llm);
    assert.deepEqual([during.value, during.reason], [null, "rate_limited"]);
    assert.equal(r.calls.length, 1, "no provider call inside the cooldown");
    assert.deepEqual(r.llm.status(), { available: false, reason: "rate_limited" }, "the layer says so honestly");

    r.clock.t += 600; // past it
    assert.deepEqual(r.llm.status(), { available: true, reason: "ok" });
    const after = await ask(r.llm);
    assert.equal(after.reason, "ok");
    assert.equal(r.calls.length, 2, "asked again after the cooldown");
  } finally { restore(); }
});

test("the cooldown is 10 s when the provider gave no retry-after, and never longer than 60 s", async () => {
  const restore = quiet();
  try {
    const noHint = rig({ handler: () => { throw apiErr(429); } });
    await ask(noHint.llm);
    noHint.clock.t += 9_900;
    assert.equal((await ask(noHint.llm)).reason, "rate_limited");
    assert.equal(noHint.calls.length, 1);
    noHint.clock.t += 200; // 10.1 s
    await ask(noHint.llm);
    assert.equal(noHint.calls.length, 2, "10 s default elapsed");

    const huge = rig({ handler: () => { throw apiErr(429, { headers: { "retry-after": "3600" } }); } });
    await ask(huge.llm);
    huge.clock.t += 59_000;
    await ask(huge.llm);
    assert.equal(huge.calls.length, 1, "still cooling at 59 s");
    huge.clock.t += 2_000; // 61 s: the 60 s cap, not the hour the provider asked for
    await ask(huge.llm);
    assert.equal(huge.calls.length, 2);
  } finally { restore(); }
});

test("a 429 does not trip the failure breaker or touch the text calls", async () => {
  const restore = quiet();
  try {
    const phrased = [];
    const r = rig({ handler: () => { throw apiErr(429, { headers: { "retry-after": "1" } }); }, llmOpts: { failureLimit: 1, call: async () => { phrased.push(1); return { reply: "A short friendly reply for you." }; } } });
    await ask(r.llm);
    r.clock.t += 5_000;
    // the failure breaker (limit 1) would be open if the 429 had counted as a failure; the text path still works
    const t = await r.llm.phraseR({ draft: "Hello there", language: "en", facts: { allowedNumbers: [], looks: [] } });
    assert.equal(t.text, "A short friendly reply for you.");
    assert.equal(phrased.length, 1);
  } finally { restore(); }
});

test("interpretMessage: a throttled provider falls back to the rules with ai.reason rate_limited, and the cooldown costs no daily budget", async () => {
  const restore = quiet();
  resetEscalationBudget();
  try {
    const r = rig({ handler: () => { throw apiErr(429, { headers: { "retry-after": "5" } }); } });
    const first = await interpretMessage({ message: "Something nice for a date night?", state: {}, language: "en", llm: r.llm });
    assert.equal(first.source, "deterministic");
    assert.equal(first.ai.attempted, true);
    assert.equal(first.ai.reason, "rate_limited");
    assert.equal(first.ai.used, false);
    assert.ok(first.patch && first.patch.intent, "the deterministic patch still answers");
    const usedAfterFirst = dailyBudget().used;
    assert.equal(r.calls.length, 1);

    const second = await interpretMessage({ message: "Something nice for a date night?", state: {}, language: "en", llm: r.llm });
    assert.equal(second.source, "deterministic");
    assert.equal(second.ai.attempted, false, "no attempt during the cooldown");
    assert.equal(second.ai.reason, "rate_limited");
    assert.equal(r.calls.length, 1, "zero provider calls");
    assert.equal(dailyBudget().used, usedAfterFirst, "a skipped call is not charged to the daily budget");
  } finally { restore(); resetEscalationBudget(); }
});
