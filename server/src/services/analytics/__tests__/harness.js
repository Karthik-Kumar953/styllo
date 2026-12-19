const express = require("express");
const { createContext } = require("../../commerce/context");
const seam = require("../../commerce/__tests__/mongoSeam"); // memory repo unless STYLLO_TEST_MONGO_URI is set
const { createAuthRouter } = require("../../../routes/auth");
const { createAnalyticsRouter } = require("../../../routes/analytics");
const { createUsageStore } = require("../usageStore");

const SECRET = "test-secret-".padEnd(48, "x");
const NOW = new Date("2026-06-15T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n, hours = 0) => new Date(NOW.getTime() - n * DAY - hours * 3600_000);

/** Ephemeral app: auth + analytics routers on one memory context with a fixed clock. */
async function startAnalyticsApp({ sessionSource } = {}) {
  await seam.prepare();
  const now = () => NOW;
  const repo = seam.makeRepo({ now });
  const ctx = createContext({ repo, now });
  const usageStore = createUsageStore({ useMongo: false, now });
  const session = sessionSource || { aggregate: async () => ({ available: false, reason: "No database in tests." }) };
  const app = express();
  app.use(express.json());
  app.use("/api/auth", createAuthRouter({ ctx, secret: SECRET, loginMax: 100 }));
  app.use("/api/analytics", createAnalyticsRouter({ ctx, secret: SECRET, usageStore, sessionSource: session, now }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  let seq = 0;

  async function get(path, { token } = {}) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(base + path, { headers });
    const json = await res.json().catch(() => null);
    return { status: res.status, json, data: json && json.data, error: json && json.error };
  }
  async function register(body) {
    const email = `u${++seq}-${Math.random().toString(36).slice(2, 6)}@example.test`;
    const res = await fetch(`${base}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "correct horse 9", ...body }),
    });
    const json = await res.json();
    if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(json)}`);
    return { token: json.data.token, user: json.data.user, merchantId: json.data.user.merchantId, userId: json.data.user._id || json.data.user.id };
  }

  const api = {
    ctx,
    repo,
    usageStore,
    get,
    registerMerchant: (name = "Shop") => register({ name: `${name} Owner`, accountType: "merchant", businessName: name }),
    registerCustomer: (name = "Cust") => register({ name, accountType: "customer" }),
    async seedStore(merchantId, name = "Main") {
      return repo.createStore({ merchantId, name, lat: 17.4, lng: 78.4 });
    },
    async seedProduct(merchantId, { name = "Shirt", sku = `SKU-${++seq}`, demo = false } = {}) {
      const product = await repo.createProduct({ merchantId, name, category: "shirt", status: "published", demo });
      const variant = await repo.createVariant({ merchantId, productId: product._id, sku, size: "M", color: "white", price: 999 });
      return { product, variant };
    },
    async stock(merchantId, variantId, storeId, onHand, reserved = 0, threshold) {
      await repo.applyInventoryDelta({ merchantId, variantId, storeId, onHand, reserved });
      if (threshold !== undefined) await repo.upsertThreshold({ merchantId, variantId, storeId, lowStockThreshold: threshold });
    },
    event(type, { merchantId, productId, storeId, userId, at = NOW }) {
      return repo.insertEvent({ type, merchantId, productId, storeId, userId, createdAt: at });
    },
    async events(n, type, opts) {
      for (let i = 0; i < n; i++) await api.event(type, opts);
    },
    reservation({ merchantId, customerId, productId, variantId, storeId, status = "held", qty = 1, at = NOW, collectedAt, demo = false }) {
      return repo.createReservation({
        merchantId, customerId, productId, variantId, storeId, qty, status, demo,
        idempotencyKey: `k-${++seq}`, expiresAt: new Date(at.getTime() + DAY), createdAt: at,
        ...(collectedAt ? { collectedAt } : {}),
      });
    },
    movement({ merchantId, variantId, storeId, delta, reason, at = NOW }) {
      return repo.insertMovement({ merchantId, variantId, storeId, delta, reason, idempotencyKey: `m-${++seq}`, createdAt: at });
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
  return api;
}

module.exports = { startAnalyticsApp, NOW, DAY, daysAgo };
