const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp } = require("./harness");
const { HANDOFF_TTL_MS, MAX_SHORTLIST } = require("../constants");
const { getKioskStore } = require("../index");

/** Raw stored handoff rows. The store has no read-by-id (redeeming consumes), so this peeks at each backend's table. */
async function storedHandoffs(api) {
  const store = getKioskStore(api.ctx);
  if (store._tables) return [...store._tables.handoffs.values()];
  return require("mongoose").models.KioskHandoff.find().lean();
}

async function setup() {
  const api = await startApp();
  const s = await api.shop("Handoff Shop", { sizes: ["S", "M"] });
  const kiosk = await api.startKiosk(s.m, s.store._id);
  return { api, ...s, kiosk, kt: kiosk.token };
}

test("handoff: created for product and variant ids only, then redeemable exactly once", async (t) => {
  const { api, product, variant, store, kt } = await setup();
  t.after(() => api.close());
  const made = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id, variantId: variant._id, photo: "data:image/png;base64,AAAA", sessionId: "abc" }] }, { token: kt });
  assert.equal(made.status, 201);
  assert.equal(made.data.path, `/kiosk/handoff/${made.data.token}`);
  assert.match(made.data.token, /^[A-Za-z0-9_-]{43}$/, "256-bit unguessable token");
  assert.ok(made.data.scope.doesNotShare.includes("photos"));
  assert.equal(made.data.ttlSeconds, 600);

  // The server record holds a hash plus ids only: no token, no photo, no session id.
  const rec = (await storedHandoffs(api))[0];
  assert.notEqual(rec.tokenHash, made.data.token);
  assert.equal(JSON.stringify(rec).includes(made.data.token), false);
  assert.deepEqual(rec.items, [{ productId: product._id, variantId: variant._id }]);
  assert.equal(JSON.stringify(rec).includes("photo"), false);
  assert.equal(JSON.stringify(rec).includes("sessionId"), false);

  const first = await api.post("/api/kiosk/handoffs/redeem", { token: made.data.token });
  assert.equal(first.status, 200);
  assert.deepEqual(first.data.items, [{ productId: product._id, variantId: variant._id }]);
  assert.equal(first.data.storeId, store._id);
  assert.deepEqual(Object.keys(first.data).sort(), ["items", "storeId", "storeName"]);

  const second = await api.post("/api/kiosk/handoffs/redeem", { token: made.data.token });
  assert.equal(second.status, 410);
  assert.equal(second.error.code, "handoff_invalid");
});

test("handoff: concurrent redemptions yield exactly one success", async (t) => {
  const { api, product, kt } = await setup();
  t.after(() => api.close());
  const { data } = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  const results = await Promise.all(Array.from({ length: 8 }, () => api.post("/api/kiosk/handoffs/redeem", { token: data.token })));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(results.filter((r) => r.status === 410).length, 7);
});

test("handoff: expires after 10 minutes", async (t) => {
  const { api, product, kt } = await setup();
  t.after(() => api.close());
  const a = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  api.clock.t += HANDOFF_TTL_MS - 1000;
  const ok = await api.post("/api/kiosk/handoffs/redeem", { token: a.data.token });
  assert.equal(ok.status, 200, "still valid just before expiry");

  const b = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  api.clock.t += HANDOFF_TTL_MS + 1;
  const late = await api.post("/api/kiosk/handoffs/redeem", { token: b.data.token });
  assert.equal(late.status, 410);
});

test("handoff: unknown, malformed and tampered tokens fail identically", async (t) => {
  const { api, product, kt } = await setup();
  t.after(() => api.close());
  const { data } = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  const bad = [undefined, "", "short", "x".repeat(43), data.token.slice(0, -1) + (data.token.endsWith("A") ? "B" : "A"), data.token + "x", "../../etc/passwd"];
  for (const token of bad) {
    const r = await api.post("/api/kiosk/handoffs/redeem", token === undefined ? {} : { token });
    assert.equal(r.status, 410, String(token));
    assert.equal(r.error.code, "handoff_invalid");
  }
  assert.equal((await api.post("/api/kiosk/handoffs/redeem", { token: data.token })).status, 200, "the real token was not burned by bad guesses");
});

