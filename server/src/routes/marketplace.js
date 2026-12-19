const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate, ensureSweeper } = require("../services/commerce/gate");
const { ok, list, wrap, errorHandler, notFoundHandler, parsePaging } = require("../services/commerce/http");
const { E } = require("../services/commerce/errors");
const { getAuthKit } = require("../services/auth");
const { createRateLimiter } = require("../services/auth/rateLimiter");
const market = require("../services/commerce/marketplaceService");
const reservations = require("../services/commerce/reservationService");

/**
 * Mounted by the lead at /api/marketplace. Reads are public; reservations need
 * a customer token; events accept an optional token.
 */
function createMarketplaceRouter({ ctx = getDefaultContext(), secret, sweeper = true, eventMax = 60, eventDedupeMs = 60_000, nowMs = () => Date.now() } = {}) {
  const { mw } = getAuthKit(ctx, { secret });
  const stop = ensureSweeper(ctx, { enabled: sweeper });
  const eventLimiter = createRateLimiter({ max: eventMax, windowMs: 60 * 1000 });
  // Public analytics events are unauthenticated, so an identical (ip, type, product) event inside the window is
  // acknowledged but not stored again; otherwise one client could inflate a merchant's view counts at will.
  const recentEvents = new Map(); // key -> expiry (ms)
  const reserveLimiter = createRateLimiter({ max: 30, windowMs: 10 * 60 * 1000 });
  const customer = [mw.requireAuth, mw.requireRole("customer")];
  const router = express.Router();

  router.use(express.json({ limit: "20kb" }));
  router.use(createGate(ctx));
  router.use((req, res, next) => {
    if (!req.path.includes("/image/")) res.set("Cache-Control", "no-store");
    next();
  });

  router.get("/stores", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query, { defaultSize: 50, maxSize: 100 });
    const { items, total } = await market.listStores(ctx, req.query, { skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  router.get("/stores/:id", wrap(async (req, res) => ok(res, await market.getStore(ctx, req.params.id, req.query))));

  router.get("/products", wrap(async (req, res) => {
    await reservations.lazySweep(ctx);
    const { page, pageSize, skip } = parsePaging(req.query);
    const { items, total } = await market.searchProducts(ctx, req.query, { skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  router.get("/products/:id", wrap(async (req, res) => {
    await reservations.lazySweep(ctx);
    ok(res, await market.getProductDetail(ctx, req.params.id, req.query));
  }));
  router.get("/products/:id/image/:index", wrap(async (req, res) => {
    const { mime, bytes } = await market.getProductImage(ctx, req.params.id, req.params.index);
    res.set({ "Content-Type": mime, "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff" });
    res.send(bytes);
  }));

  router.post("/reservations", ...customer, wrap(async (req, res) => {
    const gate = reserveLimiter.hit(req.auth.userId);
    if (!gate.allowed) throw E.tooMany("Too many reservation attempts. Try again shortly.", gate.retryAfterSec);
    const r = await reservations.createReservation(ctx, { _id: req.auth.userId, name: req.auth.user.name }, req.body);
    if (!r.duplicate) {
      // M6B webhook: ids/qty/status only, never customer identity. Fire-and-forget; emitWebhook never throws.
      const v = r.reservation;
      const { getDeveloperKit, emitWebhook } = require("../services/developer/kit");
      emitWebhook(v.merchantId, "reservation.created", {
        reservationId: v._id, productId: v.productId, variantId: v.variantId, storeId: v.storeId,
        qty: v.qty, status: v.status, expiresAt: v.expiresAt,
      }, { kit: getDeveloperKit(ctx) });
    }
    ok(res, r.reservation, r.duplicate ? 200 : 201);
  }));
  router.get("/reservations", ...customer, wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const { items, total } = await reservations.listForCustomer(ctx, req.auth.userId, { skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  router.delete("/reservations/:id", ...customer, wrap(async (req, res) => ok(res, await reservations.cancelByCustomer(ctx, req.auth.userId, req.params.id))));

  router.post("/events", mw.optionalAuth, wrap(async (req, res) => {
    const gate = eventLimiter.hit(req.ip || "unknown");
    if (!gate.allowed) throw E.tooMany("Too many events.", gate.retryAfterSec);
    const b = req.body;
    const key = b && typeof b.type === "string" && typeof b.productId === "string" ? `${req.ip || "unknown"}|${b.type}|${b.productId}` : null;
    const t = nowMs();
    if (key && eventDedupeMs > 0) {
      if (recentEvents.size > 5000) for (const [k, until] of recentEvents) if (until <= t) recentEvents.delete(k);
      if ((recentEvents.get(key) || 0) > t) return ok(res, { recorded: false, duplicate: true }, 200);
    }
    const result = await market.recordPublicEvent(ctx, req.auth ? req.auth.user : null, req.body);
    if (key && eventDedupeMs > 0) recentEvents.set(key, t + eventDedupeMs);
    ok(res, result, 201);
  }));

  router.use(notFoundHandler);
  router.use(errorHandler);
  router.dispose = stop;
  return router;
}

module.exports = { createMarketplaceRouter };
