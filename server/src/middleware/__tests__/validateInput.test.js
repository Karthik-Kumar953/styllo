const test = require("node:test");
const assert = require("node:assert/strict");
const v = require("../validateInput");

function run(mw, body) {
  const req = { body };
  const res = { statusCode: 200, body: undefined, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  let nexted = false;
  mw(req, res, () => { nexted = true; });
  return { req, res, nexted };
}
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(16)]);

test("analyze: valid body defaults mode to photo and strips unknown fields", () => {
  const { req, nexted } = run(v.validateAnalyzeInput, { skinTone: "Medium", gender: "female", confidence: 0.9, evil: "x" });
  assert.equal(nexted, true);
  assert.deepEqual(req.body, { skinTone: "Medium", gender: "female", confidence: 0.9, mode: "photo" });
});

test("analyze: accepts live-capture, rejects unknown mode and bad types", () => {
  assert.equal(run(v.validateAnalyzeInput, { skinTone: "a", gender: "b", confidence: 0.5, mode: "live-capture" }).req.body.mode, "live-capture");
  const bad = run(v.validateAnalyzeInput, { skinTone: "a", gender: "b", confidence: 0.5, mode: "admin" });
  assert.equal(bad.res.statusCode, 400);
  assert.equal(bad.res.body.error.code, "VALIDATION_ERROR");
  assert.equal(run(v.validateAnalyzeInput, { skinTone: 5, gender: "b", confidence: 2 }).res.statusCode, 400);
  assert.equal(run(v.validateAnalyzeInput, { skinTone: "x".repeat(61), gender: "b", confidence: 0.1 }).res.statusCode, 400);
  assert.equal(run(v.validateAnalyzeInput, undefined).res.statusCode, 400);
});

test("analyze: accepts all six tones, Unspecified gender, optional undertone", () => {
  for (const tone of ["Fair", "Light", "Medium", "Olive", "Deep", "Dark"]) {
    const r = run(v.validateAnalyzeInput, { skinTone: tone, gender: "Unspecified", confidence: 0.6, mode: "live-capture", undertone: "Neutral" });
    assert.equal(r.nexted, true, tone);
    assert.equal(r.req.body.undertone, "Neutral");
  }
  assert.equal(run(v.validateAnalyzeInput, { skinTone: "Light", gender: "Male", confidence: 0.6 }).req.body.undertone, undefined);
  assert.equal(run(v.validateAnalyzeInput, { skinTone: "Light", gender: "Male", confidence: 0.6, undertone: 3 }).res.statusCode, 400);
});

test("text prompt length limits (10..2000)", () => {
  assert.equal(run(v.validateTextInput, { prompt: "short" }).res.statusCode, 400);
  assert.equal(run(v.validateTextInput, { prompt: "x".repeat(2001) }).res.statusCode, 400);
  assert.equal(run(v.validateTextInput, { prompt: { a: 1 } }).res.statusCode, 400);
  assert.equal(run(v.validateTextInput, { prompt: "  I like earthy tones  " }).req.body.prompt, "I like earthy tones");
});

test("form: required fields and stylePreferences array limits", () => {
  const ok = { gender: "male", ageRange: "25-34", skinTone: "Olive", undertone: "Warm", occasion: "Work", budget: "Mid", stylePreferences: ["Minimal"] };
  assert.equal(run(v.validateFormInput, ok).nexted, true);
  assert.equal(run(v.validateFormInput, { ...ok, gender: undefined }).res.statusCode, 400);
  assert.equal(run(v.validateFormInput, { ...ok, stylePreferences: Array(11).fill("a") }).res.statusCode, 400);
  assert.equal(run(v.validateFormInput, { ...ok, stylePreferences: "casual" }).res.statusCode, 400);
  assert.equal(run(v.validateFormInput, { ...ok, stylePreferences: [1] }).res.statusCode, 400);
  assert.deepEqual(run(v.validateFormInput, { ...ok, stylePreferences: undefined }).req.body.stylePreferences, []);
});

test("decode text: description 15..2000, profile is whitelisted and bounded", () => {
  assert.equal(run(v.validateDecodeTextInput, { description: "too short" }).res.statusCode, 400);
  assert.equal(run(v.validateDecodeTextInput, { description: "x".repeat(2001) }).res.statusCode, 400);
  const ok = run(v.validateDecodeTextInput, { description: "A navy blazer with white sneakers", profile: { skinTone: "Deep", hack: "<script>" } });
  assert.deepEqual(ok.req.body.profile, { skinTone: "Deep" });
  assert.equal(run(v.validateDecodeTextInput, { description: "A navy blazer with white sneakers", profile: "str" }).res.statusCode, 400);
  assert.equal(run(v.validateDecodeTextInput, { description: "A navy blazer with white sneakers", profile: { gender: "x".repeat(61) } }).res.statusCode, 400);
});

test("decode image: sniffs JPEG/PNG/WebP and ignores the claimed mimeType", () => {
  for (const [buf, mime] of [[JPEG, "image/jpeg"], [PNG, "image/png"], [WEBP, "image/webp"]]) {
    const r = run(v.validateDecodeImageInput, { image: `data:image/gif;base64,${buf.toString("base64")}`, mimeType: "image/gif" });
    assert.equal(r.nexted, true, mime);
    assert.equal(r.req.body.mimeType, mime);
    assert.ok(!r.req.body.image.startsWith("data:"));
  }
});

test("decode image: rejects non-images, bad base64, oversize, missing", () => {
  const html = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
  assert.equal(run(v.validateDecodeImageInput, { image: html, mimeType: "image/jpeg" }).res.statusCode, 400);
  assert.equal(run(v.validateDecodeImageInput, { image: "not base64 !!!" }).res.statusCode, 400);
  assert.equal(run(v.validateDecodeImageInput, {}).res.statusCode, 400);
  assert.equal(run(v.validateDecodeImageInput, { image: 12345 }).res.statusCode, 400);
  const big = Buffer.concat([JPEG, Buffer.alloc(6 * 1024 * 1024)]).toString("base64");
  const r = run(v.validateDecodeImageInput, { image: big });
  assert.equal(r.res.statusCode, 400);
  assert.match(r.res.body.message, /too large/);
  // just under the limit passes
  const ok = Buffer.concat([JPEG, Buffer.alloc(6 * 1024 * 1024 - JPEG.length - 10)]).toString("base64");
  assert.equal(run(v.validateDecodeImageInput, { image: ok }).nexted, true);
});
