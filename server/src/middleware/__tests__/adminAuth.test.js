const test = require("node:test");
const assert = require("node:assert/strict");
const { requireAdmin, safeEqual } = require("../adminAuth");
const { toRecentSession } = require("../../routes/admin");

function call({ token, auth, nodeEnv, ip = "127.0.0.1", headers = {}, trustProxy }) {
  const saved = { ...process.env };
  if (token === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = token;
  if (nodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = nodeEnv;
  if (trustProxy === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = trustProxy;
  const origWarn = console.warn; console.warn = () => {};
  try {
    const res = {
      statusCode: 200, body: undefined, headers: {},
      set(k, v) { this.headers[k] = v; return this; },
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
    };
    let nexted = false;
    const req = { socket: { remoteAddress: ip }, get: (h) => (h.toLowerCase() === "authorization" ? auth : headers[h.toLowerCase()]) };
    requireAdmin(req, res, () => { nexted = true; });
    return { res, nexted };
  } finally {
    console.warn = origWarn;
    for (const k of ["ADMIN_TOKEN", "NODE_ENV", "TRUST_PROXY"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}

const STRONG = "k9".repeat(20);

test("valid bearer token passes", () => {
  assert.equal(call({ token: STRONG, auth: "Bearer " + STRONG, nodeEnv: "production" }).nexted, true);
  assert.equal(call({ token: "s3cret-token", auth: "Bearer s3cret-token", nodeEnv: "development" }).nexted, true, "short tokens still work outside production");
});

test("production: a short or change_me ADMIN_TOKEN fails closed (503), even when presented correctly", () => {
  for (const token of ["s3cret-token", "x".repeat(31), "change_me_" + "x".repeat(40), "CHANGE_ME" + "x".repeat(40)]) {
    const r = call({ token, auth: "Bearer " + token, nodeEnv: "production" });
    assert.equal(r.nexted, false, token);
    assert.equal(r.res.statusCode, 503);
    assert.equal(r.res.body.error.code, "ADMIN_DISABLED");
  }
  assert.equal(call({ token: "x".repeat(32), auth: "Bearer " + "x".repeat(32), nodeEnv: "production" }).nexted, true);
});

test("missing, wrong, or malformed token is 401", () => {
  for (const auth of [undefined, "Bearer nope", STRONG, "Basic abc", "Bearer "]) {
    const { res, nexted } = call({ token: STRONG, auth, nodeEnv: "production" });
    assert.equal(nexted, false);
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.error.code, "UNAUTHORIZED");
  }
});

test("token unset: denied in production, localhost-only in development", () => {
  const prod = call({ token: undefined, auth: undefined, nodeEnv: "production" });
  assert.equal(prod.nexted, false);
  assert.equal(prod.res.statusCode, 503);
  assert.equal(call({ token: undefined, nodeEnv: "development", ip: "127.0.0.1" }).nexted, true);
  assert.equal(call({ token: undefined, nodeEnv: "development", ip: "::1" }).nexted, true);
  const remote = call({ token: undefined, nodeEnv: "development", ip: "203.0.113.9" });
  assert.equal(remote.nexted, false);
  assert.equal(remote.res.statusCode, 401);
});

test("token unset: the loopback shortcut needs an explicit development NODE_ENV and no sign of a proxy", () => {
  const allowed = (o) => call({ token: undefined, ip: "127.0.0.1", ...o }).nexted;
  assert.equal(allowed({ nodeEnv: "development" }), true);
  assert.equal(allowed({ nodeEnv: undefined }), false, "unset NODE_ENV is not development");
  assert.equal(allowed({ nodeEnv: "test" }), false);
  assert.equal(allowed({ nodeEnv: "staging" }), false);
  assert.equal(allowed({ nodeEnv: "development", headers: { "x-forwarded-for": "203.0.113.9" } }), false, "a proxied request looks loopback but is not");
  assert.equal(allowed({ nodeEnv: "development", headers: { forwarded: "for=203.0.113.9" } }), false);
  assert.equal(allowed({ nodeEnv: "development", trustProxy: "1" }), false);
  const denied = call({ token: undefined, nodeEnv: "development", headers: { "x-forwarded-for": "203.0.113.9" } });
  assert.equal(denied.res.statusCode, 401);
  assert.equal(call({ token: "s3cret", auth: "Bearer s3cret", nodeEnv: "development", headers: { "x-forwarded-for": "203.0.113.9" } }).nexted, true, "a configured token still works through a proxy");
});

test("safeEqual handles different lengths without throwing", () => {
  assert.equal(safeEqual("a", "abcdef"), false);
  assert.equal(safeEqual("same", "same"), true);
});

test("recent sessions never expose free text or results", () => {
  const out = toRecentSession({
    sessionId: "s1", mode: "text", durationMs: 1200, createdAt: new Date(0), aiModel: "m",
    userProfile: { gender: "female", skinTone: "Medium", stylePreferences: ["x"] },
    input: { textPrompt: "my private words", outfitDescription: "secret" },
    result: { a: 1 },
  });
  const json = JSON.stringify(out);
  assert.ok(!json.includes("private"));
  assert.ok(!json.includes("secret"));
  assert.equal(out.input, undefined);
  assert.equal(out.result, undefined);
  assert.equal(out.mode, "text");
  assert.equal(out.userProfile.skinTone, "Medium");
});
