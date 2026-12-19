/**
 * Shared helpers for the *.mongo-parity.test.js files. Each file defines one
 * repository contract and runs it against the in-memory implementation (always)
 * and the real Mongoose implementation (only when STYLLO_TEST_MONGO_URI points
 * to a throwaway localhost *test* database; see scripts/mongo-test-harness.js).
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const seam = require("./mongoSeam");

/** Register `name` once per backend: "[memory] name" always, "[mongo] name" when a test database is available. */
function parity(name, fn, { mongoOnly = false, memoryOnly = false } = {}) {
  if (!mongoOnly) test(`[memory] ${name}`, async (t) => fn(t, { backend: "memory", mongo: false }));
  if (!memoryOnly) test(`[mongo] ${name}`, { skip: seam.skipReason }, async (t) => fn(t, { backend: "mongo", mongo: true }));
}

/** Fake clock shared by a repo and the test. */
// Starts at the real current time: MongoDB TTL indexes (kiosk, handoff, session, trial) would delete documents dated in the past.
function clock(start = Date.now()) {
  const c = { t: start, now: () => new Date(c.t) };
  return c;
}

/** Normalised view of a collection's indexes: [{ key, unique, ttl, partial }]. */
async function indexesOf(Model) {
  const raw = await Model.collection.indexes();
  return raw.map((i) => ({ key: i.key, unique: Boolean(i.unique), ttl: i.expireAfterSeconds, partial: i.partialFilterExpression, name: i.name }));
}

const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Assert an index with exactly this key exists, with the given unique / ttl flags. */
async function assertIndex(Model, key, { unique = false, ttl, partial } = {}) {
  const found = (await indexesOf(Model)).find((i) => sameKey(i.key, key));
  assert.ok(found, `${Model.collection.name}: missing index ${JSON.stringify(key)}; have ${JSON.stringify((await indexesOf(Model)).map((i) => i.key))}`);
  assert.equal(found.unique, unique, `${Model.collection.name} ${JSON.stringify(key)} unique`);
  if (ttl !== undefined) assert.equal(found.ttl, ttl, `${Model.collection.name} ${JSON.stringify(key)} expireAfterSeconds`);
  else assert.equal(found.ttl, undefined, `${Model.collection.name} ${JSON.stringify(key)} must not be a TTL index`);
  if (partial) assert.ok(found.partial, `${Model.collection.name} ${JSON.stringify(key)} partial filter`);
}

/** Drop the connection and reconnect, to prove data survives a client restart. */
async function reconnect() {
  const mongoose = require("mongoose");
  await mongoose.disconnect();
  await mongoose.connect(seam.uri, { serverSelectionTimeoutMS: 8000 });
}

/** Resolve to [fulfilled values, rejected errors] for a batch of promises. */
async function settle(promises) {
  const out = await Promise.allSettled(promises);
  return { ok: out.filter((o) => o.status === "fulfilled").map((o) => o.value), err: out.filter((o) => o.status === "rejected").map((o) => o.reason) };
}

module.exports = { parity, clock, indexesOf, assertIndex, reconnect, settle, seam };
