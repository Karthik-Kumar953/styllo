const express = require("express");
const { createContext } = require("../../commerce/context");
const seam = require("../../commerce/__tests__/mongoSeam"); // memory repo unless STYLLO_TEST_MONGO_URI is set
const { createAuthRouter } = require("../../../routes/auth");
const { createMerchantRouter } = require("../../../routes/merchant");
const { createStorefrontRouter } = require("../../../routes/storefront");

const SECRET = "storefront-test-secret-".padEnd(48, "x");
const GOOD_CARD = { number: "4242 4242 4242 4242", expMonth: 12, expYear: 2099, cvc: "123" };
const DECLINED_CARD = { number: "4000 0000 0000 0002", expMonth: 12, expYear: 2099, cvc: "123" };
const SHIP = { name: "Asha", line1: "12 MG Road", city: "Hyderabad", state: "Telangana", pincode: "500001" };

/** Ephemeral app: auth + merchant + storefront routers on one memory context and a controllable clock. */
async function startApp() {
  await seam.prepare();
  const clock = { t: Date.now() };
  const now = () => new Date(clock.t);
  const ctx = createContext({ repo: seam.makeRepo({ now }), now });
  const app = express();
  const routers = [
    createAuthRouter({ ctx, secret: SECRET, loginMax: 100 }),
    createMerchantRouter({ ctx, secret: SECRET, sweeper: false }),
    createStorefrontRouter({ ctx, secret: SECRET, sweeper: false }),
  ];
  app.use("/api/auth", routers[0]);
  app.use("/api/merchant", routers[1]);
  app.use("/api/storefront", routers[2]);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body, headers = {} } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    let payload;
    if (body !== undefined) {
      h["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + path, { method, headers: h, body: payload });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* xml / html */
    }
    return { status: res.status, json, data: json && json.data, error: json && json.error, text, headers: res.headers };
  }

  let seq = 0;
  const api = {
    ctx,
    clock,
    call,
    get: (p, o) => call("GET", p, o),
    post: (p, body, o) => call("POST", p, { ...o, body }),
    put: (p, body, o) => call("PUT", p, { ...o, body }),
    patch: (p, body, o) => call("PATCH", p, { ...o, body }),
    del: (p, o) => call("DELETE", p, o),
    key: (prefix = "k") => `${prefix}-${Date.now()}-${++seq}-${Math.random().toString(36).slice(2, 8)}`,
    async registerMerchant(name = "Shop") {
      const email = `m${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const r = await api.post("/api/auth/register", { name: `${name} Owner`, email, password: "correct horse 9", accountType: "merchant", businessName: name });
      if (r.status !== 201) throw new Error(`register failed: ${r.text}`);
      return { token: r.data.token, user: r.data.user, merchantId: r.data.user.merchantId };
    },
    async makeStore(token, name = "Main") {
      const r = await api.post("/api/merchant/stores", { name, lat: 17.4, lng: 78.4, address: { city: "Hyderabad" } }, { token });
      if (r.status !== 201) throw new Error(`store failed: ${r.text}`);
      return r.data;
    },
    async makeProduct(token, { name = "Test Shirt", price = 1299, status = "published" } = {}) {
      const r = await api.post("/api/merchant/products", { name, category: "shirt", colors: ["white"], status, variants: [{ sku: `SKU-${++seq}`, size: "M", color: "white", price }] }, { token });
      if (r.status !== 201) throw new Error(`product failed: ${r.text}`);
      return r.data;
    },
    async stock(token, variantId, storeId, qty) {
      const r = await api.post("/api/merchant/inventory/adjust", { variantId, storeId, delta: qty, reason: "stock_in", idempotencyKey: api.key("stock") }, { token });
      if (r.status !== 201) throw new Error(`stock failed: ${r.text}`);
    },
    async inventory(token) {
      return (await api.get("/api/merchant/inventory", { token })).data;
    },
    /** A merchant with a published storefront, one store and one product with `units` in stock. */
    async tenant({ name = "Shop", slug, units = 5, price = 1299, config = {} } = {}) {
      const m = await api.registerMerchant(name);
      const store = await api.makeStore(m.token);
      const product = await api.makeProduct(m.token, { name: `${name} Shirt`, price });
      const variant = product.variants[0];
      if (units > 0) await api.stock(m.token, variant._id, store._id, units);
      const slugV = slug || `${name.toLowerCase().replace(/[^a-z0-9]/g, "")}-${++seq}`;
      const r = await api.post("/api/storefront/admin/storefront", { slug: slugV, name, published: true, tax: { ratePercent: 5, state: "Telangana", gstin: "36ABCDE1234F1Z5" }, ...config }, { token: m.token });
      if (r.status !== 201) throw new Error(`storefront failed: ${r.text}`);
      return { m, store, product, variant, slug: slugV };
    },
    /** Add one variant to a fresh cart, return its id. */
    async cartWith(slug, variantId, qty = 1) {
      const r = await api.post(`/api/storefront/${slug}/cart/items`, { variantId, qty });
      if (r.status !== 200) throw new Error(`cart failed: ${r.text}`);
      return r.data.cartId;
    },
    checkoutBody: (extra = {}) => ({ idempotencyKey: api.key("co"), customer: { name: "Asha Rao", email: "asha@example.test", phone: "9876543210" }, shipping: SHIP, ...extra }),
    async checkout(slug, cartId, extra) {
      return api.post(`/api/storefront/${slug}/checkout`, api.checkoutBody(extra), { headers: { "X-Cart-Id": cartId } });
    },
    async close() {
      routers.forEach((r) => r.dispose && r.dispose());
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return api;
}

module.exports = { startApp, GOOD_CARD, DECLINED_CARD, SHIP, SECRET };
