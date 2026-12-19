const express = require("express");
const { createContext } = require("../../commerce/context");
const seam = require("../../commerce/__tests__/mongoSeam"); // memory repo unless STYLLO_TEST_MONGO_URI is set
const { createAuthRouter } = require("../../../routes/auth");
const { createMerchantRouter } = require("../../../routes/merchant");
const { createSuppliersRouter } = require("../../../routes/suppliers");
const { createSupplyContext } = require("../context");

const SECRET = "test-secret-".padEnd(48, "x");
const DAY = 24 * 3600 * 1000;
const dateIn = (days, from = Date.now()) => new Date(from + days * DAY).toISOString().slice(0, 10);

/** Express app with auth + merchant + suppliers routers over in-memory repositories and a movable clock. */
async function startApp({ seed = false } = {}) {
  await seam.prepare();
  const clock = { t: Date.now() };
  const now = () => new Date(clock.t);
  const commerce = createContext({ repo: seam.makeRepo({ now }), now });
  const sx = createSupplyContext({ commerce, repo: seam.active ? require("../repo/mongoRepo").createMongoRepo({ now }) : undefined });
  if (seed) await require("../demoSeed").seedDemoSuppliers(sx);
  const app = express();
  app.use(express.json({ limit: "5mb" }));
  const merchantRouter = createMerchantRouter({ ctx: commerce, secret: SECRET, sweeper: false });
  app.use("/api/auth", createAuthRouter({ ctx: commerce, secret: SECRET, loginMax: 100 }));
  app.use("/api/merchant", merchantRouter);
  app.use("/api/suppliers", createSuppliersRouter({ ctx: commerce, secret: SECRET, sx }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function call(method, path, { token, body } = {}) {
    const h = {};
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
    commerce,
    sx,
    clock,
    call,
    get: (p, o) => call("GET", p, o),
    post: (p, body, o) => call("POST", p, { ...o, body }),
    put: (p, body, o) => call("PUT", p, { ...o, body }),
    patch: (p, body, o) => call("PATCH", p, { ...o, body }),
    del: (p, o) => call("DELETE", p, o),
    key: (prefix = "k") => `${prefix}-${Date.now()}-${++seq}-${Math.random().toString(36).slice(2, 8)}`,
    dateIn,

    async registerMerchant(name = "Shop") {
      const email = `m${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const r = await api.post("/api/auth/register", { name: `${name} Owner`, email, password: "correct horse 9", accountType: "merchant", businessName: name });
      if (r.status !== 201) throw new Error(`register failed: ${r.text}`);
      return { token: r.data.token, user: r.data.user, email };
    },
    async addStaff(owner, name = "Staff") {
      const email = `s${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const a = await api.post("/api/merchant/staff", { name, email, password: "staff pass 123" }, { token: owner.token });
      if (a.status !== 201) throw new Error(`staff failed: ${a.text}`);
      const l = await api.post("/api/auth/login", { email, password: "staff pass 123" });
      return { token: l.data.token, user: l.data.user };
    },
    async registerCustomer() {
      const email = `c${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const r = await api.post("/api/auth/register", { name: "Cust", email, password: "correct horse 9", accountType: "customer" });
      return { token: r.data.token, user: r.data.user };
    },
    async registerSupplier({ type = "garment_manufacturer", name = "Acme Works", extra = {} } = {}) {
      const email = `p${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
      const r = await api.post("/api/suppliers/register", {
        name: `${name} Contact`,
        email,
        password: "correct horse 9",
        businessName: name,
        type,
        location: { city: "Surat", state: "Gujarat" },
        capabilities: ["cotton"],
        certifications: ["GOTS"],
        moq: 50,
        leadTimeDays: 14,
        ...extra,
      });
      if (r.status !== 201) throw new Error(`supplier register failed: ${r.text}`);
      return { token: r.data.token, user: r.data.user, profile: r.data.profile, email, id: r.data.profile._id };
    },
    async makeStore(token, name = "Main") {
      const r = await api.post("/api/merchant/stores", { name, lat: 17.4, lng: 78.4, address: { city: "Hyderabad" } }, { token });
      if (r.status !== 201) throw new Error(`store failed: ${r.text}`);
      return r.data;
    },
    async makeVariant(token, { sku = `SKU-${++seq}` } = {}) {
      const r = await api.post("/api/merchant/products", { name: "Test Shirt", category: "shirt", colors: ["white"], status: "published", variants: [{ sku, size: "M", color: "white", price: 1299 }] }, { token });
      if (r.status !== 201) throw new Error(`product failed: ${r.text}`);
      return r.data.variants[0];
    },
    async onHand(token, variantId, storeId) {
      const r = await api.get("/api/merchant/inventory", { token });
      const row = r.data.find((x) => x.variantId === variantId && x.storeId === storeId);
      return row ? row.onHand : 0;
    },
    /** Quote body covering every RFQ item with one flat price per item, plus optional tiers. */
    quoteBody(rfq, { price = 200, tiers, shipping = 1000, taxPercent = 12, leadTimeDays = 20, validDays = 15, moq } = {}) {
      return {
        lines: rfq.items.map((it) => ({ itemId: it._id, tiers: tiers || [{ minQty: 1, unitPrice: price }], ...(moq ? { moq } : {}) })),
        shipping,
        taxPercent,
        leadTimeDays,
        validUntil: dateIn(validDays),
        notes: "",
      };
    },
    async makeRfq(merchant, supplierIds, { catalogType = "garment", items, title = "Spring batch" } = {}) {
      const body = {
        title,
        catalogType,
        supplierIds,
        targetDate: dateIn(45),
        items: items || (catalogType === "garment" ? [{ description: "Cotton shirt, white", qty: 100 }] : [{ description: "Cotton poplin", qty: 200, unit: "meter" }]),
      };
      const r = await api.post("/api/suppliers/rfqs", body, { token: merchant.token });
      if (r.status !== 201) throw new Error(`rfq failed: ${r.text}`);
      return r.data;
    },
    /** RFQ -> quote -> request -> approve -> draft PO. Returns every piece. */
    async toDraftOrder(merchant, supplier, { catalogType = "garment", items, quote } = {}) {
      const rfq = await api.makeRfq(merchant, [supplier.id], { catalogType, items });
      const q = await api.post(`/api/suppliers/me/rfqs/${rfq._id}/quote`, api.quoteBody(rfq, quote), { token: supplier.token });
      if (q.status !== 201) throw new Error(`quote failed: ${q.text}`);
      const req = await api.post("/api/suppliers/requests", { rfqId: rfq._id, quoteId: q.data._id }, { token: merchant.token });
      if (req.status !== 201) throw new Error(`request failed: ${req.text}`);
      const ap = await api.post(`/api/suppliers/requests/${req.data._id}/approve`, {}, { token: merchant.token });
      if (ap.status !== 200) throw new Error(`approve failed: ${ap.text}`);
      const po = await api.post("/api/suppliers/orders", { requestId: req.data._id }, { token: merchant.token });
      if (po.status !== 201) throw new Error(`order failed: ${po.text}`);
      return { rfq, quote: q.data, request: req.data, order: po.data };
    },
    /** Walk an order through the happy path up to a given status. */
    async advance(order, merchant, supplier, to) {
      const path = ["sent", "accepted", "in_production", "shipped"];
      const by = { sent: merchant, accepted: supplier, in_production: supplier, shipped: supplier };
      for (const step of path) {
        const base = step === "sent" || step === "accepted" || step === "in_production" ? "" : "";
        const url = by[step] === supplier ? `/api/suppliers/me/orders/${order._id}/transition` : `/api/suppliers/orders/${order._id}/transition`;
        const body = step === "shipped" ? { to: step, shipment: { carrier: "BlueDart", reference: "BD123" } } : { to: step };
        const r = await api.post(url + base, body, { token: by[step].token });
        if (r.status !== 200) throw new Error(`advance ${step} failed: ${r.text}`);
        if (step === to) return r.data;
      }
      return null;
    },
    async close() {
      merchantRouter.dispose && merchantRouter.dispose();
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return api;
}

module.exports = { startApp, SECRET, DAY, dateIn };
