const express = require("express");
const { createContext } = require("../../commerce/context");
const seam = require("../../commerce/__tests__/mongoSeam"); // memory repo unless STYLLO_TEST_MONGO_URI is set
const { createAuthRouter } = require("../../../routes/auth");
const { createMerchantRouter } = require("../../../routes/merchant");
const { createDeveloperRouter, createPublicApiRouter } = require("../../../routes/developer");
const { getDeveloperKit } = require("../kit");

const SECRET = "dev-test-secret-".padEnd(48, "x");

/** Express app with auth, merchant, /api/developer and /api/v1 on an in-memory store and a controllable clock. */
async function startApp({ kitOpts = {} } = {}) {
  await seam.prepare();
  const clock = { t: Date.parse("2026-03-01T10:00:00Z") };
  const now = () => new Date(clock.t);
  const ctx = createContext({ repo: seam.makeRepo({ now }), now });
  const kit = getDeveloperKit(ctx, {
    secret: SECRET,
    production: false,
    allowPrivateWebhooks: true, // the receiver in these tests listens on 127.0.0.1
    firstPartyOrigins: ["https://app.styllo.test"],
    ...kitOpts,
    dispatcher: { log: { error() {} }, ...(kitOpts.dispatcher || {}) },
  });
  const app = express();
  const routers = [
    createAuthRouter({ ctx, secret: SECRET, loginMax: 100 }),
    createMerchantRouter({ ctx, secret: SECRET, sweeper: false }),
    createDeveloperRouter({ ctx, secret: SECRET, kit }),
    createPublicApiRouter({ ctx, secret: SECRET, kit }),
  ];
  app.use("/api/v1", routers[3]);
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/auth", routers[0]);
  app.use("/api/merchant", routers[1]);
  app.use("/api/developer", routers[2]);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, key, body, headers = {} } = {}) {
    const h = { ...headers };
    const bearer = token || key;
    if (bearer) h.Authorization = `Bearer ${bearer}`;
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
    return { status: res.status, json, data: json && json.data, error: json && json.error, headers: res.headers };
  }

  let seq = 0;
  const api = {
    ctx,
    kit,
    clock,
    base,
    call,
    get: (p, o) => call("GET", p, o),
    post: (p, body, o) => call("POST", p, { ...o, body }),
    patch: (p, body, o) => call("PATCH", p, { ...o, body }),
    del: (p, o) => call("DELETE", p, o),
    async registerMerchant(name = "Shop") {
      const email = `m${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const r = await api.post("/api/auth/register", { name: `${name} Owner`, email, password: "correct horse 9", accountType: "merchant", businessName: name });
      if (r.status !== 201) throw new Error(`register failed: ${JSON.stringify(r.json)}`);
      return { token: r.data.token, merchantId: r.data.user.merchantId };
    },
    async makeProduct(token, { name = "Linen Shirt", sku = `SKU-${++seq}`, price = 1299, status = "published" } = {}) {
      const r = await api.post("/api/merchant/products", { name, category: "shirt", colors: ["white"], status, images: ["https://img.example.test/a.jpg"], variants: [{ sku, size: "M", color: "white", price }] }, { token });
      if (r.status !== 201) throw new Error(`product failed: ${JSON.stringify(r.json)}`);
      return r.data;
    },
    async makeKey(token, body) {
      const r = await api.post("/api/developer/keys", body, { token });
      if (r.status !== 201) throw new Error(`key failed: ${JSON.stringify(r.json)}`);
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
