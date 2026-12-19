const test = require("node:test");
const assert = require("node:assert/strict");
const { createRateLimiter, createApiRateLimits, AI_PATH } = require("../rateLimit");

function fakeRes() {
  return {
    headers: {}, statusCode: 200, body: undefined,
    set(k, v) { this.headers[k] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}
function run(mw, req) {
  const res = fakeRes();
  let nexted = false;
  mw(req, res, () => { nexted = true; });
  return { res, nexted };
}

test("allows up to max then answers JSON 429 with Retry-After", () => {
  let t = 1000;
  const mw = createRateLimiter({ max: 3, windowMs: 60_000, now: () => t });
  for (let i = 0; i < 3; i++) assert.equal(run(mw, { ip: "1.1.1.1" }).nexted, true);
  const { res, nexted } = run(mw, { ip: "1.1.1.1" });
  assert.equal(nexted, false);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, "RATE_LIMITED");
  assert.ok(Number(res.headers["Retry-After"]) >= 1);
});

test("limits are per IP and the window resets", () => {
  let t = 0;
  const mw = createRateLimiter({ max: 1, windowMs: 1000, now: () => t });
  assert.equal(run(mw, { ip: "a" }).nexted, true);
  assert.equal(run(mw, { ip: "a" }).nexted, false);
  assert.equal(run(mw, { ip: "b" }).nexted, true);
  t = 1001;
  assert.equal(run(mw, { ip: "a" }).nexted, true);
});

test("AI route matcher covers the paid endpoints only", () => {
  for (const p of ["/analyze", "/analyze-text", "/analyze-form", "/decode-outfit", "/decode-outfit-image", "/trends", "/mirror/generate", "/merchant/drafts", "/stylist", "/stylist/chat"]) {
    assert.ok(AI_PATH.test(p), p);
  }
  for (const p of ["/health", "/mirror/config", "/admin/stats", "/marketplace/products", "/merchant/products", "/merchant/drafts/x"]) assert.ok(!AI_PATH.test(p), p);
});

test("AI POST routes get the stricter limit while general routes keep the higher one", () => {
  const mw = createApiRateLimits({ aiMax: 2, generalMax: 5, now: () => 0 });
  const ai = () => run(mw, { ip: "x", method: "POST", path: "/analyze" });
  assert.equal(ai().nexted, true);
  assert.equal(ai().nexted, true);
  assert.equal(ai().res.statusCode, 429);
  // general routes still fine for same IP (3 of 5 general hits used)
  assert.equal(run(mw, { ip: "x", method: "GET", path: "/health" }).nexted, true);
  // GET on an AI path is not AI-limited
  assert.equal(run(mw, { ip: "y", method: "GET", path: "/analyze" }).nexted, true);
});

test("admin routes have their own tight limit", () => {
  const mw = createApiRateLimits({ aiMax: 20, generalMax: 300, adminMax: 2, now: () => 0 });
  const hit = () => run(mw, { ip: "z", method: "GET", path: "/admin/stats" });
  assert.equal(hit().nexted, true);
  assert.equal(hit().nexted, true);
  assert.equal(hit().res.statusCode, 429);
});

test("the platform analytics dashboard (admin token) shares the admin limiter; merchant analytics does not", () => {
  const mw = createApiRateLimits({ aiMax: 20, generalMax: 300, adminMax: 2, now: () => 0 });
  const hit = (path) => run(mw, { ip: "q", method: "GET", path });
  assert.equal(hit("/analytics/platform").nexted, true);
  assert.equal(hit("/admin/stats").nexted, true, "the bucket is shared with /admin");
  assert.equal(hit("/analytics/platform").res.statusCode, 429);
  assert.equal(hit("/analytics/merchant").nexted, true);
  assert.equal(hit("/analytics/platformx").nexted, true);
});
