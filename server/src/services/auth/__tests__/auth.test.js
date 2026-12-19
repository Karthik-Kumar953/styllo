const test = require("node:test");
const assert = require("node:assert/strict");
const { hashPassword, verifyPassword } = require("../passwords");
const { createTokenService, resolveAuthSecret } = require("../tokens");
const { createRateLimiter } = require("../rateLimiter");

test("passwords: scrypt with per-user salt, verifies only the right password", async () => {
  const a = await hashPassword("correct horse 9");
  const b = await hashPassword("correct horse 9");
  assert.match(a, /^scrypt\$16384\$8\$1\$/);
  assert.notEqual(a, b, "salts must differ");
  assert.ok(await verifyPassword("correct horse 9", a));
  assert.ok(!(await verifyPassword("correct horse 8", a)));
  assert.ok(!(await verifyPassword("x", "garbage")));
  assert.ok(!(await verifyPassword("x", undefined)));
});

test("tokens: HMAC signed, expire, reject tampering and other secrets", () => {
  let now = 1_700_000_000_000;
  const svc = createTokenService({ secret: "s".repeat(40), ttlSeconds: 60, now: () => now });
  const token = svc.issue({ sub: "u1", role: "merchant_owner", merchantId: "m1" });
  const claims = svc.verify(token);
  assert.equal(claims.sub, "u1");
  assert.equal(claims.merchantId, "m1");
  assert.equal(claims.exp - claims.iat, 60);
  assert.equal(svc.verify(token + "x"), null);
  assert.equal(svc.verify("a.b.c"), null);
  assert.equal(svc.verify(undefined), null);
  assert.equal(createTokenService({ secret: "t".repeat(40), now: () => now }).verify(token), null);
  now += 61_000;
  assert.equal(svc.verify(token), null, "expired");
});

test("tokens: production refuses a missing or weak AUTH_SECRET; dev falls back with one warning", () => {
  assert.throws(() => resolveAuthSecret({ NODE_ENV: "production" }), /AUTH_SECRET/);
  assert.throws(() => resolveAuthSecret({ NODE_ENV: "production", AUTH_SECRET: "short" }), /AUTH_SECRET/);
  assert.equal(resolveAuthSecret({ NODE_ENV: "production", AUTH_SECRET: "x".repeat(32) }), "x".repeat(32));
  const warnings = [];
  const s1 = resolveAuthSecret({ NODE_ENV: "development" }, { warn: (m) => warnings.push(m) });
  const s2 = resolveAuthSecret({}, { warn: (m) => warnings.push(m) });
  assert.equal(s1, s2);
  assert.ok(s1.length >= 32);
  assert.ok(warnings.length <= 1);
});

test("rate limiter: blocks after max, reports retry time, resets after the window", () => {
  let now = 0;
  const rl = createRateLimiter({ max: 2, windowMs: 1000, now: () => now });
  assert.ok(rl.hit("k").allowed);
  assert.ok(rl.hit("k").allowed);
  const blocked = rl.hit("k");
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);
  assert.ok(rl.hit("other").allowed);
  now = 1001;
  assert.ok(rl.hit("k").allowed);
  rl.hit("k");
  rl.reset("k");
  assert.ok(rl.check("k").allowed);
});
