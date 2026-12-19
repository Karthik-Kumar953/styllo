const test = require("node:test");
const assert = require("node:assert/strict");
const { createAnalyzeController } = require("../analyzeController");
const { AiServiceError } = require("../../services/groqService");

const quiet = () => { const e = console.error; console.error = () => {}; return () => { console.error = e; }; };
const mkRes = () => ({ statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

function setup({ groq } = {}) {
  const saved = [];
  const fakeGroq = groq || {
    generateText: async () => ({ data: { palette: ["navy"] }, model: "real-model-x" }),
    generateVision: async () => ({ data: { items: [] }, model: "vision-model-y" }),
  };
  return { saved, ctl: createAnalyzeController({ groq: fakeGroq, save: (d) => saved.push(d) }) };
}

test("analyze records the real model id and defaults mode to photo", async () => {
  const { ctl, saved } = setup();
  const res = mkRes();
  await ctl.analyzeHandler({ body: { skinTone: "Medium", gender: "female", confidence: 0.8 } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(saved[0].aiModel, "real-model-x");
  assert.equal(saved[0].mode, "photo");
});

test("analyze with mode live-capture is stored as live-capture", async () => {
  const { ctl, saved } = setup();
  await ctl.analyzeHandler({ body: { skinTone: "Deep", gender: "male", confidence: 0.7, mode: "live-capture" } }, mkRes());
  assert.equal(saved[0].mode, "live-capture");
});

test("analyze passes a real undertone into the prompt and profile, ignores Unspecified", async () => {
  const prompts = [];
  const groq = { generateText: async (s, u) => { prompts.push(u); return { data: {}, model: "m" }; } };
  const saved = [];
  const ctl = createAnalyzeController({ groq, save: (d) => saved.push(d) });
  await ctl.analyzeHandler({ body: { skinTone: "Dark", gender: "Unspecified", confidence: 0.9, undertone: "Warm" } }, mkRes());
  await ctl.analyzeHandler({ body: { skinTone: "Dark", gender: "Unspecified", confidence: 0.9, undertone: "Unspecified" } }, mkRes());
  assert.match(prompts[0], /undertone is Warm/);
  assert.doesNotMatch(prompts[1], /undertone is/);
  assert.equal(saved[0].userProfile.undertone, "Warm");
  assert.equal(saved[1].userProfile.undertone, undefined);
});

test("vision decode records the vision model and uses the sniffed mime type", async () => {
  let seen;
  const { ctl, saved } = setup({ groq: { generateVision: async (...a) => { seen = a; return { data: { items: [] }, model: "vm" }; } } });
  const res = mkRes();
  await ctl.decodeOutfitImageHandler({ body: { image: "QUJD", mimeType: "image/webp", profile: null } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(seen[2], "QUJD");
  assert.equal(seen[3], "image/webp");
  assert.equal(saved[0].aiModel, "vm");
  assert.equal(saved[0].mode, "decode-image");
});

test("AI failures map to errors with the envelope, never a 200 with empty data", async () => {
  const restore = quiet();
  try {
    for (const [err, status, code] of [
      [new AiServiceError("AI_MODEL_UNAVAILABLE", "x", { status: 503 }), 503, "AI_MODEL_UNAVAILABLE"],
      [new AiServiceError("AI_TIMEOUT", "x", { status: 504 }), 504, "AI_TIMEOUT"],
      [new AiServiceError("AI_RATE_LIMITED", "x", { status: 429 }), 429, "AI_RATE_LIMITED"],
      [new Error("boom with user text"), 500, "INTERNAL_ERROR"],
    ]) {
      const { ctl, saved } = setup({ groq: { generateText: async () => { throw err; } } });
      const res = mkRes();
      await ctl.analyzeTextHandler({ body: { prompt: "a long enough prompt here" } }, res);
      assert.equal(res.statusCode, status);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error.code, code);
      assert.ok(!JSON.stringify(res.body).includes("user text"));
      assert.equal(saved.length, 0);
    }
  } finally { restore(); }
});

test("text, form, decode and trends handlers all record aiModel", async () => {
  const { ctl, saved } = setup();
  await ctl.analyzeTextHandler({ body: { prompt: "I like earthy tones a lot" } }, mkRes());
  await ctl.analyzeFormHandler({ body: { gender: "f", ageRange: "25-34", skinTone: "Olive", undertone: "Warm", occasion: "Work", budget: "Mid", stylePreferences: [] } }, mkRes());
  await ctl.decodeOutfitHandler({ body: { description: "navy blazer and white sneakers", profile: { skinTone: "Deep", gender: "male" } } }, mkRes());
  await ctl.trendRadarHandler({ body: { profile: null } }, mkRes());
  assert.deepEqual(saved.map((s) => s.mode), ["text", "form", "decode-text", "trend-radar"]);
  assert.ok(saved.every((s) => s.aiModel === "real-model-x"));
});
