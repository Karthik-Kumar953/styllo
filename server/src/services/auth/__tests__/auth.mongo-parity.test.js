/**
 * Auth users live in the commerce repository, so this runs the real auth router on the in-memory repo and on real
 * MongoDB (skipped without STYLLO_TEST_MONGO_URI): duplicate emails, simultaneous registrations, login, compensation.
 */
const assert = require("node:assert/strict");
const { startApp } = require("../../commerce/__tests__/harness");
const { parity, seam } = require("../../commerce/__tests__/parityKit");

const body = (email, over = {}) => ({ name: "Asha", email, password: "correct horse 9", accountType: "customer", ...over });

async function app(ctx, wrap = (r) => r) {
  if (!ctx.mongo) {
    const { createMemoryRepo } = require("../../commerce/repo/memoryRepo");
    return startApp({ repoFactory: ({ now }) => wrap(createMemoryRepo({ now })) }); // explicit: the seam must not swap in Mongo here
  }
  await seam.prepare();
  const { createMongoRepo } = require("../../commerce/repo/mongoRepo");
  return startApp({ repoFactory: ({ now }) => wrap(createMongoRepo({ now })) });
}

parity("register: email unique ignoring case, login works, wrong password and unknown email are 401", async (t, ctx) => {
  const api = await app(ctx);
  t.after(() => api.close());
  const r = await api.post("/api/auth/register", body("Asha@Example.Test"));
  assert.equal(r.status, 201);
  assert.equal(r.data.user.email, "asha@example.test");
  assert.equal((await api.post("/api/auth/register", body("ASHA@example.test"))).error.code, "email_taken");
  assert.equal((await api.post("/api/auth/login", { email: "ASHA@example.test", password: "correct horse 9" })).status, 200);
  assert.equal((await api.post("/api/auth/login", { email: "asha@example.test", password: "nope nope nope" })).status, 401);
  assert.equal((await api.post("/api/auth/login", { email: "ghost@example.test", password: "correct horse 9" })).status, 401);
  assert.equal((await api.get("/api/auth/me", { token: r.data.token })).data.user.email, "asha@example.test");
});

parity("register: 10 simultaneous signups with one email -> exactly one account (201), the rest 409", async (t, ctx) => {
  const api = await app(ctx);
  t.after(() => api.close());
  const rs = await Promise.all(Array.from({ length: 10 }, () => api.post("/api/auth/register", body("race@example.test"))));
  assert.equal(rs.filter((x) => x.status === 201).length, 1);
  assert.equal(rs.filter((x) => x.status === 409).length, 9);
  assert.equal((await api.post("/api/auth/login", { email: "race@example.test", password: "correct horse 9" })).status, 200);
});

parity("register merchant: when creating the business fails the user is rolled back and the email is free again", async (t, ctx) => {
  let failOnce = true;
  const createdMerchantIds = [];
  const api = await app(ctx, (repo) => {
    const realMerchant = repo.createMerchant;
    repo.createMerchant = async (doc) => {
      createdMerchantIds.push(String(doc._id));
      return realMerchant(doc);
    };
    const real = repo.createStaff;
    repo.createStaff = async (...a) => {
      if (failOnce) {
        failOnce = false;
        throw new Error("simulated failure after the merchant row was written");
      }
      return real(...a);
    };
    return repo;
  });
  t.after(() => api.close());
  const merchant = body("owner@example.test", { accountType: "merchant", businessName: "Acme Co" });
  const bad = await api.post("/api/auth/register", merchant);
  assert.equal(bad.status, 500);
  // The merchant row written before the failure is rolled back too: no orphan business, no stray membership.
  assert.equal(createdMerchantIds.length, 1);
  assert.equal(await api.ctx.repo.getMerchant(createdMerchantIds[0]), null, "no orphan merchant row");
  assert.deepEqual(await api.ctx.repo.listStaff(createdMerchantIds[0]), [], "no stray staff membership");
  assert.equal((await api.post("/api/auth/login", { email: "owner@example.test", password: "correct horse 9" })).status, 401, "no half-created user can log in");
  const good = await api.post("/api/auth/register", merchant);
  assert.equal(good.status, 201, "the email can be used again after the rollback");
  assert.equal((await api.get("/api/auth/me", { token: good.data.token })).data.merchant.name, "Acme Co");
});

parity("register merchant: when the membership write fails after both rows exist, user, merchant and staff are all removed", async (t, ctx) => {
  let merchantId = null;
  const api = await app(ctx, (repo) => {
    const realMerchant = repo.createMerchant;
    const realStaff = repo.createStaff;
    repo.createMerchant = async (doc) => {
      merchantId = String(doc._id);
      return realMerchant(doc);
    };
    repo.createStaff = async (doc) => {
      await realStaff(doc); // the membership IS written, then the call reports failure
      throw new Error("simulated failure after the staff row was written");
    };
    return repo;
  });
  t.after(() => api.close());
  const bad = await api.post("/api/auth/register", body("late@example.test", { accountType: "merchant", businessName: "Late Co" }));
  assert.equal(bad.status, 500);
  assert.ok(merchantId);
  assert.equal(await api.ctx.repo.getUserByEmail("late@example.test"), null, "user rolled back");
  assert.equal(await api.ctx.repo.getMerchant(merchantId), null, "merchant rolled back");
  assert.deepEqual(await api.ctx.repo.listStaff(merchantId), [], "staff membership rolled back");
});

parity("me never leaks another account's merchant", async (t, ctx) => {
  const api = await app(ctx);
  t.after(() => api.close());
  const a = await api.registerMerchant("Alpha");
  const b = await api.registerMerchant("Beta");
  assert.equal((await api.get("/api/auth/me", { token: a.token })).data.merchant.name, "Alpha");
  assert.equal((await api.get("/api/auth/me", { token: b.token })).data.merchant.name, "Beta");
  const c = await api.registerCustomer();
  assert.equal((await api.get("/api/auth/me", { token: c.token })).data.merchant, undefined);
});
