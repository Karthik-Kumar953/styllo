const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, dateIn, DAY } = require("./harness");
const { PO_STATUSES, PO_TRANSITIONS } = require("../constants");
const { checkTransition } = require("../orderService");

const S = "/api/suppliers";

test("supplier accounts: register, sign in through /api/auth, validation and duplicates", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const s = await api.registerSupplier({ type: "fabric_supplier", name: "Weave Co" });
  assert.equal(s.user.role, "supplier");
  assert.equal(s.profile.kind, "material");
  assert.deepEqual(s.profile.certifications, [{ name: "GOTS", selfDeclared: true }], "certifications are always self-declared");
  assert.equal(s.profile.demo, false);
  const login = await api.post("/api/auth/login", { email: s.email, password: "correct horse 9" });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.role, "supplier");
  const me = await api.get(`${S}/me`, { token: login.data.token });
  assert.equal(me.status, 200);
  assert.equal(me.data.name, "Weave Co");

  const dup = await api.post(`${S}/register`, { name: "x", email: s.email, password: "correct horse 9", businessName: "Again", type: "fabric_supplier" });
  assert.equal(dup.status, 409);
  assert.equal(dup.error.code, "email_taken");
  assert.equal((await api.post(`${S}/register`, { name: "x", email: "z@b.co", password: "correct horse 9", businessName: "Bad", type: "spaceship" })).status, 400);
  assert.equal((await api.post(`${S}/register`, { name: "x", email: "z@b.co", password: "short", businessName: "Bad", type: "accessories" })).status, 400);
  assert.equal((await api.post(`${S}/register`, { name: "x", email: "zz@b.co", password: "correct horse 9", type: "accessories" })).status, 400);

  const upd = await api.put(`${S}/me`, { leadTimeDays: 9, moq: 20, capabilities: ["poplin"], certifications: [{ name: "OEKO-TEX" }] }, { token: s.token });
  assert.equal(upd.status, 200);
  assert.equal(upd.data.leadTimeDays, 9);
  assert.deepEqual(upd.data.certifications, [{ name: "OEKO-TEX", selfDeclared: true }]);
  assert.equal((await api.put(`${S}/me`, { type: "garment_manufacturer" }, { token: s.token })).status, 422, "garment/material kind is locked");
});

test("finished-garment and raw-material catalogs are separate models with separate flows", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const garment = await api.registerSupplier({ type: "garment_manufacturer", name: "Stitch Ltd" });
  const fabric = await api.registerSupplier({ type: "fabric_supplier", name: "Loom Ltd" });
  const m = await api.registerMerchant("Retail");

  const g = await api.post(`${S}/me/garments`, { name: "Oxford shirt", category: "shirt", moq: 100, leadTimeDays: 21, unitPrice: 310.5, sizes: ["M", "L"] }, { token: garment.token });
  assert.equal(g.status, 201);
  assert.equal(g.data.unitPricePaise, 31050);
  assert.equal(g.data.unit, "pcs");
  const mat = await api.post(`${S}/me/materials`, { name: "Poplin", materialKind: "fabric", unit: "meter", moq: 200, leadTimeDays: 7, unitPrice: 95, widthCm: 112, gsm: 110 }, { token: fabric.token });
  assert.equal(mat.status, 201);
  assert.equal(mat.data.materialKind, "fabric");

  // wrong catalog for the account type
  assert.equal((await api.post(`${S}/me/materials`, { name: "Poplin", materialKind: "fabric", unit: "meter", moq: 1, leadTimeDays: 1 }, { token: garment.token })).status, 403);
  assert.equal((await api.post(`${S}/me/garments`, { name: "Shirt", category: "shirt", moq: 1, leadTimeDays: 1 }, { token: fabric.token })).status, 403);
  assert.equal((await api.get(`${S}/me/garments`, { token: fabric.token })).status, 403);
  // fields are model specific
  assert.equal((await api.post(`${S}/me/materials`, { name: "Poplin", unit: "furlong", materialKind: "fabric", moq: 1, leadTimeDays: 1 }, { token: fabric.token })).status, 400);
  assert.equal((await api.post(`${S}/me/garments`, { name: "S", category: "shirt", moq: 0, leadTimeDays: 1 }, { token: garment.token })).status, 400);

  // browsing keeps them apart
  const gb = await api.get(`${S}/catalog/garments`, { token: m.token });
  const mb = await api.get(`${S}/catalog/materials`, { token: m.token });
  assert.deepEqual(gb.data.items.map((i) => i.name), ["Oxford shirt"]);
  assert.deepEqual(mb.data.items.map((i) => i.name), ["Poplin"]);
  assert.equal(gb.data.items[0].supplierName, "Stitch Ltd");
  assert.equal(mb.data.items[0].unit, "meter");
  assert.equal((await api.sx.repo.find("garments")).total, 1);
  assert.equal((await api.sx.repo.find("materials")).total, 1);

  // a supplier cannot edit another supplier's items
  const other = await api.registerSupplier({ type: "garment_manufacturer", name: "Other" });
  assert.equal((await api.put(`${S}/me/garments/${g.data._id}`, { name: "Hijack" }, { token: other.token })).status, 404);
  assert.equal((await api.put(`${S}/me/garments/${g.data._id}`, { moq: 120 }, { token: garment.token })).data.moq, 120);

  // RFQs are typed too: a garment RFQ cannot go to a fabric supplier
  const bad = await api.post(`${S}/rfqs`, { title: "Shirts", catalogType: "garment", supplierIds: [fabric.id], targetDate: dateIn(30), items: [{ description: "Shirt", qty: 10 }] }, { token: m.token });
  assert.equal(bad.status, 422);
  assert.equal(bad.error.code, "supplier_kind_mismatch");
  const ok = await api.post(`${S}/rfqs`, { title: "Fabric", catalogType: "material", supplierIds: [fabric.id], targetDate: dateIn(30), items: [{ description: "Poplin", qty: 100, unit: "meter" }] }, { token: m.token });
  assert.equal(ok.status, 201);
  assert.equal((await api.post(`${S}/rfqs`, { title: "Fabric", catalogType: "material", supplierIds: [fabric.id], targetDate: dateIn(30), items: [{ description: "Poplin", qty: 100 }] }, { token: m.token })).status, 400, "materials need a unit");
});

