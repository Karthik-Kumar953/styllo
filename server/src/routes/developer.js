const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate } = require("../services/commerce/gate");
const { ok, list, wrap, errorHandler, notFoundHandler, parsePaging } = require("../services/commerce/http");
const { E } = require("../services/commerce/errors");
const { getAuthKit } = require("../services/auth");
const { getDeveloperKit, emitWebhook } = require("../services/developer/kit");
const catalogView = require("../services/developer/catalogView");
const { syncCatalog, requestHash } = require("../services/developer/catalogSync");
const { deliveryView } = require("../services/developer/webhooks");
const C = require("../services/developer/constants");

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const IDEM_RE = /^[\w.:-]{1,128}$/;
const TOUCH_EVERY_MS = 60_000;
const coded = (err, code) => Object.assign(err, { code });

/* ---------------------------------------------------------------- */
/* Management API for merchant owners. Mount at /api/developer.     */
/* ---------------------------------------------------------------- */

function createDeveloperRouter({ ctx = getDefaultContext(), secret, kit = getDeveloperKit(ctx, { secret }) } = {}) {
  const { mw } = getAuthKit(ctx, { secret });
  const router = express.Router();
  const mid = (req) => req.merchantId;

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(express.json({ limit: "100kb" }));
  router.use(createGate(ctx));
  router.use(mw.requireAuth, mw.requireMerchant, mw.requireRole("merchant_owner"));
  router.use((_req, _res, next) => {
    kit.ensureStarted().then(() => next(), next);
  });

  router.get("/meta", (_req, res) =>
    ok(res, {
      apiVersion: C.API_VERSION,
      scopes: C.SCOPES,
      publishableScopes: C.PUBLISHABLE_SCOPES,
      defaultScopes: C.DEFAULT_SCOPES,
      events: C.WEBHOOK_EVENTS,
      limits: { keys: C.MAX_KEYS_PER_MERCHANT, endpoints: C.MAX_ENDPOINTS_PER_MERCHANT, syncRows: C.MAX_SYNC_ROWS, defaultRatePerMin: C.DEFAULT_RATE_LIMIT_PER_MIN },
      mode: "test",
    }),
  );

  // keys
  router.get("/keys", wrap(async (req, res) => ok(res, await kit.keys.list(mid(req)))));
  router.post("/keys", wrap(async (req, res) => ok(res, (await kit.keys.create(mid(req), req.body)).record, 201)));
  router.patch("/keys/:id", wrap(async (req, res) => ok(res, await kit.keys.update(mid(req), req.params.id, req.body || {}))));
  router.post("/keys/:id/rotate", wrap(async (req, res) => ok(res, (await kit.keys.rotate(mid(req), req.params.id, req.body || {})).record, 201)));
  router.delete("/keys/:id", wrap(async (req, res) => ok(res, await kit.keys.revoke(mid(req), req.params.id))));

  // usage
  router.get("/usage", wrap(async (req, res) => ok(res, await kit.usage.summary(mid(req), { days: req.query.days, keyId: req.query.keyId }))));

  // webhooks
  router.get("/webhooks", wrap(async (req, res) => ok(res, await kit.endpoints.list(mid(req)))));
  router.post("/webhooks", wrap(async (req, res) => ok(res, await kit.endpoints.create(mid(req), req.body), 201)));
  router.patch("/webhooks/:id", wrap(async (req, res) => ok(res, await kit.endpoints.update(mid(req), req.params.id, req.body || {}))));
  router.post("/webhooks/:id/rotate-secret", wrap(async (req, res) => ok(res, await kit.endpoints.rotateSecret(mid(req), req.params.id))));
  router.delete("/webhooks/:id", wrap(async (req, res) => ok(res, await kit.endpoints.remove(mid(req), req.params.id))));
  router.post("/webhooks/:id/test", wrap(async (req, res) => {
    const endpoint = await kit.endpoints.load(mid(req), req.params.id);
    const { eventId, deliveries } = await kit.dispatcher.enqueue(mid(req), "webhook.test", { message: "This is a test event from Styllo." }, { endpointIds: [endpoint._id], force: true });
    ok(res, { eventId, deliveries: deliveries.map(deliveryView) }, 202);
  }));
  router.get("/deliveries", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query, { defaultSize: 25, maxSize: 100 });
    const { items, total } = await kit.store.listDeliveries({ merchantId: mid(req), endpointId: req.query.endpointId, status: req.query.status, skip, limit: pageSize });
    list(res, items.map(deliveryView), page, pageSize, total);
  }));
  router.post("/deliveries/:id/retry", wrap(async (req, res) => ok(res, deliveryView(await kit.dispatcher.retry(mid(req), req.params.id)), 202)));

  router.use(notFoundHandler);
  router.use(errorHandler);
  router.dispose = () => kit.dispose();
  return router;
}

