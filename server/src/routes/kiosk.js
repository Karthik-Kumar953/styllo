const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate } = require("../services/commerce/gate");
const { ok, list, wrap, errorHandler, notFoundHandler } = require("../services/commerce/http");
const { E } = require("../services/commerce/errors");
const { getAuthKit, resolveAuthSecret } = require("../services/auth");
const { createRateLimiter } = require("../services/auth/rateLimiter");
const reservations = require("../services/commerce/reservationService");
const { getKioskStore } = require("../services/kiosk");
const { createKioskTokenService } = require("../services/kiosk/kioskTokens");
const svc = require("../services/kiosk/kioskService");
const { createExitPinService } = require("../services/kiosk/exitPin");

/**
 * Mounted by the lead at /api/kiosk.
 *
 * Staff (merchant_owner / merchant_staff user token), merchant from the token:
 *   POST   /staff/sessions        { storeId, label? } -> { kiosk, token, expiresAt }   start a kiosk for a store
 *   GET    /staff/sessions                               active kiosks of this merchant
 *   DELETE /staff/sessions/:id                           end a kiosk (revokes its token and open handoffs)
 *   GET    /staff/trial-requests?storeId&status          trial-room queue (no customer data exists on a request)
 *   PATCH  /staff/trial-requests/:id { status, note? }   pending|ready|collected|unavailable|cancelled
 *   GET    /staff/exit-pin                               { configured, updatedAt } (never the PIN or hash)
 *   PUT    /staff/exit-pin { pin }       OWNER only      set/reset the staff exit PIN (6-10 digits), lifts every lockout
 *   DELETE /staff/exit-pin               OWNER only      remove it (staff exit then needs a staff sign-in)
 *   POST   /staff/sessions/:id/unlock    OWNER only      lift a kiosk's PIN lockout
 *
 * Kiosk device (scoped kiosk token; one store, no customer data):
 *   GET  /context | GET /catalog?q&category&page&pageSize&ids | GET /lookup?code
 *   GET|POST /trial-requests · DELETE /trial-requests/:id
 *   POST /handoffs { items:[{productId,variantId?}] }  (<= 8, 10 min, single use)
 *   POST /events { type:'try_on'|'shortlist', productId } · POST /reset
 *   POST /exit { pin } (alias /end)  staff exit: verifies the staff PIN, then ends this kiosk. 5 wrong tries in
 *                                    15 min lock the kiosk's PIN until the owner unlocks or resets it.
 *
 * Public:
 *   POST /handoffs/redeem { token }  -> one successful redemption per token
 */