test("role permissions: customers, suppliers, staff and owners each get only their own surface", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const owner = await api.registerMerchant("Retail");
  const staff = await api.addStaff(owner);
  const cust = await api.registerCustomer();
  const sup = await api.registerSupplier();

  // unauthenticated / customer
  assert.equal((await api.get(`${S}/directory`)).status, 401);
  assert.equal((await api.get(`${S}/directory`, { token: cust.token })).status, 403);
  assert.equal((await api.get(`${S}/me`, { token: cust.token })).status, 403);
  // supplier cannot use merchant endpoints; merchants cannot use supplier endpoints
  for (const p of ["/directory", "/rfqs", "/requests", "/orders", "/history"]) assert.equal((await api.get(S + p, { token: sup.token })).status, 403, `supplier on ${p}`);
  for (const p of ["/me", "/me/rfqs", "/me/orders", "/me/quotes"]) {
    assert.equal((await api.get(S + p, { token: owner.token })).status, 403, `owner on ${p}`);
    assert.equal((await api.get(S + p, { token: staff.token })).status, 403, `staff on ${p}`);
  }
  // directory is visible to both merchant roles
  assert.equal((await api.get(`${S}/directory`, { token: staff.token })).status, 200);

  // staff can request, only the owner decides
  const body = { catalogType: "garment", items: [{ description: "White shirt", qty: 40 }] };
  const r = await api.post(`${S}/requests`, body, { token: staff.token });
  assert.equal(r.status, 201);
  assert.equal(r.data.status, "pending_approval");
  assert.equal(r.data.requestedByRole, "merchant_staff");
  assert.equal((await api.post(`${S}/requests/${r.data._id}/approve`, {}, { token: staff.token })).status, 403);
  assert.equal((await api.post(`${S}/requests/${r.data._id}/reject`, { note: "no" }, { token: staff.token })).status, 403);
  assert.equal((await api.post(`${S}/orders`, { requestId: r.data._id }, { token: staff.token })).status, 403);
  assert.equal((await api.post(`${S}/requests/${r.data._id}/approve`, {}, { token: cust.token })).status, 403);
  // the owner can see and approve what staff raised
  assert.equal((await api.get(`${S}/requests`, { token: owner.token })).data.total, 1);
  assert.equal((await api.post(`${S}/requests/${r.data._id}/approve`, { note: "ok" }, { token: owner.token })).data.status, "approved");
});

test("approval rule: only an approved request becomes one purchase order", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const owner = await api.registerMerchant("Retail");
  const staff = await api.addStaff(owner);
  const sup = await api.registerSupplier({ name: "Maker" });
  const raise = async (token) => (await api.post(`${S}/requests`, { catalogType: "garment", supplierId: sup.id, items: [{ description: "Shirt", qty: 10 }] }, { token })).data;
  const priced = (r) => ({ requestId: r._id, prices: r.items.map((i) => ({ itemId: i._id, unitPrice: 250 })), shipping: 100, taxPercent: 5 });

  const pending = await raise(staff.token);
  const early = await api.post(`${S}/orders`, priced(pending), { token: owner.token });
  assert.equal(early.status, 409);
  assert.equal(early.error.code, "request_not_approved");

  const rejected = await raise(staff.token);
  assert.equal((await api.post(`${S}/requests/${rejected._id}/reject`, {}, { token: owner.token })).status, 400, "a rejection needs a reason");
  assert.equal((await api.post(`${S}/requests/${rejected._id}/reject`, { note: "Over budget" }, { token: owner.token })).data.status, "rejected");
  assert.equal((await api.post(`${S}/orders`, priced(rejected), { token: owner.token })).status, 409);
  assert.equal((await api.post(`${S}/requests/${rejected._id}/approve`, {}, { token: owner.token })).status, 409, "a decided request cannot be decided again");

  const good = await raise(staff.token);
  await api.post(`${S}/requests/${good._id}/approve`, {}, { token: owner.token });
  assert.equal((await api.post(`${S}/orders`, { requestId: good._id }, { token: owner.token })).status, 400, "agreed prices are required when there is no quotation");
  const [a, b] = await Promise.all([api.post(`${S}/orders`, priced(good), { token: owner.token }), api.post(`${S}/orders`, priced(good), { token: owner.token })]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409], "exactly one order per approved request");
  const po = [a, b].find((x) => x.status === 201).data;
  assert.equal(po.status, "draft");
  assert.equal(po.totals.subtotalPaise, 250000);
  assert.equal(po.totals.landedTotalPaise, 250000 + 10000 + 13000);
  assert.match(po.poNumber, /^PO-\d{8}-[0-9A-F]{4}$/);
  assert.equal((await api.get(`${S}/requests/${good._id}`, { token: owner.token })).data.status, "converted");

  // a staff member can cancel only their own pending request
  const mine = await raise(staff.token);
  const other = await api.addStaff(owner, "Other staff");
  assert.equal((await api.post(`${S}/requests/${mine._id}/cancel`, {}, { token: other.token })).status, 403);
  assert.equal((await api.post(`${S}/requests/${mine._id}/cancel`, {}, { token: staff.token })).data.status, "cancelled");
});

