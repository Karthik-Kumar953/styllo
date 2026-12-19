const crypto = require("crypto");

let devSecret = null;
let warned = false;

/**
 * AUTH_SECRET must be set (32+ chars) in production. In development a random
 * per-process secret is generated, so every restart invalidates old tokens.
 */
function resolveAuthSecret(env = process.env, log = console) {
  const configured = env.AUTH_SECRET;
  if (env.NODE_ENV === "production") {
    if (!configured || configured.length < 32) {
      throw new Error("AUTH_SECRET (at least 32 characters) is required in production; refusing to start auth routes.");
    }
    return configured;
  }
  if (configured) return configured;
  if (!devSecret) devSecret = crypto.randomBytes(32).toString("hex");
  if (!warned) {
    warned = true;
    log.warn("[auth] AUTH_SECRET is not set; using a random per-process secret. Sessions end when the server restarts.");
  }
  return devSecret;
}

const b64u = (buf) => Buffer.from(buf).toString("base64url");

function createTokenService({ secret, ttlSeconds = 24 * 3600, now = () => Date.now() } = {}) {
  if (!secret) throw new Error("token secret required");
  const sign = (data) => crypto.createHmac("sha256", secret).update(data).digest();

  return {
    ttlSeconds,
    issue({ sub, role, merchantId }) {
      const iat = Math.floor(now() / 1000);
      const claims = { sub: String(sub), role, iat, exp: iat + ttlSeconds };
      if (merchantId) claims.merchantId = String(merchantId);
      const body = "v1." + b64u(JSON.stringify(claims));
      return `${body}.${b64u(sign(body))}`;
    },
    /** Returns the claims, or null for anything malformed, forged or expired. */
    verify(token) {
      if (typeof token !== "string" || token.length > 2048) return null;
      const parts = token.split(".");
      if (parts.length !== 3 || parts[0] !== "v1") return null;
      const body = `${parts[0]}.${parts[1]}`;
      let given;
      try {
        given = Buffer.from(parts[2], "base64url");
      } catch {
        return null;
      }
      const expected = sign(body);
      if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
      try {
        const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
        if (!claims || typeof claims.sub !== "string" || typeof claims.role !== "string") return null;
        if (!Number.isInteger(claims.exp) || claims.exp * 1000 <= now()) return null;
        return claims;
      } catch {
        return null;
      }
    },
  };
}

module.exports = { resolveAuthSecret, createTokenService };