/* ---------------------------------------------------------------- */
/* Public versioned API. Mount at /api/v1, BEFORE the global CORS.  */
/* ---------------------------------------------------------------- */

function createPublicApiRouter({ ctx = getDefaultContext(), secret, kit = getDeveloperKit(ctx, { secret }) } = {}) {
  const router = express.Router();
  const cfg = kit.config;

  const isFirstParty = (origin) => cfg.firstPartyOrigins.includes(origin);
  const originAllowedForKey = (origin, key) => key.allowedOrigins.includes(origin) || isFirstParty(origin) || (cfg.localDevOrigins && LOCAL_ORIGIN.test(origin));

  // CORS: bearer tokens, no cookies, so a wildcard is safe; real origin enforcement is per publishable key below.
  router.use((req, res, next) => {
    res.set({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, Idempotency-Key",
      "Access-Control-Expose-Headers": "X-RateLimit-Limit, X-RateLimit-Remaining, Retry-After, Idempotent-Replay",
      "Access-Control-Max-Age": "600",
      "Cache-Control": "no-store",
      "Styllo-Api-Version": C.API_VERSION,
    });
    if (req.method === "OPTIONS") return res.sendStatus(204);
    return next();
  });

  // Per-IP guard so unauthenticated floods and key guessing are throttled before any lookup.
  router.use((req, res, next) => {
    const r = kit.limiter.take(`ip:${req.ip || "unknown"}`, cfg.ipLimitPerMin);
    if (!r.allowed) {
      res.set("Retry-After", String(r.retryAfterSec));
      return next(E.tooMany("Too many requests from this address.", r.retryAfterSec));
    }
    return next();
  });
  router.use(express.json({ limit: "1mb" }));
  router.use(createGate(ctx));

  // Unauthenticated: the session id is the capability. Used by the hosted Mirror to show the product being tried on.
  router.get("/tryon-sessions/:id/context", wrap(async (req, res) => ok(res, await kit.tryon.context(req.params.id))));

  const authenticate = wrap(async (req, res, next) => {
    await kit.ensureStarted();
    const h = req.headers.authorization;
    const m = typeof h === "string" ? /^Bearer\s+(\S+)$/i.exec(h) : null;
    const key = m ? await kit.keys.authenticate(m[1]) : null;
    if (!key) throw E.unauthorized("Missing or invalid API key. Send it as: Authorization: Bearer <key>.", "invalid_api_key");
    const origin = req.get("origin");
    req.apiKey = key;
    // Count every authenticated request, including rejected ones, once it finishes.
    res.on("finish", () => {
      const route = `${req.method} ${req.route ? req.route.path : "unmatched"}`;
      kit.usage.record({ merchantId: key.merchantId, keyId: key._id, route, status: res.statusCode }).catch(() => {});
    });
    if (key.type === "secret" && origin && !isFirstParty(origin)) {
      throw coded(E.forbidden("Secret keys must never be used in a browser. Use a publishable key there."), "secret_key_in_browser");
    }
    if (key.type === "publishable" && origin && !originAllowedForKey(origin, key)) {
      throw coded(E.forbidden(`Origin ${origin} is not allowed for this key. Add it to the key's allowed origins.`), "origin_not_allowed");
    }
    const rl = kit.limiter.take(`key:${key._id}`, key.rateLimitPerMin);
    res.set({ "X-RateLimit-Limit": String(rl.limit), "X-RateLimit-Remaining": String(rl.remaining) });
    if (!rl.allowed) {
      res.set("Retry-After", String(rl.retryAfterSec));
      throw E.tooMany(`Rate limit of ${rl.limit} requests per minute exceeded for this key.`, rl.retryAfterSec);
    }
    const t = kit.now();
    if (!key.lastUsedAt || t - new Date(key.lastUsedAt).getTime() > TOUCH_EVERY_MS) kit.store.touchKey(key._id, new Date(t)).catch(() => {});
    next();
  });

  const need = (scope) => (req, _res, next) => {
    if (!req.apiKey.scopes.includes(scope)) {
      return next(Object.assign(E.forbidden(`This key lacks the "${scope}" scope.`), { code: "insufficient_scope", details: { required: scope } }));
    }
    return next();
  };
  const secretOnly = (req, _res, next) =>
    req.apiKey.type === "secret" ? next() : next(Object.assign(E.forbidden("This endpoint requires a secret key."), { code: "secret_key_required" }));

  const mid = (req) => req.apiKey.merchantId;
  const statusFilter = (req) => {
    if (req.apiKey.type !== "secret") return "published";
    const s = req.query.status;
    if (s === undefined || s === "published") return "published";
    if (s === "draft" || s === "all") return s;
    throw E.badRequest("status must be published, draft or all.");
  };

  router.use(authenticate);

  router.get("/me", wrap(async (req, res) => {
    const m = await ctx.repo.getMerchant(mid(req));
    const k = req.apiKey;
    ok(res, { keyId: k._id, type: k.type, mode: "test", scopes: k.scopes, rateLimitPerMin: k.rateLimitPerMin, allowedOrigins: k.allowedOrigins, merchant: { id: mid(req), name: m ? m.name : "" } });
  }));

  // catalog (read)
  router.get("/products", need("catalog:read"), wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query, { defaultSize: 20, maxSize: 100 });
    const { items, total } = await catalogView.listProducts(ctx, mid(req), { q: req.query.q, category: req.query.category, status: statusFilter(req), skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  router.get("/products/:id", need("catalog:read"), wrap(async (req, res) => ok(res, await catalogView.getProduct(ctx, mid(req), req.params.id, { status: statusFilter(req) }))));
  router.get("/variants", need("catalog:read"), wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query, { defaultSize: 50, maxSize: 200 });
    const { items, total } = await catalogView.listVariants(ctx, mid(req), { sku: req.query.sku, productId: req.query.productId, status: statusFilter(req), skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  router.get("/variants/:id", need("catalog:read"), wrap(async (req, res) => ok(res, await catalogView.getVariant(ctx, mid(req), req.params.id, { status: statusFilter(req) }))));

  // catalog sync (write)
  router.post("/catalog/sync", secretOnly, need("catalog:write"), wrap(async (req, res) => {
    const idemKey = req.get("idempotency-key");
    if (idemKey !== undefined && !IDEM_RE.test(idemKey)) throw E.badRequest("Idempotency-Key must be 1-128 characters: letters, digits, . _ : -");
    const hash = requestHash(req.body);
    if (idemKey) {
      const prior = await kit.store.getIdem(mid(req), idemKey);
      if (prior) {
        if (prior.requestHash !== hash) throw E.conflict("idempotency_key_reuse", "This Idempotency-Key was already used with a different request body.");
        res.set("Idempotent-Replay", "true");
        return res.status(prior.status).json(prior.response);
      }
    }
    const result = await syncCatalog(ctx, mid(req), req.body);
    const response = { success: true, data: result };
    if (idemKey) await kit.store.putIdem({ merchantId: mid(req), key: idemKey, requestHash: hash, status: 200, response });
    if (result.summary.created + result.summary.updated > 0) {
      emitWebhook(mid(req), "catalog.synced", { ...result.summary }, { kit }).catch(() => {});
    }
    return res.status(200).json(response);
  }));

  // try-on sessions
  router.post("/tryon-sessions", need("tryon:create"), wrap(async (req, res) => {
    const key = req.apiKey;
    const origin = req.get("origin");
    if (key.type === "publishable" && !origin) throw Object.assign(E.badRequest("Publishable keys must call this endpoint from a browser (Origin header required)."), { code: "origin_required" });
    const { _event, ...session } = await kit.tryon.create({ merchantId: mid(req), keyId: key._id, origin, body: req.body });
    emitWebhook(mid(req), "tryon.session_created", _event, { kit }).catch(() => {});
    ok(res, session, 201);
  }));

  // usage for the key's merchant
  router.get("/usage", secretOnly, wrap(async (req, res) => ok(res, await kit.usage.summary(mid(req), { days: req.query.days }))));

  // webhooks (secret key + webhooks scope)
  router.get("/webhooks", secretOnly, need("webhooks"), wrap(async (req, res) => ok(res, await kit.endpoints.list(mid(req)))));
  router.post("/webhooks", secretOnly, need("webhooks"), wrap(async (req, res) => ok(res, await kit.endpoints.create(mid(req), req.body), 201)));
  router.delete("/webhooks/:id", secretOnly, need("webhooks"), wrap(async (req, res) => ok(res, await kit.endpoints.remove(mid(req), req.params.id))));

  router.use(notFoundHandler);
  router.use(errorHandler);
  router.dispose = () => kit.dispose();
  return router;
}

module.exports = { createDeveloperRouter, createPublicApiRouter, emitWebhook };