test("RFQ -> quotation -> comparison uses computed landed cost and respects MOQ, validity and tiers", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail");
  const a = await api.registerSupplier({ name: "Alpha" });
  const b = await api.registerSupplier({ name: "Beta" });
  const c = await api.registerSupplier({ name: "Gamma" });
  const rfq = await api.makeRfq(m, [a.id, b.id, c.id]);
  assert.equal(rfq.items[0].unit, "pcs");
  assert.equal(rfq.status, "open");

  // Alpha: tier price 180 from 100 units; 100 x 180 = 18000 + 1000 shipping, 12% tax -> 21 280.00
  const qa = await api.post(`${S}/me/rfqs/${rfq._id}/quote`, api.quoteBody(rfq, { tiers: [{ minQty: 1, unitPrice: 200 }, { minQty: 100, unitPrice: 180 }], shipping: 1000, taxPercent: 12, leadTimeDays: 25 }), { token: a.token });
  assert.equal(qa.status, 201);
  // Beta: flat 190, no tax, shorter lead -> 19 000 + 500 = 19 500.00
  const qb = await api.post(`${S}/me/rfqs/${rfq._id}/quote`, api.quoteBody(rfq, { price: 190, shipping: 500, taxPercent: 0, leadTimeDays: 10 }), { token: b.token });
  assert.equal(qb.status, 201);
  // Gamma: cheapest but its MOQ (500) is above the 100 requested
  const qc = await api.post(`${S}/me/rfqs/${rfq._id}/quote`, api.quoteBody(rfq, { price: 100, moq: 500, shipping: 0, taxPercent: 0 }), { token: c.token });
  assert.equal(qc.status, 201);

  assert.equal((await api.post(`${S}/me/rfqs/${rfq._id}/quote`, api.quoteBody(rfq), { token: a.token })).error.code, "quote_exists");

  const cmp = await api.get(`${S}/rfqs/${rfq._id}/comparison`, { token: m.token });
  assert.equal(cmp.status, 200);
  const byName = Object.fromEntries(cmp.data.rows.map((r) => [r.supplierName, r]));
  assert.equal(byName.Alpha.landedTotalPaise, 2128000);
  assert.equal(byName.Alpha.taxPaise, 228000);
  assert.equal(byName.Alpha.lines[0].unitPricePaise, 18000);
  assert.equal(byName.Beta.landedTotalPaise, 1950000);
  assert.equal(byName.Beta.rank, 1);
  assert.equal(byName.Beta.lowestCost, true);
  assert.equal(byName.Beta.fastest, true);
  assert.equal(byName.Alpha.rank, 2);
  assert.equal(byName.Alpha.deltaVsBestPaise, 178000);
  assert.equal(byName.Gamma.rank, null, "a quote below MOQ is shown but never ranked");
  assert.ok(byName.Gamma.issues.includes("below_moq"));
  assert.deepEqual(cmp.data.rows.map((r) => r.supplierName).slice(0, 2), ["Beta", "Alpha"]);
  assert.match(cmp.data.basis, /Landed total/);

  // a revised quote is re-priced; a withdrawn one drops out
  const rev = await api.put(`${S}/me/quotes/${qa.data._id}`, api.quoteBody(rfq, { price: 150, shipping: 0, taxPercent: 0, leadTimeDays: 25 }), { token: a.token });
  assert.equal(rev.status, 200);
  let rows = (await api.get(`${S}/rfqs/${rfq._id}/comparison`, { token: m.token })).data.rows;
  assert.equal(rows[0].supplierName, "Alpha");
  assert.equal(rows[0].landedTotalPaise, 1500000);
  assert.equal((await api.post(`${S}/me/quotes/${qa.data._id}/withdraw`, {}, { token: a.token })).data.status, "withdrawn");
  rows = (await api.get(`${S}/rfqs/${rfq._id}/comparison`, { token: m.token })).data.rows;
  assert.equal(rows[0].supplierName, "Beta");
  assert.equal(rows.find((r) => r.supplierName === "Alpha").rank, null);
  assert.equal((await api.put(`${S}/me/quotes/${qa.data._id}`, api.quoteBody(rfq), { token: a.token })).status, 409);

  // expiry is judged against the clock
  api.clock.t += 20 * DAY;
  rows = (await api.get(`${S}/rfqs/${rfq._id}/comparison`, { token: m.token })).data.rows;
  assert.ok(rows.every((r) => r.rank === null), "all validities have lapsed");
  assert.ok(rows.find((r) => r.supplierName === "Beta").issues.includes("expired"));
  // an expired quotation cannot back a purchase request
  const req = await api.post(`${S}/requests`, { rfqId: rfq._id, quoteId: qb.data._id }, { token: m.token });
  assert.equal(req.status, 422);
  assert.equal(req.error.code, "quote_not_usable");
  api.clock.t -= 20 * DAY;

  // closing the RFQ stops new quotations and revisions
  assert.equal((await api.post(`${S}/rfqs/${rfq._id}/close`, {}, { token: m.token })).data.status, "closed");
  assert.equal((await api.post(`${S}/rfqs/${rfq._id}/close`, {}, { token: m.token })).status, 409);
  assert.equal((await api.put(`${S}/me/quotes/${qb.data._id}`, api.quoteBody(rfq), { token: b.token })).status, 409);
  assert.equal((await api.post(`${S}/me/quotes/${qb.data._id}/withdraw`, {}, { token: b.token })).status, 200);
});

