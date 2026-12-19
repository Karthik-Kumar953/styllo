const express = require("express");
const { createContext } = require("../../commerce/context");
const seam = require("../../commerce/__tests__/mongoSeam"); // memory repo unless STYLLO_TEST_MONGO_URI is set
const { createAuthRouter } = require("../../../routes/auth");
const { createMerchantRouter } = require("../../../routes/merchant");
const { createKioskRouter } = require("../../../routes/kiosk");

const SECRET = "kiosk-test-secret-".padEnd(48, "x");

/** Ephemeral app (port 0, memory repo, controllable clock) with auth + merchant + kiosk routers. */
async function startApp() {
  await seam.prepare();
  const clock = { t: Date.now() };
  const now = () => new Date(clock.t);
  const ctx = createContext({ repo: seam.makeRepo({ now }), now });
  const app = express();
  const auth = createAuthRouter({ ctx, secret: SECRET, loginMax: 50 });
  const merchant = createMerchantRouter({ ctx, secret: SECRET, sweeper: false });
  const kioskRouter = createKioskRouter({ ctx, secret: SECRET });
  app.use("/api/auth", auth);
  app.use("/api/merchant", merchant);
  app.use("/api/kiosk", kioskRouter);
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
      /* not json */
    }
    return { status: res.status, json, data: json && json.data, error: json && json.error, text };
  }

  let seq = 0;
  const api = {
    ctx,
    clock,
    call,
    get: (p, o) => call("GET", p, o),
    post: (p, body, o) => call("POST", p, { ...o, body }),
    patch: (p, body, o) => call("PATCH", p, { ...o, body }),
    put: (p, body, o) => call("PUT", p, { ...o, body }),
    del: (p, o) => call("DELETE", p, o),
    async registerMerchant(name = "Shop") {
      const email = `m${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const r = await api.post("/api/auth/register", { name: `${name} Owner`, email, password: "correct horse 9", accountType: "merchant", businessName: name });
      if (r.status !== 201) throw new Error(`register failed: ${r.text}`);
      return { token: r.data.token, user: r.data.user };
    },
    async registerCustomer() {
      const email = `c${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const r = await api.post("/api/auth/register", { name: "Cust", email, password: "correct horse 9", accountType: "customer" });
      return { token: r.data.token };
    },
    async makeStore(token, name = "Main") {
      const r = await api.post("/api/merchant/stores", { name, lat: 17.4, lng: 78.4, address: { city: "Hyderabad" } }, { token });
      if (r.status !== 201) throw new Error(`store failed: ${r.text}`);
      return r.data;
    },
    async makeProduct(token, { name = "Test Shirt", status = "published", sizes = ["M"], sku } = {}) {
      const variants = sizes.map((size, i) => ({ sku: `${sku || `SKU${++seq}`}${sizes.length > 1 ? `-${i}` : ""}`, size, color: "white", price: 1299 }));
      const r = await api.post("/api/merchant/products", { name, category: "shirt", colors: ["white"], status, variants }, { token });
      if (r.status !== 201) throw new Error(`product failed: ${r.text}`);
      return r.data;
    },
    async stock(token, variantId, storeId, qty) {
      const r = await api.post("/api/merchant/inventory/adjust", { variantId, storeId, delta: qty, reason: "stock_in", idempotencyKey: `k-${++seq}-${Math.random().toString(36).slice(2)}` }, { token });
      if (r.status !== 201) throw new Error(`stock failed: ${r.text}`);
    },
    /** Merchant with one store, one published product per spec, and stock. */
    async shop(name = "Shop", { units = 5, sizes = ["M"] } = {}) {
      const m = await api.registerMerchant(name);
      const store = await api.makeStore(m.token);
      const product = await api.makeProduct(m.token, { name: `${name} Shirt`, sizes });
      for (const v of product.variants) if (units > 0) await api.stock(m.token, v._id, store._id, units);
      return { m, store, product, variant: product.variants[0] };
    },
    async startKiosk(m, storeId, label) {
      const r = await api.post("/api/kiosk/staff/sessions", { storeId, label }, { token: m.token });
      if (r.status !== 201) throw new Error(`kiosk start failed: ${r.text}`);
      return r.data;
    },
    async close() {
      merchant.dispose && merchant.dispose();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return api;
}

module.exports = { startApp, SECRET };
