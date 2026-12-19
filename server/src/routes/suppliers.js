const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate } = require("../services/commerce/gate");
const { ok, list, wrap, errorHandler, notFoundHandler, parsePaging } = require("../services/commerce/http");
const { E } = require("../services/commerce/errors");
const { getAuthKit } = require("../services/auth");
const { createRateLimiter } = require("../services/auth/rateLimiter");
const { getSupplyContext } = require("../services/suppliers/context");
const profiles = require("../services/suppliers/profileService");
const catalog = require("../services/suppliers/catalogService");
const rfqs = require("../services/suppliers/rfqService");
const requests = require("../services/suppliers/requestService");
const orders = require("../services/suppliers/orderService");
const { isId } = require("../services/commerce/util");
const { RFQ_STATUSES, REQUEST_STATUSES, PO_STATUSES } = require("../services/suppliers/constants");

/* Query parameters reach Mongo filters, so they must be plain strings (Express parses `status[$ne]=x` into an object). */
const blank = (v) => v === undefined || v === null || v === "";
function qEnum(query, name, allowed) {
  const v = query[name];
  if (blank(v)) return undefined;
  if (typeof v !== "string" || !allowed.includes(v)) throw E.badRequest(`${name} must be one of: ${allowed.join(", ")}.`);
  return v;
}
function qId(query, name) {
  const v = query[name];
  if (blank(v)) return undefined;
  if (!isId(v)) throw E.badRequest(`${name} is invalid.`);
  return v;
}
const qText = (query, name) => (typeof query[name] === "string" ? query[name] : undefined);

/**
 * Mounted by the lead at /api/suppliers (M7 supplier and manufacturer network).
 *
 * Public:    POST /register                         supplier account + profile -> { token, user, profile }
 *            (sign in through POST /api/auth/login; supplier tokens carry role "supplier")
 * Supplier (/me/*, role supplier only; sees only RFQs addressed to it and its own orders):
 *   GET|PUT /me   GET|POST /me/garments|materials   PUT|DELETE /me/garments|materials/:id
 *   GET /me/rfqs  GET /me/rfqs/:id  POST /me/rfqs/:id/quote   GET /me/quotes  PUT /me/quotes/:id  POST /me/quotes/:id/withdraw
 *   GET /me/orders  GET /me/orders/:id  POST /me/orders/:id/transition  PATCH /me/orders/:id/milestones/:key
 * Merchant (merchant_owner / merchant_staff, scoped by the merchantId in the token):
 *   GET /directory  GET /directory/:id  GET /catalog/garments|materials
 *   POST|GET /rfqs  GET /rfqs/:id  GET /rfqs/:id/comparison  POST /rfqs/:id/close|cancel
 *   GET /requests/prefill  POST|GET /requests  GET /requests/:id  POST /requests/:id/approve|reject (owner)  POST /requests/:id/cancel
 *   POST /orders (owner)  GET /orders  GET /orders/:id  POST /orders/:id/transition  POST /orders/:id/deliver  POST /orders/:id/stock-in
 *   GET /history
 * Nothing here places an external order: every status change is an explicit call by a signed-in user.
 */