test("tenant isolation: suppliers and merchants only see their own records", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m1 = await api.registerMerchant("Retail One");
  const m2 = await api.registerMerchant("Retail Two");
  const s1 = await api.registerSupplier({ name: "Supplier One" });
  const s2 = await api.registerSupplier({ name: "Supplier Two" });

  const rfq = await api.makeRfq(m1, [s1.id]);
  // s2 was not addressed
  assert.equal((await api.get(`${S}/me/rfqs`, { token: s2.token })).data.total, 0);
  assert.equal((await api.get(`${S}/me/rfqs/${rfq._id}`, { token: s2.token })).status, 404);
  assert.equal((await api.post(`${S}/me/rfqs/${rfq._id}/quote`, api.quoteBody(rfq), { token: s2.token })).status, 404);
  // s1 sees it, without the other addressees or the retailer's ids
  const seen = await api.get(`${S}/me/rfqs/${rfq._id}`, { token: s1.token });
  assert.equal(seen.status, 200);
  assert.equal(seen.data.merchantName, "Retail One");
  assert.equal(seen.data.supplierIds, undefined);
  assert.equal(seen.data.merchantId, undefined);
  // m2 cannot see, compare or close m1's RFQ
  assert.equal((await api.get(`${S}/rfqs/${rfq._id}`, { token: m2.token })).status, 404);
  assert.equal((await api.get(`${S}/rfqs/${rfq._id}/comparison`, { token: m2.token })).status, 404);
  assert.equal((await api.post(`${S}/rfqs/${rfq._id}/cancel`, {}, { token: m2.token })).status, 404);
  assert.equal((await api.get(`${S}/rfqs`, { token: m2.token })).data.total, 0);

  const q = await api.post(`${S}/me/rfqs/${rfq._id}/quote`, api.quoteBody(rfq), { token: s1.token });
  assert.equal((await api.post(`${S}/requests`, { rfqId: rfq._id, quoteId: q.data._id }, { token: m2.token })).status, 404);
  assert.equal((await api.put(`${S}/me/quotes/${q.data._id}`, api.quoteBody(rfq), { token: s2.token })).status, 404);
  assert.equal((await api.post(`${S}/me/quotes/${q.data._id}/withdraw`, {}, { token: s2.token })).status, 404);
  assert.equal((await api.get(`${S}/me/quotes`, { token: s2.token })).data.total, 0);

  // request / order isolation
  const flow = await api.toDraftOrder(m1, s1);
  assert.equal((await api.get(`${S}/requests/${flow.request._id}`, { token: m2.token })).status, 404);
  assert.equal((await api.post(`${S}/requests/${flow.request._id}/cancel`, {}, { token: m2.token })).status, 404);
  assert.equal((await api.get(`${S}/orders/${flow.order._id}`, { token: m2.token })).status, 404);
  assert.equal((await api.post(`${S}/orders/${flow.order._id}/transition`, { to: "sent" }, { token: m2.token })).status, 404);
  assert.equal((await api.get(`${S}/orders`, { token: m2.token })).data.total, 0);
  assert.equal((await api.get(`${S}/history`, { token: m2.token })).data.total, 0);
  // the supplier cannot see the draft, and the wrong supplier never sees the order
  assert.equal((await api.get(`${S}/me/orders/${flow.order._id}`, { token: s1.token })).status, 404);
  assert.equal((await api.get(`${S}/me/orders`, { token: s1.token })).data.total, 0);
  await api.post(`${S}/orders/${flow.order._id}/transition`, { to: "sent" }, { token: m1.token });
  const sv = await api.get(`${S}/me/orders/${flow.order._id}`, { token: s1.token });
  assert.equal(sv.status, 200);
  assert.equal(sv.data.merchantId, undefined);
  assert.equal(sv.data.merchantName, "Retail One");
  assert.equal(sv.data.lines[0].variantId, undefined);
  assert.equal((await api.get(`${S}/me/orders/${flow.order._id}`, { token: s2.token })).status, 404);
  assert.equal((await api.post(`${S}/me/orders/${flow.order._id}/transition`, { to: "accepted" }, { token: s2.token })).status, 404);
  assert.equal((await api.patch(`${S}/me/orders/${flow.order._id}/milestones/cutting`, { status: "done" }, { token: s2.token })).status, 404);
  assert.equal((await api.get(`${S}/orders`, { token: m1.token })).data.total, 1);
});

test("PO state machine: the transition table is enforced for every pair and actor", () => {
  const actors = ["owner", "staff", "supplier"];
  let allowed = 0;
  for (const from of PO_STATUSES) {
    for (const to of PO_STATUSES) {
      for (const actor of actors) {
        const expected = Boolean(PO_TRANSITIONS[from][to] && PO_TRANSITIONS[from][to].includes(actor));
        const got = checkTransition(from, to, actor);
        assert.equal(got.ok, expected, `${actor}: ${from} -> ${to}`);
        if (expected) allowed += 1;
        if (!expected) assert.equal(got.reason, PO_TRANSITIONS[from][to] ? "forbidden" : "invalid_transition");
      }
    }
  }
  assert.ok(allowed > 0);
  for (const terminal of ["delivered", "cancelled"]) assert.deepEqual(Object.keys(PO_TRANSITIONS[terminal]), []);
});

