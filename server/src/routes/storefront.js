const express = require("express");
const { getDefaultContext } = require("../services/commerce/context");
const { createGate, dbConnected } = require("../services/commerce/gate");
const { ok, list, wrap, errorHandler, notFoundHandler, parsePaging } = require("../services/commerce/http");
const { E } = require("../services/commerce/errors");
const { getAuthKit, resolveAuthSecret } = require("../services/auth");
const { createRateLimiter } = require("../services/auth/rateLimiter");
const { getStorefrontKit } = require("../services/storefront");
const cfg = require("../services/storefront/configService");
const catalog = require("../services/storefront/catalog");
const carts = require("../services/storefront/cartService");
const orders = require("../services/storefront/orderService");
const domains = require("../services/storefront/domainService");
const seo = require("../services/storefront/seo");
const { getPlanFor, changePlan } = require("../services/storefront/subscriptionService");
const { publicPlans } = require("../services/storefront/plans");
const { usageSummary } = require("../services/storefront/usageService");
const { contrastReport, DEFAULT_THEME } = require("../services/storefront/theme");

const isCartId = carts.isCartId;

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== "string") return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/**
 * Mounted by the lead at /api/storefront.
 *
 *   Public, tenant-scoped (no login):  /:slug, /:slug/products, /:slug/cart, /:slug/checkout, /:slug/orders/:id ...
 *   Merchant (token, own tenant only): /admin/storefront, /admin/orders, /admin/plan, /admin/usage ...
 *   Plans (public):                    /plans
 *
 * Everything is SANDBOX: no real payment is ever taken.
 */
