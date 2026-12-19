const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate } = require("../services/commerce/gate");
const { ok, wrap, errorHandler, notFoundHandler } = require("../services/commerce/http");
const { E } = require("../services/commerce/errors");
const { getAuthKit } = require("../services/auth");
const { createRateLimiter } = require("../services/auth/rateLimiter");

/**
 * Mounted by the lead at /api/auth.
 *   POST /register  { name, email, password, accountType: 'customer'|'merchant', businessName? } -> { token, user }
 *   POST /login     { email, password } -> { token, user }
 *   GET  /me        -> { user, merchant? }
 * Throws at creation in production when AUTH_SECRET is missing.
 */
function createAuthRouter({ ctx = getDefaultContext(), secret, ttlSeconds, loginMax = 5, loginWindowMs = 15 * 60 * 1000, loginIpMax = 20, loginEmailMax = 10, registerMax = 20, now } = {}) {
  const kit = getAuthKit(ctx, { secret, ttlSeconds });
  // Failed sign-ins are counted three ways: per email+IP, per IP across emails (credential stuffing), and per
  // email across IPs (a distributed guess at one account). Any bucket that is full answers 429.
  const loginLimiter = createRateLimiter({ max: loginMax, windowMs: loginWindowMs, ...(now ? { now } : {}) });
  const loginIpLimiter = createRateLimiter({ max: loginIpMax, windowMs: loginWindowMs, ...(now ? { now } : {}) });
  const loginEmailLimiter = createRateLimiter({ max: loginEmailMax, windowMs: loginWindowMs, ...(now ? { now } : {}) });
  const registerLimiter = createRateLimiter({ max: registerMax, windowMs: 60 * 60 * 1000 });
  const router = express.Router();

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(express.json({ limit: "100kb" }));
  router.use(createGate(ctx));

  router.post("/register", wrap(async (req, res) => {
    const r = registerLimiter.hit(req.ip || "unknown");
    if (!r.allowed) throw E.tooMany("Too many sign-ups from this address. Try again later.", r.retryAfterSec);
    ok(res, await kit.service.register(req.body), 201);
  }));

  router.post("/login", wrap(async (req, res) => {
    const email = req.body && typeof req.body.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) : "";
    const ip = req.ip || "unknown";
    const key = `${email}|${ip}`;
    const gates = [loginLimiter.check(key), loginIpLimiter.check(ip), ...(email ? [loginEmailLimiter.check(email)] : [])];
    const blocked = gates.find((g) => !g.allowed);
    if (blocked) throw E.tooMany("Too many failed sign-in attempts. Try again later.", Math.max(...gates.map((g) => g.retryAfterSec)));
    try {
      const result = await kit.service.login(req.body);
      loginLimiter.reset(key);
      ok(res, result);
    } catch (err) {
      if (err.code === "invalid_credentials") {
        loginLimiter.hit(key);
        loginIpLimiter.hit(ip);
        if (email) loginEmailLimiter.hit(email);
      }
      throw err;
    }
  }));

  router.get("/me", kit.mw.requireAuth, wrap(async (req, res) => ok(res, await kit.service.me(req.auth))));

  router.use(notFoundHandler);
  router.use(errorHandler);
  return router;
}

module.exports = { createAuthRouter };