test("PO lifecycle over HTTP: invalid and unauthorised transitions are rejected, milestones and shipment are recorded", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail");
  const staff = await api.addStaff(m);
  const sup = await api.registerSupplier({ name: "Maker" });
  const flow = await api.toDraftOrder(m, sup);
  const id = flow.order._id;
  const mT = (to, body, token = m.token) => api.post(`${S}/orders/${id}/transition`, { to, ...body }, { token });
  const sT = (to, body, token = sup.token) => api.post(`${S}/me/orders/${id}/transition`, { to, ...body }, { token });

  assert.equal(flow.order.status, "draft");
  assert.equal(flow.order.totals.landedTotalPaise, 2352000, "(100 x 200 + 1000 shipping) + 12% tax");
  assert.equal((await mT("shipped")).status, 409, "draft -> shipped");
  assert.equal((await mT("accepted")).status, 409, "draft -> accepted is not a transition at all");
  assert.equal((await mT("delivered")).status, 400);
  assert.equal((await mT("sent", {}, staff.token)).status, 403, "staff cannot send orders");
  assert.equal((await sT("accepted")).status, 404, "supplier cannot even see a draft");
  assert.equal((await mT("bogus")).status, 409);

  const sent = await mT("sent");
  assert.equal(sent.status, 200);
  assert.equal(sent.data.status, "sent");
  assert.equal((await mT("sent")).status, 409, "sent twice");
  assert.equal((await mT("accepted")).status, 403, "merchants cannot accept for the supplier");
  assert.equal((await sT("in_production")).status, 409, "sent -> in_production skips acceptance");
  assert.equal((await sT("sent")).status, 409);
  assert.equal((await api.patch(`${S}/me/orders/${id}/milestones/cutting`, { status: "done" }, { token: sup.token })).status, 409, "no milestones before acceptance");

  const accepted = await sT("accepted");
  assert.equal(accepted.data.status, "accepted");
  assert.deepEqual(accepted.data.milestones.map((x) => x.key), ["materials", "cutting", "stitching", "quality", "packing"]);
  assert.equal((await sT("cancelled")).status, 400, "a cancellation needs a reason");
  assert.equal((await sT("shipped", { shipment: { carrier: "BlueDart" } })).status, 409, "accepted -> shipped skips production");

  const ms = await api.patch(`${S}/me/orders/${id}/milestones/cutting`, { status: "done", note: "Cut 100 pcs" }, { token: sup.token });
  assert.equal(ms.status, 200);
  assert.equal(ms.data.milestones.find((x) => x.key === "cutting").status, "done");
  assert.equal((await api.patch(`${S}/me/orders/${id}/milestones/cutting`, { status: "teleported" }, { token: sup.token })).status, 400);
  assert.equal((await api.patch(`${S}/me/orders/${id}/milestones/nope`, { status: "done" }, { token: sup.token })).status, 404);
  assert.equal((await api.patch(`${S}/me/orders/${id}/milestones/cutting`, { status: "done" }, { token: m.token })).status, 403, "merchants cannot update production milestones");

  assert.equal((await sT("in_production")).data.status, "in_production");
  assert.equal((await mT("shipped", { shipment: { carrier: "X" } })).status, 403, "only the supplier ships");
  assert.equal((await sT("cancelled", { note: "Machine breakdown" })).status, 409, "no cancelling once production has started");
  assert.equal((await sT("shipped")).status, 400, "shipping needs a carrier");
  const shipped = await sT("shipped", { shipment: { carrier: "BlueDart", reference: "BD-778" } });
  assert.equal(shipped.status, 200);
  assert.equal(shipped.data.shipment.carrier, "BlueDart");
  assert.equal(shipped.data.shipment.reference, "BD-778");
  assert.equal(shipped.data.shipment.enteredManually, true);
  assert.equal((await api.patch(`${S}/me/orders/${id}/milestones/packing`, { status: "done" }, { token: sup.token })).status, 409, "milestones close after shipping");
  assert.equal((await sT("delivered")).status, 400);
  assert.equal((await mT("cancelled", { note: "changed my mind" })).status, 409, "shipped orders cannot be cancelled");

  const delivered = await api.post(`${S}/orders/${id}/deliver`, {}, { token: staff.token });
  assert.equal(delivered.status, 201, "staff may confirm receipt");
  assert.equal(delivered.data.status, "delivered");
  assert.equal(delivered.data.lines[0].receivedQty, 100);
  assert.equal((await mT("cancelled", { note: "too late" })).status, 409, "delivered is terminal");
  assert.equal((await sT("in_production")).status, 409);
  const trail = (await api.get(`${S}/orders/${id}`, { token: m.token })).data.statusHistory.map((h) => h.to);
  assert.deepEqual(trail, ["draft", "sent", "accepted", "in_production", "shipped", "delivered"]);
  const supplierTrail = (await api.get(`${S}/me/orders/${id}`, { token: sup.token })).data.statusHistory;
  assert.ok(supplierTrail.every((h) => h.by === undefined), "internal user ids stay hidden from the supplier");

  // cancellation paths: owner from draft/sent/accepted, supplier decline from sent
  const f2 = await api.toDraftOrder(m, sup);
  assert.equal((await api.post(`${S}/orders/${f2.order._id}/transition`, { to: "cancelled" }, { token: m.token })).data.status, "cancelled", "a draft needs no reason");
  const f3 = await api.toDraftOrder(m, sup);
  await api.post(`${S}/orders/${f3.order._id}/transition`, { to: "sent" }, { token: m.token });
  const declined = await api.post(`${S}/me/orders/${f3.order._id}/transition`, { to: "cancelled", note: "Capacity full" }, { token: sup.token });
  assert.equal(declined.data.status, "cancelled");
  assert.equal(declined.data.cancellation.by, "supplier");
  assert.equal((await api.post(`${S}/me/orders/${f3.order._id}/transition`, { to: "accepted" }, { token: sup.token })).status, 409, "cancelled is terminal");
});

