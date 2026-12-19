const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate } = require("../services/commerce/gate");
const { ok, wrap, errorHandler, notFoundHandler } = require("../services/commerce/http");
const { E } = require("../services/commerce/errors");
const { getAuthKit } = require("../services/auth");
const { requireAdmin } = require("../middleware/adminAuth");
const { getDefaultUsageStore } = require("../services/analytics/usageStore");
const { createSessionSource } = require("../services/analytics/sessionSource");
const { buildPlatformDashboard } = require("../services/analytics/platformService");
const { buildMerchantDashboard } = require("../services/analytics/merchantService");

const DEFAULT_DAYS = 30;
const MAX_DAYS = 180;

function parseDays(query) {
  if (query.days === undefined || query.days === "") return DEFAULT_DAYS;
  const n = Number(query.days);
  if (!Number.isInteger(n) || n < 1 || n > MAX_DAYS) throw E.badRequest(`days must be a whole number from 1 to ${MAX_DAYS}.`);
  return n;
}

/**
 * Mounted by the lead at /api/analytics.
 *   GET /platform?days=30   admin token (Authorization: Bearer ADMIN_TOKEN)
 *   GET /merchant?days=30&storeId=   merchant_owner / merchant_staff token; tenant comes from the token
 * Read-only. Every figure is computed from recorded rows; missing data is
 * reported as unavailable or "insufficient", never invented.
 */
function createAnalyticsRouter({
  ctx = getDefaultContext(),
  secret,
  usageStore = getDefaultUsageStore(),
  sessionSource = createSessionSource(),
  now = () => ctx.now(),
} = {}) {
  const { mw } = getAuthKit(ctx, { secret });
  const router = express.Router();

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.get(
    "/platform",
    requireAdmin,
    wrap(async (req, res) => {
      const days = parseDays(req.query);
      ok(res, await buildPlatformDashboard({ ctx, usageStore, sessionSource, days, now: now() }));
    }),
  );

  router.get(
    "/merchant",
    mw.requireAuth,
    mw.requireMerchant,
    createGate(ctx),
    wrap(async (req, res) => {
      const days = parseDays(req.query);
      const storeId = typeof req.query.storeId === "string" && req.query.storeId ? req.query.storeId : undefined;
      ok(res, await buildMerchantDashboard({ ctx, merchantId: req.merchantId, days, storeId, now: now() }));
    }),
  );

  router.use(notFoundHandler);
  router.use(errorHandler);
  return router;
}

module.exports = { createAnalyticsRouter };
