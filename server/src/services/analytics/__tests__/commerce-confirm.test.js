const test = require("node:test");
const assert = require("node:assert/strict");
const suppliers = require("../../suppliers/__tests__/harness");
const { startAnalyticsApp } = require("./harness");

const S = "/api/suppliers";

test("supplier PO: only the owner approves and raises it; a supplier never sees a draft, by list or by id", async (t) => {
  const api = await suppliers.startApp();
  t.after(() => api.close());
  const owner = await api.registerMerchant("Retail");
  const staff = await api.addStaff(owner);
  const sup = await api.registerSupplier({ name: "Quiet Works" });
  const rival = await api.registerSupplier({ name: "Rival Works" });

  const rfq = await api.makeRfq(owner, [sup.id]);
  const quote = await api.post(`${S}/me/rfqs/${rfq._id}/quote`, api.quoteBody(rfq), { token: sup.token });
  const req = await api.post(`${S}/requests`, { rfqId: rfq._id, quoteId: quote.data._id }, { token: staff.token });
  assert.equal(req.status, 201, "staff may raise a purchase request");
  // Not the supplier, not staff: owner only.
  for (const token of [sup.token, staff.token]) assert.equal((await api.post(`${S}/requests/${req.data._id}/approve`, {}, { token })).status, 403);
  assert.equal((await api.post(`${S}/orders`, { requestId: req.data._id }, { token: owner.token })).status, 409, "no PO before approval");
  assert.equal((await api.post(`${S}/requests/${req.data._id}/approve`, {}, { token: owner.token })).status, 200);
  assert.equal((await api.post(`${S}/orders`, { requestId: req.data._id }, { token: staff.token })).status, 403, "staff cannot raise the PO");
  const po = await api.post(`${S}/orders`, { requestId: req.data._id }, { token: owner.token });
  assert.equal(po.status, 201);
  assert.equal(po.data.status, "draft");

  // Draft privacy: the named supplier and a rival all get nothing, by list, by id and by action.
  for (const s of [sup, rival]) {
    assert.equal((await api.get(`${S}/me/orders`, { token: s.token })).data.total, 0);
    const byId = await api.get(`${S}/me/orders/${po.data._id}`, { token: s.token });
    assert.equal(byId.status, 404, "a draft is invisible by id");
    assert.equal(JSON.stringify(byId.json).includes(po.data.poNumber), false);
    assert.ok([404, 409].includes((await api.post(`${S}/me/orders/${po.data._id}/transition`, { to: "accepted" }, { token: s.token })).status), "a draft cannot be acted on");
  }
  // After the owner sends it, only the named supplier sees it.
  assert.equal((await api.post(`${S}/orders/${po.data._id}/transition`, { to: "sent" }, { token: owner.token })).status, 200);
  assert.equal((await api.get(`${S}/me/orders/${po.data._id}`, { token: sup.token })).status, 200);
  assert.equal((await api.get(`${S}/me/orders/${po.data._id}`, { token: rival.token })).status, 404);
});

test("low stock is surfaced to the merchant dashboard, per store, and only to its own merchant", async (t) => {
  const api = await startAnalyticsApp();
  t.after(() => api.close());
  const a = await api.registerMerchant("Alpha");
  const b = await api.registerMerchant("Bravo");
  const sa = await api.seedStore(a.merchantId, "Alpha Store");
  const sb = await api.seedStore(b.merchantId, "Bravo Store");
  const pa = await api.seedProduct(a.merchantId, { name: "Low Shirt", sku: "LOW-1" });
  const pb = await api.seedProduct(b.merchantId, { name: "Plenty Shirt", sku: "PLENTY-1" });
  await api.stock(a.merchantId, pa.variant._id, sa._id, 4, 3, 2); // available 1 <= threshold 2
  await api.stock(b.merchantId, pb.variant._id, sb._id, 50, 0, 2);
  const da = (await api.get("/api/analytics/merchant", { token: a.token })).data;
  assert.equal(da.lowStock.total, 1);
  assert.deepEqual(da.lowStock.items.map((i) => [i.sku, i.storeName, i.available, i.threshold]), [["LOW-1", "Alpha Store", 1, 2]]);
  const db = (await api.get("/api/analytics/merchant", { token: b.token })).data;
  assert.equal(db.lowStock.total, 0);
  assert.equal(JSON.stringify(db).includes("LOW-1"), false, "no cross-tenant leak");
});
