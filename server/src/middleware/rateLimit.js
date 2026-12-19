/**
 * Minimal in-memory fixed-window per-IP rate limiter (no dependency).
 * Single-process only; behind a proxy set `app.set("trust proxy", ...)` so req.ip is the client.
 */
function createRateLimiter({ windowMs = 60_000, max = 300, name = "general", now = Date.now } = {}) {
  const hits = new Map(); // ip -> { count, resetAt }
  let lastSweep = now();

  function sweep(t) {
    if (t - lastSweep < windowMs) return;
    lastSweep = t;
    for (const [key, entry] of hits) if (entry.resetAt <= t) hits.delete(key);
  }

  function middleware(req, res, next) {
    const t = now();
    sweep(t);
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= t) {
      entry = { count: 0, resetAt: t + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    res.set("X-RateLimit-Limit", String(max));
    res.set("X-RateLimit-Remaining", String(remaining));

    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - t) / 1000));
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({
        success: false,
        message: "Too many requests. Please slow down and try again shortly.",
        error: { code: "RATE_LIMITED", message: "Too many requests. Please slow down and try again shortly." },
      });
    }
    return next();
  }

  middleware.reset = () => hits.clear();
  middleware.limiterName = name;
  return middleware;
}

/** Paths (relative to /api) that call a paid AI provider. */
const AI_PATH = /^\/(analyze(-[a-z]+)?|decode-outfit(-image)?|trends|mirror\/generate|merchant\/drafts|stylist(\/.*)?)\/?$/;

/** Paths (relative to /api) guarded by the admin token; they share the tight limiter that slows token guessing. */
const ADMIN_PATH = /^\/(admin(\/.*)?|analytics\/platform(\/.*)?)\/?$/;

/**
 * Mount on /api. Applies the stricter AI limiter to AI routes (POST only), and the general one to everything.
 */
function createApiRateLimits({ aiMax, generalMax, adminMax = 30, windowMs = 60_000, now } = {}) {
  const general = createRateLimiter({ windowMs, max: generalMax, name: "general", now });
  const ai = createRateLimiter({ windowMs, max: aiMax, name: "ai", now });
  const admin = createRateLimiter({ windowMs, max: adminMax, name: "admin", now }); // slows admin-token guessing
  const middleware = (req, res, next) => {
    general(req, res, (err) => {
      if (err) return next(err);
      if (req.method === "POST" && AI_PATH.test(req.path)) return ai(req, res, next);
      if (ADMIN_PATH.test(req.path)) return admin(req, res, next);
      return next();
    });
  };
  middleware.reset = () => { general.reset(); ai.reset(); admin.reset(); };
  return middleware;
}

module.exports = { createRateLimiter, createApiRateLimits, AI_PATH, ADMIN_PATH };
