const cors = require("cors");
const { env } = require("../config/env");

/**
 * Origin allowlist from CORS_ORIGINS. Requests without an Origin header
 * (same-origin navigations, curl, server-to-server) are not browser cross-origin calls and pass through.
 */
function createCors({ origins = env.CORS_ORIGINS } = {}) {
  const allowed = new Set(origins);
  return cors({
    origin(origin, cb) {
      if (!origin || allowed.has(origin)) return cb(null, true);
      return cb(null, false); // no CORS headers => browser blocks the response
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    // X-Cart-Id / X-Order-Token: storefront cart + order access (client/src/storefront/api.js)
    // X-Styllo-Tryon-Session / X-Styllo-Kiosk-Token: Mirror credit attribution (services/mirror/meter.js)
    allowedHeaders: ["Content-Type", "Authorization", "X-Cart-Id", "X-Order-Token", "X-Styllo-Tryon-Session", "X-Styllo-Kiosk-Token", "X-Styllo-Client"],
    maxAge: 600,
  });
}

module.exports = { createCors };
