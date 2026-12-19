const test = require("node:test");
const assert = require("node:assert/strict");
const caps = require("../../config/modelCapabilities");

test("the manifest covers the three Groq models with documented prices and strict-schema status", () => {
  const ids = caps.MODELS.map((m) => m.id);
  assert.deepEqual(ids, ["openai/gpt-oss-20b", "openai/gpt-oss-120b", "qwen/qwen3.8-27b"]);
  const by = Object.fromEntries(caps.MODELS.map((m) => [m.id, m]));
  assert.deepEqual(by["openai/gpt-oss-20b"].price, { inPerM: 0.17, outPerM: 0.36 });
  assert.deepEqual(by["openai/gpt-oss-120b"].price, { inPerM: 0.33, outPerM: 0.71 });
  assert.deepEqual(by["qwen/qwen3.8-27b"].price, { inPerM: 0.8, outPerM: 4.0 });
  for (const m of caps.MODELS) {
    assert.ok(["documented", "probed", "unknown"].includes(m.strictSchema));
    assert.equal(m.lastChecked, "2026-12-19");
    assert.ok(Array.isArray(m.modalities) && Array.isArray(m.roles));
  }
  assert.ok(Object.isFrozen(caps.MODELS));
});

test("the default interpretation model is gpt-oss-20b", () => {
  assert.deepEqual(caps.pickInterpretationModel({ env: {} }), { id: "openai/gpt-oss-20b", source: "default", ignored: null });
});

test("an override must be in the manifest, strict-schema capable and not dearer than 120b", () => {
  const pick = (env) => caps.pickInterpretationModel({ env });
  assert.deepEqual(pick({ STYLIST_INTERPRET_MODEL: "openai/gpt-oss-120b" }), { id: "openai/gpt-oss-120b", source: "env", ignored: null });
  assert.equal(pick({ STYLIST_INTERPRET_MODEL: "some/other-model" }).id, "openai/gpt-oss-20b");
  assert.equal(pick({ STYLIST_INTERPRET_MODEL: "some/other-model" }).ignored.reason, "not_in_manifest");
  // qwen is excluded from interpretation by default because of its price
  const qwen = pick({ STYLIST_INTERPRET_MODEL: "qwen/qwen3.8-27b" });
  assert.equal(qwen.id, "openai/gpt-oss-20b");
  assert.equal(qwen.ignored.reason, "too_expensive");
  // ... unless it is explicitly allowed
  assert.equal(pick({ STYLIST_INTERPRET_MODEL: "qwen/qwen3.8-27b", STYLIST_INTERPRET_ALLOW_EXPENSIVE: "on" }).id, "qwen/qwen3.8-27b");
});

test("a model whose strict-schema support is unknown is never picked", () => {
  const models = caps.MODELS.map((m) => (m.id === "openai/gpt-oss-120b" ? { ...m, strictSchema: "unknown" } : m));
  const r = caps.pickInterpretationModel({ env: { STYLIST_INTERPRET_MODEL: "openai/gpt-oss-120b" }, models });
  assert.equal(r.id, "openai/gpt-oss-20b");
  assert.equal(r.ignored.reason, "strict_schema_unverified");
  const probed = caps.MODELS.map((m) => (m.id === "openai/gpt-oss-120b" ? { ...m, strictSchema: "probed" } : m));
  assert.equal(caps.pickInterpretationModel({ env: { STYLIST_INTERPRET_MODEL: "openai/gpt-oss-120b" }, models: probed }).id, "openai/gpt-oss-120b");
  assert.equal(caps.getModel("nope"), null);
});

test("escalation model is 120b and estimateCost uses manifest prices", () => {
  assert.equal(caps.escalationModel(), "openai/gpt-oss-120b");
  const usd = caps.estimateCost("openai/gpt-oss-20b", { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 });
  assert.ok(Math.abs(usd - 0.53) < 1e-9);
  assert.equal(caps.estimateCost("unknown/model", { prompt_tokens: 1, completion_tokens: 1 }), null);
  assert.equal(caps.estimateCost("openai/gpt-oss-20b", null), null);
});
