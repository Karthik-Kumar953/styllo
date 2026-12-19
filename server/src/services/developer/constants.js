const SCOPES = ["catalog:read", "catalog:write", "tryon:create", "webhooks"];
/** Scopes a publishable (browser-safe) key may ever hold. */
const PUBLISHABLE_SCOPES = ["catalog:read", "tryon:create"];
const DEFAULT_SCOPES = {
  publishable: ["catalog:read", "tryon:create"],
  secret: ["catalog:read", "catalog:write", "tryon:create", "webhooks"],
};
const KEY_PREFIX = { publishable: "pk_test_", secret: "sk_test_" };
const WEBHOOK_EVENTS = ["catalog.synced", "tryon.session_created", "reservation.created", "webhook.test"];
const MAX_KEYS_PER_MERCHANT = 20;
const MAX_ENDPOINTS_PER_MERCHANT = 10;
const MAX_SYNC_ROWS = 200;
const DEFAULT_RATE_LIMIT_PER_MIN = 120;
const MAX_RATE_LIMIT_PER_MIN = 6000;
const API_VERSION = "v1";

module.exports = {
  SCOPES,
  PUBLISHABLE_SCOPES,
  DEFAULT_SCOPES,
  KEY_PREFIX,
  WEBHOOK_EVENTS,
  MAX_KEYS_PER_MERCHANT,
  MAX_ENDPOINTS_PER_MERCHANT,
  MAX_SYNC_ROWS,
  DEFAULT_RATE_LIMIT_PER_MIN,
  MAX_RATE_LIMIT_PER_MIN,
  API_VERSION,
};