test("delivery posts stock_in through the commerce inventory service exactly once", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail");
  const staff = await api.addStaff(m);
  const store = await api.makeStore(m.token);
  const variant = await api.makeVariant(m.token);
  const sup = await api.registerSupplier({ name: "Maker" });
  const items = [{ description: "Test Shirt / M / white", qty: 60, variantId: variant._id }];
  const flow = await api.toDraftOrder(m, sup, { items });
  assert.equal(flow.order.lines[0].variantId, variant._id);
  await api.advance(flow.order, m, sup, "shipped");
  const id = flow.order._id;

  // short delivery: 55 of 60 received, posted to the store
  const body = { postStock: true, receipts: [{ lineId: flow.order.lines[0]._id, receivedQty: 55, storeId: store._id }] };
  const first = await api.post(`${S}/orders/${id}/deliver`, body, { token: staff.token });
  assert.equal(first.status, 201);
  assert.equal(first.data.stockInState, "posted");
  assert.equal(first.data.lines[0].receivedQty, 55);
  assert.equal(await api.onHand(m.token, variant._id, store._id), 55);

  // replays change nothing
  const again = await api.post(`${S}/orders/${id}/deliver`, body, { token: staff.token });
  assert.equal(again.status, 200);
  assert.equal(again.data.duplicate, true);
  assert.equal(await api.onHand(m.token, variant._id, store._id), 55);
  const sIn = await api.post(`${S}/orders/${id}/stock-in`, { lines: [] }, { token: m.token });
  assert.equal(sIn.status, 200);
  assert.equal(sIn.data.stockInState, "posted");
  assert.equal(await api.onHand(m.token, variant._id, store._id), 55);
  const concurrent = await Promise.all([1, 2, 3].map(() => api.post(`${S}/orders/${id}/stock-in`, {}, { token: m.token })));
  assert.ok(concurrent.every((r) => r.status === 200));
  assert.equal(await api.onHand(m.token, variant._id, store._id), 55);
  const moves = (await api.get("/api/merchant/inventory/movements", { token: m.token })).data.items.filter((x) => x.reason === "stock_in");
  assert.equal(moves.length, 1, "one ledger movement for the whole delivery");
  assert.match(moves[0].idempotencyKey, /^po:/);
});

test("delivery without a store records a pending stock-in the merchant confirms later; raw materials never post", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail");
  const store = await api.makeStore(m.token);
  const variant = await api.makeVariant(m.token);
  const sup = await api.registerSupplier({ name: "Maker" });
  const flow = await api.toDraftOrder(m, sup, { items: [{ description: "Test Shirt / M / white", qty: 30, variantId: variant._id }] });
  await api.advance(flow.order, m, sup, "shipped");
  const id = flow.order._id;

  // not requested: nothing posts
  const noPost = await api.post(`${S}/orders/${id}/deliver`, {}, { token: m.token });
  assert.equal(noPost.data.stockInState, "not_requested");
  assert.equal(await api.onHand(m.token, variant._id, store._id), 0);
  // still not posted until the merchant explicitly confirms it
  const needStore = await api.post(`${S}/orders/${id}/stock-in`, {}, { token: m.token });
  assert.equal(needStore.data.stockInState, "pending", "no store chosen yet");
  assert.match(needStore.data.lines[0].stockIn.reason, /store/i);
  assert.equal(await api.onHand(m.token, variant._id, store._id), 0);
  const lineId = flow.order.lines[0]._id;
  assert.equal((await api.post(`${S}/orders/${id}/stock-in`, { lines: [{ lineId, storeId: "0".repeat(24) }] }, { token: m.token })).data.stockInState, "pending", "unknown store stays pending");
  const done = await api.post(`${S}/orders/${id}/stock-in`, { lines: [{ lineId, storeId: store._id }] }, { token: m.token });
  assert.equal(done.data.stockInState, "posted");
  assert.equal(await api.onHand(m.token, variant._id, store._id), 30);
  await api.post(`${S}/orders/${id}/stock-in`, { lines: [{ lineId, storeId: store._id }] }, { token: m.token });
  assert.equal(await api.onHand(m.token, variant._id, store._id), 30);

  // another merchant's store cannot be used
  const other = await api.registerMerchant("Other");
  const oStore = await api.makeStore(other.token);
  const flow2 = await api.toDraftOrder(m, sup, { items: [{ description: "Test Shirt / M / white", qty: 5, variantId: variant._id }] });
  await api.advance(flow2.order, m, sup, "shipped");
  const bad = await api.post(`${S}/orders/${flow2.order._id}/deliver`, { postStock: true, receipts: [{ lineId: flow2.order.lines[0]._id, storeId: oStore._id }] }, { token: m.token });
  assert.equal(bad.status, 404);
  assert.equal((await api.get(`${S}/orders/${flow2.order._id}`, { token: m.token })).data.status, "shipped", "a rejected delivery changes nothing");
  assert.equal((await api.post(`${S}/orders/${flow2.order._id}/stock-in`, {}, { token: m.token })).status, 409, "stock-in needs a confirmed delivery");

  // raw materials: delivery works, stock-in does not apply
  const fab = await api.registerSupplier({ type: "fabric_supplier", name: "Loom" });
  const f = await api.toDraftOrder(m, fab, { catalogType: "material", items: [{ description: "Poplin", qty: 200, unit: "meter" }] });
  assert.equal(f.order.catalogType, "material");
  assert.deepEqual(f.order.lines.map((l) => l.unit), ["meter"]);
  assert.deepEqual(f.order.milestones, [], "milestones appear on acceptance");
  await api.advance(f.order, m, fab, "shipped");
  const del = await api.post(`${S}/orders/${f.order._id}/deliver`, { postStock: true }, { token: m.token });
  assert.equal(del.data.stockInState, "not_applicable");
  assert.equal((await api.post(`${S}/orders/${f.order._id}/stock-in`, {}, { token: m.token })).status, 422);
  const acceptedFab = await api.get(`${S}/me/orders/${f.order._id}`, { token: fab.token });
  assert.deepEqual(acceptedFab.data.milestones.map((x) => x.key), ["allocated", "processing", "quality", "packing"]);
});