function createSuppliersRouter({ ctx = getDefaultContext(), secret, sx, registerMax = 20 } = {}) {
  const supply = sx || getSupplyContext(ctx);
  const { mw, tokens } = getAuthKit(ctx, { secret });
  const registerLimiter = createRateLimiter({ max: registerMax, windowMs: 60 * 60 * 1000 });
  const router = express.Router();

  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.use(express.json({ limit: "300kb" }));
  router.use(createGate(ctx));
  router.use((_req, _res, next) => {
    (async () => {
      await supply.repo.ready();
      if (supply.seeding) await supply.seeding;
    })().then(() => next(), next);
  });

  /* ---- public ---- */
  router.post("/register", wrap(async (req, res) => {
    const r = registerLimiter.hit(req.ip || "unknown");
    if (!r.allowed) throw E.tooMany("Too many sign-ups from this address. Try again later.", r.retryAfterSec);
    const { user, profile } = await profiles.registerSupplier(supply, req.body);
    ok(res, { token: tokens.issue({ sub: user._id, role: "supplier" }), user, profile }, 201);
  }));

  /* ---- supplier side ---- */
  const me = express.Router();
  me.use(mw.requireAuth, mw.requireRole("supplier"));
  me.use(wrap(async (req, _res, next) => {
    const profile = await profiles.getOwnProfile(supply, req.auth.userId);
    if (!profile || profile.active === false) throw E.forbidden("This supplier account has no active profile.");
    req.supplier = profile;
    next();
  }));
  const sup = (req) => req.supplier;
  const actorS = (req) => ({ kind: "supplier", profile: req.supplier, userId: req.auth.userId });

  me.get("/", wrap(async (req, res) => ok(res, profiles.selfView(sup(req)))));
  me.put("/", wrap(async (req, res) => ok(res, await profiles.updateOwnProfile(supply, sup(req), req.body))));

  for (const [path, kind] of [["garments", "garment"], ["materials", "material"]]) {
    me.get(`/${path}`, wrap(async (req, res) => {
      const { page, pageSize, skip } = parsePaging(req.query, { defaultSize: 50, maxSize: 100 });
      const r = await catalog.listOwn(supply, sup(req), kind, { skip, limit: pageSize });
      list(res, r.items, page, pageSize, r.total);
    }));
    me.post(`/${path}`, wrap(async (req, res) => ok(res, await catalog.create(supply, sup(req), kind, req.body), 201)));
    me.put(`/${path}/:id`, wrap(async (req, res) => ok(res, await catalog.update(supply, sup(req), kind, req.params.id, req.body))));
    me.delete(`/${path}/:id`, wrap(async (req, res) => ok(res, await catalog.remove(supply, sup(req), kind, req.params.id))));
  }

  me.get("/rfqs", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const r = await rfqs.listForSupplier(supply, sup(req), { status: qEnum(req.query, "status", RFQ_STATUSES), skip, limit: pageSize });
    list(res, r.items, page, pageSize, r.total);
  }));
  me.get("/rfqs/:id", wrap(async (req, res) => ok(res, await rfqs.getForSupplier(supply, sup(req), req.params.id))));
  me.post("/rfqs/:id/quote", wrap(async (req, res) => ok(res, await rfqs.submitQuote(supply, sup(req), req.params.id, req.body), 201)));
  me.get("/quotes", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const r = await rfqs.listOwnQuotes(supply, sup(req), { skip, limit: pageSize });
    list(res, r.items, page, pageSize, r.total);
  }));
  me.put("/quotes/:id", wrap(async (req, res) => ok(res, await rfqs.reviseQuote(supply, sup(req), req.params.id, req.body))));
  me.post("/quotes/:id/withdraw", wrap(async (req, res) => ok(res, await rfqs.withdrawQuote(supply, sup(req), req.params.id))));

  me.get("/orders", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const r = await orders.listForSupplier(supply, sup(req), { status: qEnum(req.query, "status", PO_STATUSES.filter((x) => x !== "draft")), skip, limit: pageSize });
    list(res, r.items, page, pageSize, r.total);
  }));
  me.get("/orders/:id", wrap(async (req, res) => ok(res, await orders.getForSupplier(supply, sup(req), req.params.id))));
  me.post("/orders/:id/transition", wrap(async (req, res) => ok(res, await orders.transition(supply, actorS(req), req.params.id, req.body && req.body.to, req.body))));
  me.patch("/orders/:id/milestones/:key", wrap(async (req, res) => ok(res, await orders.updateMilestone(supply, sup(req), req.auth.userId, req.params.id, req.params.key, req.body))));
  router.use("/me", me);

  /* ---- merchant side ---- */
  const merchantPaths = ["/directory", "/catalog", "/rfqs", "/requests", "/orders", "/history"];
  router.use(merchantPaths, mw.requireAuth, mw.requireMerchant);
  const owner = mw.requireRole("merchant_owner");
  const mid = (req) => req.merchantId;
  const actorM = (req) => ({ kind: "merchant", merchantId: req.merchantId, userId: req.auth.userId, role: req.auth.role });
  const authM = (req) => ({ merchantId: req.merchantId, userId: req.auth.userId, role: req.auth.role });

  router.get("/directory", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const r = await profiles.searchDirectory(supply, req.query, { skip, limit: pageSize });
    list(res, r.items, page, pageSize, r.total);
  }));
  router.get("/directory/:id", wrap(async (req, res) => ok(res, await profiles.getPublicProfile(supply, req.params.id))));
  for (const [path, kind] of [["garments", "garment"], ["materials", "material"]]) {
    router.get(`/catalog/${path}`, wrap(async (req, res) => {
      const { page, pageSize, skip } = parsePaging(req.query);
      const r = await catalog.browse(supply, kind, { supplierId: qId(req.query, "supplierId"), q: qText(req.query, "q"), skip, limit: pageSize });
      list(res, r.items, page, pageSize, r.total);
    }));
  }

  router.post("/rfqs", wrap(async (req, res) => ok(res, await rfqs.createRfq(supply, authM(req), req.body), 201)));
  router.get("/rfqs", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const r = await rfqs.listMerchantRfqs(supply, mid(req), { status: qEnum(req.query, "status", RFQ_STATUSES), skip, limit: pageSize });
    list(res, r.items, page, pageSize, r.total);
  }));
  router.get("/rfqs/:id", wrap(async (req, res) => ok(res, await rfqs.getMerchantRfq(supply, mid(req), req.params.id))));
  router.get("/rfqs/:id/comparison", wrap(async (req, res) => ok(res, await rfqs.compare(supply, mid(req), req.params.id))));
  router.post("/rfqs/:id/close", wrap(async (req, res) => ok(res, await rfqs.setRfqStatus(supply, authM(req), req.params.id, "closed"))));
  router.post("/rfqs/:id/cancel", wrap(async (req, res) => ok(res, await rfqs.setRfqStatus(supply, authM(req), req.params.id, "cancelled"))));

  router.get("/requests/prefill", wrap(async (req, res) => {
    ok(res, await requests.prefillFromSuggestions(supply, mid(req), { leadTimeDays: req.query.leadTimeDays === undefined ? 7 : req.query.leadTimeDays }));
  }));
  router.post("/requests", wrap(async (req, res) => ok(res, await requests.createRequest(supply, authM(req), req.body), 201)));
  router.get("/requests", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const r = await requests.listRequests(supply, mid(req), { status: qEnum(req.query, "status", REQUEST_STATUSES), skip, limit: pageSize });
    list(res, r.items, page, pageSize, r.total);
  }));
  router.get("/requests/:id", wrap(async (req, res) => ok(res, await requests.getRequest(supply, mid(req), req.params.id))));
  router.post("/requests/:id/approve", owner, wrap(async (req, res) => ok(res, await requests.decide(supply, authM(req), req.params.id, "approve", req.body))));
  router.post("/requests/:id/reject", owner, wrap(async (req, res) => ok(res, await requests.decide(supply, authM(req), req.params.id, "reject", req.body))));
  router.post("/requests/:id/cancel", wrap(async (req, res) => ok(res, await requests.cancelRequest(supply, authM(req), req.params.id))));

  router.post("/orders", owner, wrap(async (req, res) => ok(res, await orders.createOrder(supply, authM(req), req.body), 201)));
  router.get("/orders", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const r = await orders.listForMerchant(supply, mid(req), { status: qEnum(req.query, "status", PO_STATUSES), supplierId: qId(req.query, "supplierId"), skip, limit: pageSize });
    list(res, r.items, page, pageSize, r.total);
  }));
  router.get("/orders/:id", wrap(async (req, res) => ok(res, await orders.getForMerchant(supply, mid(req), req.params.id))));
  router.post("/orders/:id/transition", wrap(async (req, res) => ok(res, await orders.transition(supply, actorM(req), req.params.id, req.body && req.body.to, req.body))));
  router.post("/orders/:id/deliver", wrap(async (req, res) => {
    const r = await orders.deliver(supply, authM(req), req.params.id, req.body);
    ok(res, { ...r.order, duplicate: r.duplicate }, r.duplicate ? 200 : 201);
  }));
  router.post("/orders/:id/stock-in", wrap(async (req, res) => ok(res, await orders.postStockIn(supply, authM(req), req.params.id, req.body && req.body.lines))));

  router.get("/history", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const r = await orders.procurementHistory(supply, mid(req), { supplierId: qId(req.query, "supplierId"), status: qEnum(req.query, "status", PO_STATUSES), from: req.query.from, to: req.query.to, skip, limit: pageSize });
    ok(res, { items: r.items, page, pageSize, total: r.total, summary: r.summary });
  }));

  router.use(notFoundHandler);
  router.use(errorHandler);
  return router;
}

module.exports = { createSuppliersRouter };
