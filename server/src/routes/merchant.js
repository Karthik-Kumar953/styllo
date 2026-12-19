const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate, ensureSweeper } = require("../services/commerce/gate");
const { ok, list, wrap, errorHandler, notFoundHandler, parsePaging } = require("../services/commerce/http");
const { E, ApiError } = require("../services/commerce/errors");
const { getAuthKit } = require("../services/auth");
const products = require("../services/commerce/productService");
const inventory = require("../services/commerce/inventoryService");
const reservations = require("../services/commerce/reservationService");
const merchants = require("../services/commerce/merchantService");
const { importCsv, exportCsv } = require("../services/commerce/importService");
const { createDraft } = require("../services/commerce/draftService");
const { getAnalytics } = require("../services/commerce/analyticsService");

const MAX_CSV_CHARS = 2_000_000;

/**
 * Mounted by the lead at /api/merchant. Every route needs a merchant_owner or
 * merchant_staff token; the merchant is taken from the token, never the request.
 * Owner-only: PUT profile, stores, staff, DELETE product.
 */
function createMerchantRouter({ ctx = getDefaultContext(), secret, sweeper = true, describeImage, draftVisionDaily } = {}) {
  const { mw } = getAuthKit(ctx, { secret });
  const stop = ensureSweeper(ctx, { enabled: sweeper });
  const router = express.Router();
  const owner = mw.requireRole("merchant_owner");
  const scoped = [mw.requireAuth, mw.requireMerchant];

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(express.json({ limit: "2mb" }));
  router.use(createGate(ctx));
  router.use(scoped);

  const mid = (req) => req.merchantId;

  // Each draft may send the photo to the paid vision model, so that part is capped per merchant per UTC day.
  // Over the cap the draft is still created, just without the AI description.
  const visionCap = (() => {
    const n = Number.parseInt(draftVisionDaily ?? process.env.COMMERCE_DRAFT_VISION_DAILY, 10);
    return Number.isFinite(n) && n >= 0 ? n : 50;
  })();
  const visionUse = new Map(); // merchantId -> { day, count }
  const takeVision = (merchantId) => {
    const day = ctx.now().toISOString().slice(0, 10);
    let u = visionUse.get(merchantId);
    if (!u || u.day !== day) {
      if (visionUse.size > 5000) for (const [k, v] of visionUse) if (v.day !== day) visionUse.delete(k);
      u = { day, count: 0 };
      visionUse.set(merchantId, u);
    }
    if (u.count >= visionCap) return false;
    u.count += 1;
    return true;
  };
  const releaseVision = (merchantId) => {
    const u = visionUse.get(merchantId);
    if (u && u.count > 0) u.count -= 1;
  };

  // profile
  router.get("/profile", wrap(async (req, res) => ok(res, await merchants.getProfile(ctx, mid(req)))));
  router.put("/profile", owner, wrap(async (req, res) => ok(res, await merchants.updateProfile(ctx, mid(req), req.body))));

  // stores
  router.get("/stores", wrap(async (req, res) => ok(res, await merchants.listStores(ctx, mid(req)))));
  router.post("/stores", owner, wrap(async (req, res) => ok(res, await merchants.createStore(ctx, mid(req), req.body), 201)));
  router.put("/stores/:id", owner, wrap(async (req, res) => ok(res, await merchants.updateStore(ctx, mid(req), req.params.id, req.body))));

  // staff
  router.get("/staff", owner, wrap(async (req, res) => ok(res, await merchants.listStaff(ctx, mid(req)))));
  router.post("/staff", owner, wrap(async (req, res) => ok(res, await merchants.addStaff(ctx, mid(req), req.body), 201)));
  router.delete("/staff/:userId", owner, wrap(async (req, res) => ok(res, await merchants.deactivateStaff(ctx, mid(req), req.params.userId))));

  // products: import/export are declared before /:id
  router.get("/products/export", wrap(async (req, res) => {
    const csv = await exportCsv(ctx, mid(req));
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", 'attachment; filename="styllo-products.csv"');
    res.send(csv);
  }));
  router.post("/products/import", express.text({ type: ["text/csv", "text/plain", "application/csv"], limit: "2mb" }), wrap(async (req, res) => {
    const text = typeof req.body === "string" ? req.body : req.body && typeof req.body.csv === "string" ? req.body.csv : "";
    if (text.length > MAX_CSV_CHARS) throw new ApiError(413, "payload_too_large", "The CSV is larger than 2 MB.");
    ok(res, await importCsv(ctx, mid(req), req.auth.userId, text));
  }));
  router.get("/products", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const { items, total } = await products.listProducts(ctx, mid(req), { ...req.query, skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  router.post("/products", wrap(async (req, res) => ok(res, await products.createProduct(ctx, mid(req), req.body), 201)));
  router.get("/products/:id", wrap(async (req, res) => ok(res, await products.getProduct(ctx, mid(req), req.params.id))));
  router.put("/products/:id", wrap(async (req, res) => ok(res, await products.updateProduct(ctx, mid(req), req.params.id, req.body))));
  router.delete("/products/:id", owner, wrap(async (req, res) => ok(res, await products.deleteProduct(ctx, mid(req), req.params.id))));
  router.delete("/products/:id/variants/:variantId", wrap(async (req, res) => ok(res, await products.deleteVariant(ctx, mid(req), req.params.id, req.params.variantId))));

  // digitization drafts
  router.post("/drafts", wrap(async (req, res) => {
    // Reserve one description up front (the model call happens inside createDraft), and give it back if the
    // photo is rejected before any model call is made.
    const allowed = takeVision(mid(req));
    let draft;
    try {
      draft = await createDraft(ctx, mid(req), req.body, !allowed ? { describe: async () => null } : describeImage ? { describe: describeImage } : undefined);
    } catch (err) {
      if (allowed) releaseVision(mid(req));
      throw err;
    }
    if (allowed) return ok(res, draft, 201);
    const note = `The daily limit for AI descriptions (${visionCap}) was reached, so this draft has no AI description. Write one yourself, or try again tomorrow.`;
    ok(res, { ...draft, visionLimited: true, notes: [...draft.notes, note] }, 201);
  }));

  // inventory
  router.get("/inventory", wrap(async (req, res) => {
    await reservations.lazySweep(ctx);
    ok(res, await inventory.listInventory(ctx, mid(req), { storeId: req.query.storeId, lowStock: req.query.lowStock === "1" || req.query.lowStock === "true" }));
  }));
  router.post("/inventory/adjust", wrap(async (req, res) => {
    const r = await inventory.adjustStock(ctx, mid(req), req.auth.userId, req.body);
    ok(res, r, r.duplicate ? 200 : 201);
  }));
  router.patch("/inventory", wrap(async (req, res) => ok(res, await inventory.setThreshold(ctx, mid(req), req.body))));
  router.get("/inventory/movements", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query, { defaultSize: 50, maxSize: 200 });
    const { items, total } = await inventory.listMovements(ctx, mid(req), { variantId: req.query.variantId, storeId: req.query.storeId, skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  router.get("/reorder-suggestions", wrap(async (req, res) => {
    ok(res, await inventory.reorderSuggestions(ctx, mid(req), { leadTimeDays: req.query.leadTimeDays === undefined ? 7 : req.query.leadTimeDays }));
  }));

  // reservations
  router.get("/reservations", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const { items, total } = await reservations.listForMerchant(ctx, mid(req), { status: req.query.status, storeId: req.query.storeId, skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  router.patch("/reservations/:id", wrap(async (req, res) => ok(res, await reservations.updateStatusByMerchant(ctx, mid(req), req.auth.userId, req.params.id, req.body))));

  // analytics
  router.get("/analytics", wrap(async (req, res) => ok(res, await getAnalytics(ctx, mid(req), { days: req.query.days }))));

  router.use(notFoundHandler);
  router.use(errorHandler);
  router.dispose = stop;
  return router;
}

module.exports = { createMerchantRouter };
