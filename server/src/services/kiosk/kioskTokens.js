const crypto = require("crypto");

const b64u = (buf) => Buffer.from(buf).toString("base64url");

/**
 * Kiosk device tokens. They are signed with a key derived from AUTH_SECRET but
 * domain-separated ("k1." prefix and a different HMAC key), so a kiosk token is
 * never accepted as a user token and a user token is never accepted here. A
 * token binds one kiosk record, one merchant and one store; the record itself
 * is re-checked on every request so staff can revoke a kiosk instantly.
 */
function createKioskTokenService({ secret, now = () => Date.now() } = {}) {
  if (!secret) throw new Error("token secret required");
  const key = crypto.createHmac("sha256", secret).update("styllo/kiosk-token/v1").digest();
  const sign = (data) => crypto.createHmac("sha256", key).update(data).digest();

  return {
    issue({ kioskId, merchantId, storeId, ttlSeconds }) {
      const iat = Math.floor(now() / 1000);
      const claims = { typ: "kiosk", sub: String(kioskId), merchantId: String(merchantId), storeId: String(storeId), iat, exp: iat + ttlSeconds };
      const body = "k1." + b64u(JSON.stringify(claims));
      return { token: `${body}.${b64u(sign(body))}`, expiresAt: new Date(claims.exp * 1000) };
    },
    /** Claims, or null for anything malformed, forged, wrong-typed or expired. */
    verify(token) {
      if (typeof token !== "string" || token.length > 1024) return null;
      const parts = token.split(".");
      if (parts.length !== 3 || parts[0] !== "k1") return null;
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
        const c = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
        if (!c || c.typ !== "kiosk" || typeof c.sub !== "string" || typeof c.merchantId !== "string" || typeof c.storeId !== "string") return null;
        if (!Number.isInteger(c.exp) || c.exp * 1000 <= now()) return null;
        return c;
      } catch {
        return null;
      }
    },
  };
}

module.exports = { createKioskTokenService };