function createKioskRouter({ ctx = getDefaultContext(), secret, kstore } = {}) {
  const auth = getAuthKit(ctx, { secret });
  const store = kstore || getKioskStore(ctx);
  const tokens = createKioskTokenService({ secret: secret || resolveAuthSecret(), now: () => ctx.now().getTime() });
  const deps = { ctx, kstore: store, tokens };
  const pins = createExitPinService({ secret: secret || resolveAuthSecret() });

  const redeemLimiter = createRateLimiter({ max: 30, windowMs: 10 * 60 * 1000, now: () => ctx.now().getTime() });
  const kioskLimiter = createRateLimiter({ max: 600, windowMs: 60 * 1000, now: () => ctx.now().getTime() });
  const trialLimiter = createRateLimiter({ max: 30, windowMs: 10 * 60 * 1000, now: () => ctx.now().getTime() });
  const handoffLimiter = createRateLimiter({ max: 20, windowMs: 10 * 60 * 1000, now: () => ctx.now().getTime() });
  const exitLimiter = createRateLimiter({ max: 30, windowMs: 15 * 60 * 1000, now: () => ctx.now().getTime() });
  const staffLimiter = createRateLimiter({ max: 60, windowMs: 60 * 1000, now: () => ctx.now().getTime() });

  const router = express.Router();
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(express.json({ limit: "20kb" }));
  router.use(createGate(ctx));
  router.use((_req, _res, next) => {
    Promise.resolve(store.ready()).then(() => next(), next);
  });

  const limit = (limiter, keyOf, message = "Too many requests. Slow down a little.") => (req, _res, next) => {
    const gate = limiter.hit(keyOf(req));
    if (!gate.allowed) return next(E.tooMany(message, gate.retryAfterSec));
    return next();
  };

  /** Kiosk bearer token only: user tokens are not accepted here. */
  const requireKiosk = wrap(async (req, _res, next) => {
    const h = req.headers.authorization;
    const m = typeof h === "string" ? /^Bearer\s+(\S+)$/i.exec(h) : null;
    if (!m) throw E.unauthorized("This device is not signed in as a kiosk.", "invalid_kiosk_token");
    req.kiosk = await svc.authenticateKiosk(deps, m[1]);
    next();
  });
  const kiosk = [requireKiosk, limit(kioskLimiter, (req) => req.kiosk.kioskId)];
  const owner = auth.mw.requireRole("merchant_owner");
  const staff = [auth.mw.requireAuth, auth.mw.requireMerchant, limit(staffLimiter, (req) => req.auth.userId)];

  // ---- public ---------------------------------------------------------
  router.post("/handoffs/redeem", limit(redeemLimiter, (req) => req.ip || "unknown", "Too many attempts. Try again in a few minutes."), wrap(async (req, res) => {
    const token = req.body && typeof req.body.token === "string" ? req.body.token : "";
    ok(res, await svc.redeemHandoff(ctx, store, token));
  }));

  // ---- staff ----------------------------------------------------------
  router.post("/staff/sessions", ...staff, wrap(async (req, res) => {
    const body = req.body || {};
    ok(res, await svc.startKiosk(deps, { merchantId: req.merchantId, userId: req.auth.userId, storeId: body.storeId, label: body.label }), 201);
  }));
  router.get("/staff/sessions", ...staff, wrap(async (req, res) => {
    const items = await svc.listKiosks(deps, req.merchantId);
    list(res, items, 1, Math.max(1, items.length), items.length);
  }));
  router.delete("/staff/sessions/:id", ...staff, wrap(async (req, res) => ok(res, await svc.endKioskByStaff(deps, req.merchantId, req.params.id))));
  // Staff exit PIN: owner-provisioned, scrypt-hashed server-side, no default.
  router.get("/staff/exit-pin", ...staff, wrap(async (req, res) => ok(res, await pins.status(deps, req.merchantId))));
  router.put("/staff/exit-pin", ...staff, owner, wrap(async (req, res) => {
    const body = req.body || {};
    ok(res, await pins.set(deps, { merchantId: req.merchantId, userId: req.auth.userId, pin: body.pin }));
  }));
  router.delete("/staff/exit-pin", ...staff, owner, wrap(async (req, res) => ok(res, await pins.remove(deps, req.merchantId))));
  router.post("/staff/sessions/:id/unlock", ...staff, owner, wrap(async (req, res) => ok(res, await pins.unlock(deps, req.merchantId, req.params.id))));
  router.get("/staff/trial-requests", ...staff, wrap(async (req, res) => {
    const items = await svc.listStaffTrials(ctx, store, req.merchantId, req.query);
    list(res, items, 1, Math.max(1, items.length), items.length);
  }));
  router.patch("/staff/trial-requests/:id", ...staff, wrap(async (req, res) => ok(res, await svc.updateTrialByStaff(ctx, store, req.merchantId, req.auth.userId, req.params.id, req.body))));

  // ---- kiosk device ---------------------------------------------------
  router.get("/context", ...kiosk, wrap(async (req, res) => {
    const status = await pins.status(deps, req.kiosk.merchantId);
    ok(res, { ...svc.contextView(req.kiosk), exitPinSet: status.configured });
  }));
  router.get("/catalog", ...kiosk, wrap(async (req, res) => {
    await reservations.lazySweep(ctx);
    const r = await svc.catalog(ctx, req.kiosk, req.query);
    ok(res, r);
  }));
  router.get("/lookup", ...kiosk, wrap(async (req, res) => {
    await reservations.lazySweep(ctx);
    ok(res, await svc.lookup(ctx, req.kiosk, req.query.code));
  }));
  router.get("/trial-requests", ...kiosk, wrap(async (req, res) => {
    const items = await svc.listShopperTrials(ctx, store, req.kiosk);
    list(res, items, 1, Math.max(1, items.length), items.length);
  }));
  router.post("/trial-requests", ...kiosk, limit(trialLimiter, (req) => req.kiosk.kioskId, "Too many trial-room requests. Please ask a staff member."), wrap(async (req, res) => {
    const r = await svc.createTrial(deps, req.kiosk, req.body);
    ok(res, r.request, r.duplicate ? 200 : 201);
  }));
  router.delete("/trial-requests/:id", ...kiosk, wrap(async (req, res) => ok(res, await svc.cancelByShopper(deps, req.kiosk, req.params.id))));
  router.post("/handoffs", ...kiosk, limit(handoffLimiter, (req) => req.kiosk.kioskId, "Too many share codes. Wait a few minutes."), wrap(async (req, res) => ok(res, await svc.createHandoff(deps, req.kiosk, req.body), 201)));
  router.post("/events", ...kiosk, wrap(async (req, res) => ok(res, await svc.recordEvent(ctx, req.kiosk, req.body), 201)));
  /** Shopper session wiped on the device: any unredeemed share code dies with it. */
  router.post("/reset", ...kiosk, wrap(async (req, res) => ok(res, { revoked: await store.revokeHandoffsForKiosk(req.kiosk.kioskId, ctx.now()) })));
  /** Staff exit: only with the owner-provisioned PIN. Staff can also sign in and use DELETE /staff/sessions/:id. */
  const staffExit = wrap(async (req, res) => {
    await pins.verify(deps, req.kiosk, req.body);
    await svc.endKioskByStaff(deps, req.kiosk.merchantId, req.kiosk.kioskId);
    ok(res, { ended: true });
  });
  router.post("/exit", ...kiosk, limit(exitLimiter, (req) => req.kiosk.kioskId, "Too many exit attempts. Ask a staff member to sign in."), staffExit);
  router.post("/end", ...kiosk, limit(exitLimiter, (req) => req.kiosk.kioskId, "Too many exit attempts. Ask a staff member to sign in."), staffExit);

  router.use(notFoundHandler);
  router.use(errorHandler);
  router.dispose = () => {};
  return router;
}

module.exports = { createKioskRouter };