test("reorder suggestions prefill purchase requests; nothing is created or ordered automatically", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail");
  const store = await api.makeStore(m.token);
  const variant = await api.makeVariant(m.token);
  const sup = await api.registerSupplier({ name: "Maker" });

  // ten days of ledger: 10 in, 8 sold over 6 sales -> 2 left, 0.8/day, 7-day cover = 5.6 -> reorder 4
  const real = api.clock.t;
  api.clock.t = real - 10 * DAY;
  await api.post("/api/merchant/inventory/adjust", { variantId: variant._id, storeId: store._id, delta: 10, reason: "stock_in", idempotencyKey: "seed-stock-0001" }, { token: m.token });
  let n = 0;
  for (const q of [1, 1, 1, 1, 2, 2]) {
    api.clock.t = real - (9 - n) * DAY;
    const r = await api.post("/api/merchant/inventory/adjust", { variantId: variant._id, storeId: store._id, delta: -q, reason: "stock_out", idempotencyKey: `sale-${n++}-key-0001` }, { token: m.token });
    assert.equal(r.status, 201);
  }
  api.clock.t = real;
  const sug = await api.get("/api/merchant/reorder-suggestions", { token: m.token });
  assert.equal(sug.data.items[0].status, "reorder");
  assert.equal(sug.data.items[0].suggestedQty, 4);

  const pre = await api.get(`${S}/requests/prefill`, { token: m.token });
  assert.equal(pre.status, 200);
  assert.equal(pre.data.items.length, 1);
  assert.equal(pre.data.items[0].qty, 4);
  assert.equal(pre.data.items[0].variantId, variant._id);
  assert.match(pre.data.items[0].reason, /lead time/i);
  assert.equal((await api.get(`${S}/requests`, { token: m.token })).data.total, 0, "prefill only previews");

  const created = await api.post(`${S}/requests`, { fromSuggestions: true, supplierId: sup.id, note: "Restock" }, { token: m.token });
  assert.equal(created.status, 201);
  assert.equal(created.data.source, "reorder_suggestion");
  assert.equal(created.data.status, "pending_approval");
  assert.deepEqual(created.data.items.map((i) => [i.variantId, i.qty, i.unit]), [[variant._id, 4, "pcs"]]);
  assert.equal(created.data.supplierName, "Maker");
  assert.equal((await api.get(`${S}/orders`, { token: m.token })).data.total, 0, "no purchase order appears by itself");

  // a merchant with no demand data gets nothing to prefill
  const fresh = await api.registerMerchant("Fresh");
  assert.deepEqual((await api.get(`${S}/requests/prefill`, { token: fresh.token })).data.items, []);
  assert.equal((await api.post(`${S}/requests`, { fromSuggestions: true }, { token: fresh.token })).status, 422);
});

test("procurement history summarises only what actually happened", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail");
  const a = await api.registerSupplier({ name: "Alpha" });
  const b = await api.registerSupplier({ name: "Beta" });
  const f1 = await api.toDraftOrder(m, a, { quote: { price: 100, shipping: 0, taxPercent: 0 } });
  await api.advance(f1.order, m, a, "shipped");
  await api.post(`${S}/orders/${f1.order._id}/deliver`, {}, { token: m.token });
  const f2 = await api.toDraftOrder(m, b, { quote: { price: 300, shipping: 0, taxPercent: 0 } });
  await api.post(`${S}/orders/${f2.order._id}/transition`, { to: "sent" }, { token: m.token });
  const f3 = await api.toDraftOrder(m, b, { quote: { price: 50, shipping: 0, taxPercent: 0 } });
  await api.post(`${S}/orders/${f3.order._id}/transition`, { to: "cancelled" }, { token: m.token });

  const h = await api.get(`${S}/history`, { token: m.token });
  assert.equal(h.data.total, 3);
  const sum = h.data.summary;
  assert.equal(sum.deliveredSpendPaise, 1000000);
  assert.equal(sum.inFlightPaise, 3000000);
  assert.deepEqual(sum.byStatus, { delivered: 1, sent: 1, cancelled: 1 });
  assert.deepEqual(sum.suppliers.map((s) => [s.supplierName, s.deliveredSpendPaise]), [["Alpha", 1000000], ["Beta", 0]]);
  assert.equal((await api.get(`${S}/history?status=cancelled`, { token: m.token })).data.total, 1);
  assert.equal((await api.get(`${S}/history?supplierId=${b.id}`, { token: m.token })).data.total, 2);
  assert.equal((await api.get(`${S}/history?from=2999-01-01`, { token: m.token })).data.total, 0);
  // awarding marks the winning quote and the RFQ
  assert.equal((await api.sx.repo.get("quotes", f1.quote._id)).status, "accepted");
  assert.equal((await api.sx.repo.get("rfqs", f1.rfq._id)).status, "awarded");
});

