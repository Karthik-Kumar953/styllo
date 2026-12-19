const { E } = require("../commerce/errors");

const MERCHANT_ROLES = ["merchant_owner", "merchant_staff"];

/**
 * Auth middleware bound to a token service and a user loader. Tokens carry
 * { sub, role, merchantId }; the user record is re-read so deactivated users
 * and changed roles take effect immediately. Tenant scope (req.merchantId)
 * always comes from the verified token, never from the request body.
 */
function createAuthMiddleware({ tokens, getUser }) {
  function bearer(req) {
    const h = req.headers.authorization;
    if (typeof h !== "string") return null;
    const m = /^Bearer\s+(\S+)$/i.exec(h);
    return m ? m[1] : null;
  }

  async function authenticate(req) {
    const token = bearer(req);
    if (!token) return null;
    const claims = tokens.verify(token);
    if (!claims) throw E.unauthorized("Your session is invalid or has expired. Please sign in again.", "invalid_token");
    const user = await getUser(claims.sub);
    if (!user || user.active === false) throw E.unauthorized("Your session is no longer valid.", "invalid_token");
    if (user.role !== claims.role || String(user.merchantId || "") !== String(claims.merchantId || "")) {
      throw E.unauthorized("Your session is out of date. Please sign in again.", "invalid_token");
    }
    req.auth = { userId: String(user._id), role: user.role, merchantId: user.merchantId ? String(user.merchantId) : undefined, user };
    return req.auth;
  }

  const requireAuth = (req, _res, next) => {
    authenticate(req)
      .then((auth) => (auth ? next() : next(E.unauthorized())))
      .catch(next);
  };

  const optionalAuth = (req, _res, next) => {
    authenticate(req).then(() => next(), next);
  };

  const requireRole = (...roles) => (req, _res, next) => {
    if (!req.auth) return next(E.unauthorized());
    if (!roles.includes(req.auth.role)) return next(E.forbidden());
    return next();
  };

  const requireMerchant = (req, _res, next) => {
    if (!req.auth) return next(E.unauthorized());
    if (!MERCHANT_ROLES.includes(req.auth.role) || !req.auth.merchantId) return next(E.forbidden("A merchant account is required."));
    req.merchantId = req.auth.merchantId;
    return next();
  };

  return { requireAuth, optionalAuth, requireRole, requireMerchant };
}

module.exports = { createAuthMiddleware, MERCHANT_ROLES };