function createStorefrontRouter({ ctx = getDefaultContext(), secret, sweeper = true } = {}) {
  const authSecret = secret || resolveAuthSecret();
  const { mw } = getAuthKit(ctx, { secret: authSecret });
  const kit = getStorefrontKit(ctx);
  const router = express.Router();
  const scoped = [mw.requireAuth, mw.requireMerchant];
  const owner = mw.requireRole("merchant_owner");
  const cartLimiter = createRateLimiter({ max: 240, windowMs: 60 * 1000 });
  const checkoutLimiter = createRateLimiter({ max: 30, windowMs: 10 * 60 * 1000 });
  const payLimiter = createRateLimiter({ max: 30, windowMs: 10 * 60 * 1000 });
  const limit = (limiter, keyOf) => (req, _res, next) => {
    const g = limiter.hit(keyOf(req));
    next(g.allowed ? undefined : E.tooMany("Too many requests. Try again shortly.", g.retryAfterSec));
  };

  let timer = null;
  if (sweeper) {
    timer = setInterval(() => {
      if (dbConnected(ctx)) orders.sweepOrders(ctx).catch((e) => console.error("[storefront] Order sweep failed:", e.message));
    }, 60_000);
    timer.unref();
  }

  router.use((_req, res, next) => {
    res.set({ "X-Styllo-Sandbox": "true", "Cache-Control": "no-store" });
    next();
  });
  router.use(express.json({ limit: "512kb" }));
  router.use(createGate(ctx));

  /* ---------------- plans (public) ---------------- */
  router.get("/plans", wrap(async (_req, res) => ok(res, { plans: publicPlans(), sandbox: true, notice: "Sandbox billing — no real payments" })));

  /* ---------------- merchant admin ---------------- */
  const admin = express.Router();
  admin.use(scoped);
  const mid = (req) => req.merchantId;

  admin.get("/storefront", wrap(async (req, res) => {
    const plan = await getPlanFor(ctx, mid(req));
    const config = await cfg.getMerchantConfig(ctx, mid(req));
    ok(res, {
      config: config ? cfg.adminView(config, plan) : null,
      plan,
      domain: config && config.domain ? domains.domainView(config.domain) : null,
      contrast: config ? contrastReport({ ...DEFAULT_THEME, ...config.theme }) : null,
      defaults: { theme: DEFAULT_THEME },
      sandbox: true,
    });
  }));
  admin.post("/storefront", owner, wrap(async (req, res) => {
    const plan = await getPlanFor(ctx, mid(req));
    ok(res, cfg.adminView(await cfg.createConfig(ctx, mid(req), req.body, plan), plan), 201);
  }));
  admin.put("/storefront", owner, wrap(async (req, res) => {
    const plan = await getPlanFor(ctx, mid(req));
    const { config, themeReport } = await cfg.updateConfig(ctx, mid(req), req.body, plan);
    ok(res, { config: cfg.adminView(config, plan), contrast: themeReport || contrastReport({ ...DEFAULT_THEME, ...config.theme }) });
  }));

  admin.get("/domain", wrap(async (req, res) => {
    const config = await cfg.getMerchantConfig(ctx, mid(req));
    if (!config) throw E.notFound("Storefront");
    ok(res, { domain: domains.domainView(config.domain), customDomainAllowed: (await getPlanFor(ctx, mid(req))).features.customDomain });
  }));
  admin.put("/domain", owner, wrap(async (req, res) => {
    const config = await cfg.getMerchantConfig(ctx, mid(req));
    if (!config) throw E.notFound("Storefront");
    ok(res, { domain: await domains.setDomain(ctx, config, await getPlanFor(ctx, mid(req)), req.body) });
  }));
  admin.delete("/domain", owner, wrap(async (req, res) => {
    const config = await cfg.getMerchantConfig(ctx, mid(req));
    if (!config) throw E.notFound("Storefront");
    ok(res, await domains.clearDomain(ctx, config));
  }));

  admin.get("/orders", wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query);
    const { items, total } = await orders.listOrders(ctx, mid(req), { status: req.query.status, skip, limit: pageSize });
    list(res, items, page, pageSize, total);
  }));
  admin.get("/orders/:id", wrap(async (req, res) => ok(res, await orders.getOrder(ctx, mid(req), req.params.id))));
  admin.patch("/orders/:id/status", wrap(async (req, res) => ok(res, await orders.updateStatus(ctx, mid(req), req.auth.userId, req.params.id, req.body))));
  admin.post("/orders/:id/refund", wrap(async (req, res) => {
    const r = await orders.refund(ctx, mid(req), req.auth.userId, req.params.id, req.body);
    ok(res, r, r.duplicate ? 200 : 201);
  }));
  admin.get("/orders/:id/invoice", wrap(async (req, res) => {
    const html = await orders.invoiceHtml(ctx, await orders.loadMerchantOrder(ctx, mid(req), req.params.id));
    sendHtml(res, html);
  }));

  admin.get("/plan", wrap(async (req, res) => {
    const plan = await getPlanFor(ctx, mid(req));
    ok(res, { plan, plans: publicPlans(), credits: await kit.credits.summary(mid(req), { recent: 0 }), sandbox: true, notice: "Sandbox billing — no real payments" });
  }));
  admin.put("/plan", owner, wrap(async (req, res) => {
    const r = await changePlan(ctx, mid(req), req.body, kit.credits);
    ok(res, { plan: r.plan, changed: r.changed, credits: await kit.credits.summary(mid(req), { recent: 0 }), sandbox: true });
  }));
  admin.get("/usage", wrap(async (req, res) => ok(res, await usageSummary(ctx, mid(req), kit.credits))));
  admin.post("/credits/topup", owner, wrap(async (req, res) => {
    const r = await kit.credits.topUp(mid(req), req.body);
    ok(res, r, r.duplicate ? 200 : 201);
  }));
  router.use("/admin", admin);

  /* ---------------- public storefront (tenant by slug) ---------------- */
  const loadTenant = wrap(async (req, _res, next) => {
    const config = await cfg.loadPublicConfig(ctx, req.params.slug);
    req.sf = { config, plan: await getPlanFor(ctx, config.merchantId) };
    next();
  });
  const cartIdOf = (req) => {
    const fromHeader = req.get("x-cart-id");
    const id = fromHeader || readCookie(req, `sf_cart_${req.sf.config.slug}`);
    return isCartId(id) ? id : null;
  };
  const remember = (req, res, view) => {
    if (view && view.cartId) {
      const secure = req.secure || req.get("x-forwarded-proto") === "https";
      res.append("Set-Cookie", `sf_cart_${req.sf.config.slug}=${view.cartId}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`);
    }
    return view;
  };
  // JSON order endpoints take the token only from the X-Order-Token header (a URL is logged, cached and shared).
  // The printable invoice link is the one exception: it may carry ?token= because it is opened as a plain navigation.
  const tokenOf = (req) => req.get("x-order-token") || "";
  const invoiceTokenOf = (req) => tokenOf(req) || (typeof req.query.token === "string" ? req.query.token : "");
  const ip = (req) => req.ip || "unknown";

  router.get("/:slug/sitemap.xml", loadTenant, wrap(async (req, res) => {
    res.set({ "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" });
    res.send(await seo.buildSitemap(ctx, req.sf.config, seo.originFor(req)));
  }));
  router.get("/:slug/robots.txt", wrap(async (req, res) => {
    let config = null;
    try {
      config = await cfg.loadPublicConfig(ctx, req.params.slug);
    } catch (err) {
      if (err.status !== 404) throw err;
    }
    res.set({ "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" });
    res.send(config ? seo.buildRobots(config, seo.originFor(req)) : "User-agent: *\nDisallow: /\n");
  }));

  router.get("/:slug", loadTenant, wrap(async (req, res) => ok(res, cfg.publicView(req.sf.config, req.sf.plan))));

  router.get("/:slug/products", loadTenant, wrap(async (req, res) => {
    const { page, pageSize, skip } = parsePaging(req.query, { defaultSize: 24, maxSize: 48 });
    const { items, total, facets } = await catalog.listProducts(ctx, req.sf.config, req.query, { skip, limit: pageSize });
    ok(res, { items, page, pageSize, total, facets });
  }));
  router.get("/:slug/products/:id", loadTenant, wrap(async (req, res) => ok(res, await catalog.getProduct(ctx, req.sf.config, req.params.id))));

  router.get("/:slug/cart", loadTenant, wrap(async (req, res) => ok(res, remember(req, res, await carts.getCart(ctx, req.sf.config, cartIdOf(req))))));
  router.post("/:slug/cart/items", loadTenant, limit(cartLimiter, ip), wrap(async (req, res) =>
    ok(res, remember(req, res, await carts.addItem(ctx, req.sf.config, cartIdOf(req), req.body)))));
  router.patch("/:slug/cart/items/:variantId", loadTenant, limit(cartLimiter, ip), wrap(async (req, res) =>
    ok(res, remember(req, res, await carts.setQty(ctx, req.sf.config, cartIdOf(req), req.params.variantId, req.body)))));
  router.delete("/:slug/cart/items/:variantId", loadTenant, limit(cartLimiter, ip), wrap(async (req, res) =>
    ok(res, remember(req, res, await carts.removeItem(ctx, req.sf.config, cartIdOf(req), req.params.variantId)))));

  router.post("/:slug/checkout", loadTenant, limit(checkoutLimiter, ip), wrap(async (req, res) => {
    const r = await orders.checkout(ctx, req.sf.config, cartIdOf(req), req.body, { secret: authSecret });
    ok(res, { ...r, sandbox: true }, r.duplicate ? 200 : 201);
  }));
  router.get("/:slug/orders/:id", loadTenant, wrap(async (req, res) =>
    ok(res, await orders.getShopperOrder(ctx, req.sf.config, req.params.id, tokenOf(req), { secret: authSecret }))));
  router.post("/:slug/orders/:id/pay", loadTenant, limit(payLimiter, (req) => `${ip(req)}:${req.params.id}`), wrap(async (req, res) =>
    ok(res, await orders.pay(ctx, req.sf.config, req.params.id, tokenOf(req), req.body, { secret: authSecret }))));
  router.post("/:slug/orders/:id/cancel", loadTenant, wrap(async (req, res) =>
    ok(res, await orders.cancelUnpaid(ctx, req.sf.config, req.params.id, tokenOf(req), { secret: authSecret }))));
  router.get("/:slug/orders/:id/invoice", loadTenant, wrap(async (req, res) => {
    const order = await orders.loadOrderForShopper(ctx, req.sf.config, req.params.id, invoiceTokenOf(req), { secret: authSecret });
    sendHtml(res, await orders.invoiceHtml(ctx, order));
  }));

  router.use(notFoundHandler);
  router.use(errorHandler);
  router.dispose = () => {
    if (timer) clearInterval(timer);
  };
  return router;
}

function sendHtml(res, html) {
  res.set({
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data: https:",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.send(html);
}

module.exports = { createStorefrontRouter };
