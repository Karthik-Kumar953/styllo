const express = require("express");
const { createContext } = require("../context");
const seam = require("./mongoSeam"); // memory repo unless STYLLO_TEST_MONGO_URI is set
const { createAuthRouter } = require("../../../routes/auth");
const { createMerchantRouter } = require("../../../routes/merchant");
const { createMarketplaceRouter } = require("../../../routes/marketplace");

const SECRET = "test-secret-".padEnd(48, "x");

/** Ephemeral express app on port 0 backed by a repository and a controllable clock. */
async function startApp({ loginMax = 50, describeImage, repoFactory, authOpts = {}, merchantOpts = {}, marketplaceOpts = {} } = {}) {
  if (!repoFactory) await seam.prepare();
  const clock = { t: Date.now() };
  const now = () => new Date(clock.t);
  const repo = repoFactory ? repoFactory({ now }) : seam.makeRepo({ now });
  const ctx = createContext({ repo, now });
  const app = express();
  app.use(express.json({ limit: "10mb" }));
  const routers = [
    createAuthRouter({ ctx, secret: SECRET, loginMax, ...authOpts }),
    createMerchantRouter({ ctx, secret: SECRET, sweeper: false, describeImage, ...merchantOpts }),
    createMarketplaceRouter({ ctx, secret: SECRET, sweeper: false, ...marketplaceOpts }),
  ];
  app.use("/api/auth", routers[0]);
  app.use("/api/merchant", routers[1]);
  app.use("/api/marketplace", routers[2]);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body, raw, headers = {} } = {}) {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    let payload;
    if (raw !== undefined) payload = raw;
    else if (body !== undefined) {
      h["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await fetch(base + path, { method, headers: h, body: payload });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* csv or binary */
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
      return { token: r.data.token, user: r.data.user, email };
    },
    async registerCustomer(name = "Cust") {
      const email = `c${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const r = await api.post("/api/auth/register", { name, email, password: "correct horse 9", accountType: "customer" });
      if (r.status !== 201) throw new Error(`register failed: ${r.text}`);
      return { token: r.data.token, user: r.data.user, email };
    },
    async makeStore(token, name = "Main", lat = 17.4, lng = 78.4) {
      const r = await api.post("/api/merchant/stores", { name, lat, lng, address: { city: "Hyderabad" } }, { token });
      if (r.status !== 201) throw new Error(`store failed: ${r.text}`);
      return r.data;
    },
    async makeProduct(token, { name = "Test Shirt", sku = `SKU-${++seq}`, price = 1299, status = "draft", extra = {} } = {}) {
      const r = await api.post("/api/merchant/products", { name, category: "shirt", colors: ["white"], status, variants: [{ sku, size: "M", color: "white", price }], ...extra }, { token });
      if (r.status !== 201) throw new Error(`product failed: ${r.text}`);
      return r.data;
    },
    async stock(token, variantId, storeId, qty) {
      const r = await api.post("/api/merchant/inventory/adjust", { variantId, storeId, delta: qty, reason: "stock_in", idempotencyKey: api.key("stock") }, { token });
      if (r.status !== 201) throw new Error(`stock failed: ${r.text}`);
      return r.data;
    },
    async close() {
      routers.forEach((r) => r.dispose && r.dispose());
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return api;
}

module.exports = { startApp, SECRET };
