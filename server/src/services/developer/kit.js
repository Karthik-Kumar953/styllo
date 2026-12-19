const { getDefaultContext } = require("../commerce/context");
const { resolveAuthSecret } = require("../auth/tokens");
const { createMemoryStore } = require("./store/memoryStore");
const { createKeyService } = require("./keys");
const { createTokenBucketLimiter } = require("./rateLimiter");
const { createEndpointService, createDispatcher } = require("./webhooks");
const { createUsageService } = require("./usage");
const { createTryOnService } = require("./tryon");
const C = require("./constants");

const kits = new WeakMap();

const list = (v) => String(v || "").split(",").map((s) => s.trim()).filter(Boolean);

/**
 * Everything the developer API shares for one commerce context: store, keys,
 * limiter, usage counters, webhook dispatcher and try-on sessions. Built once
 * per context so the management router, the public API and emitWebhook() see
 * the same state.
 */
function getDeveloperKit(ctx = getDefaultContext(), opts = {}) {
  let kit = kits.get(ctx);
  if (kit) return kit;
  const env = opts.env || process.env;
  const production = opts.production ?? env.NODE_ENV === "production";
  const nowMs = opts.nowMs || (() => ctx.now().getTime());
  let store = opts.store;
  if (!store) {
    if (ctx.repo.kind === "mongo") store = require("./store/mongoStore").createMongoStore();
    else store = createMemoryStore({ now: ctx.now });
  }
  const pepper = opts.secret || env.DEVELOPER_KEY_SECRET || resolveAuthSecret();
  const config = {
    production,
    // Origins of Styllo's own pages (portal API tester, hosted demo store): always allowed for browser calls.
    firstPartyOrigins: opts.firstPartyOrigins || [...new Set([...list(env.CORS_ORIGINS), ...list(env.DEVELOPER_PORTAL_ORIGINS)])],
    localDevOrigins: opts.localDevOrigins ?? !production,
    appUrl: () => opts.appUrl ?? env.STYLLO_APP_URL ?? env.PUBLIC_APP_URL ?? "",
    tryonTtlSec: () => {
      const n = Number.parseInt(opts.tryonTtlSec ?? env.DEVELOPER_TRYON_TTL_SEC, 10);
      return Number.isFinite(n) ? Math.min(3600, Math.max(60, n)) : 900;
    },
    ipLimitPerMin: opts.ipLimitPerMin ?? 600,
  };
  const limiter = createTokenBucketLimiter({ now: nowMs });
  // Private/loopback webhook targets are refused in every mode; this opt-in is for local testing only and is never honoured in production.
  const allowPrivate = !production && (opts.allowPrivateWebhooks ?? env.DEVELOPER_WEBHOOK_ALLOW_PRIVATE === "1");
  const pollMs = Number.parseInt(env.DEVELOPER_WEBHOOK_POLL_MS, 10);
  const dispatcher = createDispatcher({ store, now: nowMs, production, allowPrivate, pollMs: Number.isFinite(pollMs) && pollMs >= 1000 ? pollMs : 0, ...(opts.dispatcher || {}) });
  kit = {
    ctx,
    store,
    config,
    now: nowMs,
    limiter,
    keys: createKeyService({ store, pepper, now: nowMs }),
    endpoints: createEndpointService({ store, production, allowPrivate }),
    usage: createUsageService({ store, now: nowMs }),
    tryon: createTryOnService({ ctx, store, now: nowMs, ttlSec: config.tryonTtlSec, appUrl: config.appUrl }),
    dispatcher,
    _started: null,
    /** Reload pending webhook deliveries once the store is reachable. Retries on the next call if it fails. */
    ensureStarted() {
      if (!kit._started) {
        kit._started = dispatcher.start().catch((e) => {
          kit._started = null;
          console.error("[developer] webhook queue start failed:", e && e.message);
        });
      }
      return kit._started;
    },
    dispose() {
      dispatcher.stop();
    },
  };
  kits.set(ctx, kit);
  return kit;
}

/**
 * For other modules: emitWebhook(merchantId, "reservation.created", { ... }).
 * Never throws and never blocks the caller on delivery; returns { queued, eventId }.
 */
async function emitWebhook(merchantId, type, data, { kit } = {}) {
  try {
    if (!merchantId || !C.WEBHOOK_EVENTS.includes(type)) return { queued: 0, eventId: null };
    const k = kit || getDeveloperKit(getDefaultContext());
    await k.ensureStarted();
    const { eventId, deliveries } = await k.dispatcher.enqueue(merchantId, type, data);
    return { queued: deliveries.length, eventId };
  } catch (e) {
    console.error("[developer] emitWebhook failed:", e && e.message);
    return { queued: 0, eventId: null };
  }
}

/**
 * Start the webhook dispatcher at boot instead of waiting for the first developer request, so deliveries that
 * were pending (or mid-backoff) when the process stopped resume right away. Safe to call more than once.
 * Wire it in server/index.js after the database is connected:
 *   require("./src/services/developer/kit").startWebhookDispatcher();
 * Never throws (a failed start is retried by the next emitWebhook/developer request).
 */
function startWebhookDispatcher(ctx = getDefaultContext(), opts) {
  const kit = getDeveloperKit(ctx, opts);
  return kit.ensureStarted().then(() => kit);
}

module.exports = { getDeveloperKit, emitWebhook, startWebhookDispatcher };
