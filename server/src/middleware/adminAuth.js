const crypto = require("crypto");
const { env } = require("../config/env");

function safeEqual(a, b) {
  // Hash both sides so lengths always match and timingSafeEqual never throws.
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function isLoopback(req) {
  const ip = req.socket?.remoteAddress || "";
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

/**
 * The tokenless shortcut is for a developer's own machine only: NODE_ENV must be explicitly "development"
 * (an unset NODE_ENV defaults to development elsewhere, which is not enough), the TCP peer must be loopback,
 * and nothing may indicate a reverse proxy (TRUST_PROXY configured, or forwarding headers present), because
 * behind a proxy the peer is always the proxy's own loopback address.
 */
function devShortcutAllowed(req) {
  if (process.env.NODE_ENV !== "development") return false;
  if (process.env.TRUST_PROXY) return false;
  if (req.get("x-forwarded-for") || req.get("forwarded") || req.get("x-real-ip")) return false;
  return isLoopback(req);
}

function deny(res, status, code, message) {
  return res.status(status).json({ success: false, message, error: { code, message } });
}

let warnedDevOpen = false;
let warnedWeak = false;

const MIN_PROD_TOKEN_LENGTH = 32;

/** In production a configured ADMIN_TOKEN must be at least 32 characters and not an unedited "change_me..." placeholder. */
function adminTokenProblem(token = env.ADMIN_TOKEN, production = env.isProduction) {
  if (!production || !token) return null;
  if (token.length < MIN_PROD_TOKEN_LENGTH) return `ADMIN_TOKEN is shorter than ${MIN_PROD_TOKEN_LENGTH} characters`;
  if (/^change_me/i.test(token)) return "ADMIN_TOKEN is still the \"change_me\" placeholder";
  return null;
}

/**
 * Guards /api/admin/*. Requires `Authorization: Bearer <ADMIN_TOKEN>`.
 * ADMIN_TOKEN unset: denied in production; otherwise allowed only by devShortcutAllowed() (with a warning).
 */
function requireAdmin(req, res, next) {
  const expected = env.ADMIN_TOKEN;

  // Fail closed: a weak or placeholder token in production disables the admin routes instead of protecting them badly.
  const weak = adminTokenProblem(expected);
  if (weak) {
    if (!warnedWeak) {
      warnedWeak = true;
      console.error(`[admin] ${weak}: admin routes are disabled (503) until a strong ADMIN_TOKEN is set.`);
    }
    return deny(res, 503, "ADMIN_DISABLED", "Admin access is not configured on this server.");
  }

  if (!expected) {
    if (env.isProduction) {
      return deny(res, 503, "ADMIN_DISABLED", "Admin access is not configured on this server.");
    }
    if (!devShortcutAllowed(req)) {
      return deny(res, 401, "UNAUTHORIZED", "Admin access requires a token.");
    }
    if (!warnedDevOpen) {
      warnedDevOpen = true;
      console.warn("[admin] ADMIN_TOKEN is not set: allowing localhost-only admin access in development.");
    }
    return next();
  }

  const header = req.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match || !safeEqual(match[1].trim(), expected)) {
    res.set("WWW-Authenticate", "Bearer");
    return deny(res, 401, "UNAUTHORIZED", "Invalid or missing admin token.");
  }
  return next();
}

module.exports = { requireAdmin, safeEqual, adminTokenProblem };