test("handoff: a new code revokes the previous one; reset revokes live codes", async (t) => {
  const { api, product, kt } = await setup();
  t.after(() => api.close());
  const a = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  const b = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  assert.equal((await api.post("/api/kiosk/handoffs/redeem", { token: a.data.token })).status, 410);
  const reset = await api.post("/api/kiosk/reset", {}, { token: kt });
  assert.equal(reset.data.revoked, 1);
  assert.equal((await api.post("/api/kiosk/handoffs/redeem", { token: b.data.token })).status, 410);
});

test("handoff: limits and validation (<= 8 items, published own products only)", async (t) => {
  const { api, product, m, kt } = await setup();
  t.after(() => api.close());
  const items = [];
  for (let i = 0; i < MAX_SHORTLIST + 1; i++) items.push({ productId: (await api.makeProduct(m.token, { name: `P${i}` }))._id });
  assert.equal((await api.post("/api/kiosk/handoffs", { items }, { token: kt })).status, 400, "9 items rejected");
  assert.equal((await api.post("/api/kiosk/handoffs", { items: items.slice(0, MAX_SHORTLIST) }, { token: kt })).status, 201, "8 items accepted");
  assert.equal((await api.post("/api/kiosk/handoffs", { items: [] }, { token: kt })).status, 400);
  assert.equal((await api.post("/api/kiosk/handoffs", {}, { token: kt })).status, 400);
  const draft = await api.makeProduct(m.token, { name: "Draft", status: "draft" });
  assert.equal((await api.post("/api/kiosk/handoffs", { items: [{ productId: draft._id }] }, { token: kt })).status, 404);
  assert.equal((await api.post("/api/kiosk/handoffs", { items: [{ productId: "nope" }] }, { token: kt })).status, 400);
  // duplicates collapse
  const dup = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }, { productId: product._id }] }, { token: kt });
  assert.equal(dup.data.itemCount, 1);
});

test("handoff: cannot be created from another merchant's product or without a kiosk token", async (t) => {
  const { api, kt, m } = await setup();
  t.after(() => api.close());
  const other = await api.shop("Other Shop");
  assert.equal((await api.post("/api/kiosk/handoffs", { items: [{ productId: other.product._id }] }, { token: kt })).status, 404);
  assert.equal((await api.post("/api/kiosk/handoffs", { items: [{ productId: other.product._id }] }, { token: m.token })).status, 401);
  assert.equal((await api.post("/api/kiosk/handoffs", { items: [{ productId: other.product._id }] })).status, 401);
});

test("handoff: ending the kiosk cancels its live code; a different signed-in user replaying a used code also fails", async (t) => {
  const { api, m, product, kt, kiosk } = await setup();
  t.after(() => api.close());
  const live = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  const used = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  // (a new code revoked the first; the second is the live one)
  assert.equal((await api.post("/api/kiosk/handoffs/redeem", { token: live.data.token })).status, 410, "superseded code is dead");
  const customer = await api.registerCustomer();
  assert.equal((await api.post("/api/kiosk/handoffs/redeem", { token: used.data.token }, { token: customer.token })).status, 200, "first redemption works for any phone");
  const other = await api.registerCustomer();
  assert.equal((await api.post("/api/kiosk/handoffs/redeem", { token: used.data.token }, { token: other.token })).status, 410, "another user cannot replay it");
  assert.equal((await api.post("/api/kiosk/handoffs/redeem", { token: used.data.token }, { token: customer.token })).status, 410, "nor can the same user");

  const third = await api.post("/api/kiosk/handoffs", { items: [{ productId: product._id }] }, { token: kt });
  assert.equal((await api.del(`/api/kiosk/staff/sessions/${kiosk.kiosk._id}`, { token: m.token })).status, 200);
  assert.equal((await api.post("/api/kiosk/handoffs/redeem", { token: third.data.token })).status, 410, "ending the kiosk cancels open codes");
});