test("demo suppliers are labelled, listed in the directory, and cannot receive RFQs", async (t) => {
  const api = await startApp({ seed: true });
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail");
  const dir = await api.get(`${S}/directory`, { token: m.token });
  assert.equal(dir.data.total, 5);
  assert.ok(dir.data.items.every((p) => p.demo === true && p.canRespond === false && p.userId === undefined));
  assert.equal((await api.get(`${S}/directory?kind=material`, { token: m.token })).data.total, 3);
  assert.equal((await api.get(`${S}/directory?type=tailoring_unit&maxMoq=30`, { token: m.token })).data.total, 1);
  assert.equal((await api.get(`${S}/directory?maxMoq=30&maxLeadDays=5`, { token: m.token })).data.total, 0);
  assert.equal((await api.get(`${S}/directory?q=surat`, { token: m.token })).data.items[0].name, "Demo Weave Mills");
  assert.equal((await api.get(`${S}/directory?capability=zips`, { token: m.token })).data.items[0].type, "accessories");
  const garments = (await api.get(`${S}/catalog/garments`, { token: m.token })).data.items;
  const materials = (await api.get(`${S}/catalog/materials`, { token: m.token })).data.items;
  assert.ok(garments.every((g) => g.demo && g.unit === "pcs"));
  assert.ok(materials.every((x) => x.demo && x.materialKind));
  assert.equal(garments.length, 4);
  assert.equal(materials.length, 3);
  const demoGarment = dir.data.items.find((p) => p.kind === "garment");
  const rfq = await api.post(`${S}/rfqs`, { title: "Trial", catalogType: "garment", supplierIds: [demoGarment._id], targetDate: dateIn(30), items: [{ description: "Shirt", qty: 10 }] }, { token: m.token });
  assert.equal(rfq.status, 422);
  assert.equal(rfq.error.code, "supplier_unavailable");
  assert.equal((await api.get(`${S}/directory/${demoGarment._id}`, { token: m.token })).data.demo, true);
  // a real supplier appears alongside, and unlisted ones do not
  const real = await api.registerSupplier({ type: "tailoring_unit", name: "Real Tailors" });
  assert.equal((await api.get(`${S}/directory?respondingOnly=1`, { token: m.token })).data.total, 1);
  await api.put(`${S}/me`, { listed: false }, { token: real.token });
  assert.equal((await api.get(`${S}/directory?respondingOnly=1`, { token: m.token })).data.total, 0);
  assert.equal((await api.get(`${S}/directory/${real.id}`, { token: m.token })).status, 404);
});

test("supplier order list never exposes drafts: status must be a known non-draft string, operators are rejected", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail Q");
  const s = await api.registerSupplier({ name: "Quiet Works" });
  const flow = await api.toDraftOrder(m, s);
  assert.equal(flow.order.status, "draft");
  const mine = (qs) => api.get(`${S}/me/orders${qs}`, { token: s.token });
  assert.equal((await mine("")).data.total, 0, "baseline: the draft is hidden");
  for (const qs of ["?status=draft", "?status[$ne]=x", "?status[$ne]=sent", "?status[$in][]=draft", "?status[$regex]=.*", "?status=nonsense", "?status[]=draft"]) {
    const r = await mine(qs);
    assert.equal(r.status, 400, qs);
    assert.equal(JSON.stringify(r.json).includes(flow.order._id), false, `${qs} leaks nothing`);
  }
  await api.post(`${S}/orders/${flow.order._id}/transition`, { to: "sent" }, { token: m.token });
  assert.equal((await mine("")).data.total, 1);
  assert.equal((await mine("?status=sent")).data.total, 1);
  assert.equal((await mine("?status=accepted")).data.total, 0);
});

test("query parameters that reach database filters must be plain strings, ids and known enums", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Retail R");
  const s = await api.registerSupplier({ name: "Strict Works" });
  for (const p of ["/rfqs", "/requests", "/orders", "/history"]) {
    for (const qs of ["status[$ne]=x", "status=bogus", "status[$gt]="]) assert.equal((await api.get(`${S}${p}?${qs}`, { token: m.token })).status, 400, `${p}?${qs}`);
  }
  for (const qs of ["supplierId[$ne]=x", "supplierId=not-an-id"]) {
    for (const p of ["/orders", "/history", "/catalog/garments"]) assert.equal((await api.get(`${S}${p}?${qs}`, { token: m.token })).status, 400, `${p}?${qs}`);
  }
  assert.equal((await api.get(`${S}/me/rfqs?status[$ne]=x`, { token: s.token })).status, 400);
  assert.equal((await api.get(`${S}/orders?status=draft&supplierId=${s.id}`, { token: m.token })).status, 200, "merchants may filter their own drafts");
  assert.equal((await api.get(`${S}/catalog/garments?q[$ne]=x`, { token: m.token })).status, 200, "free text is coerced, not rejected");
  // merchant inventory / movements / reservations validate the same way
  for (const p of ["/api/merchant/inventory?storeId[$ne]=x", "/api/merchant/inventory/movements?variantId[$ne]=x", "/api/merchant/inventory/movements?storeId[$ne]=x", "/api/merchant/reservations?status[$ne]=x", "/api/merchant/reservations?storeId[$ne]=x", "/api/merchant/products?status[$ne]=x"]) {
    assert.equal((await api.get(p, { token: m.token })).status, 400, p);
  }
});
