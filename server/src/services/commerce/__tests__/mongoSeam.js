/**
 * Test seam that lets the existing in-memory harnesses run against a real
 * (throwaway, loopback-only) MongoDB. Inactive unless STYLLO_TEST_MONGO_URI or
 * COMMERCE_TEST_MONGO_URI is set (scripts/mongo-test-harness.js sets both).
 *
 *   const seam = require("../../commerce/__tests__/mongoSeam");
 *   await seam.prepare();                       // connect once + empty database
 *   const repo = seam.makeRepo({ now });        // memory repo, or Mongo repo when active
 *
 * Refuses (throws at require time) any URI that is not 127.0.0.1/localhost
 * with a database name containing "test", so it can never reach a real DB.
 */
const test = require("node:test");

const URI_RE = /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/([\w-]+)(\?[\w=&.-]*)?$/i;
const uri = process.env.STYLLO_TEST_MONGO_URI || process.env.COMMERCE_TEST_MONGO_URI || "";

function checkUri(u) {
  const m = URI_RE.exec(u);
  if (!m) throw new Error("Mongo test URI must be mongodb://127.0.0.1|localhost[:port]/<db>[?opts]");
  if (!/test/i.test(m[3])) throw new Error(`Mongo test database name "${m[3]}" must contain "test"`);
  return u;
}

const active = Boolean(uri) && Boolean(checkUri(uri));
const skipReason = active ? false : "set STYLLO_TEST_MONGO_URI (run via scripts/mongo-test-harness.js) to a localhost *test* database";

let connecting = null;
// Registered once at require time (root level) so the connection is closed after the last test of the file.
if (active) {
  test.after(async () => {
    await require("mongoose").disconnect().catch(() => {});
  });
}

/** Connect once, then drop the database and rebuild every compiled model's indexes. */
async function prepare({ reset = true } = {}) {
  if (!active) return null;
  const mongoose = require("mongoose");
  if (!connecting) {
    connecting = mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  }
  await connecting;
  if (reset) await resetDatabase();
  return mongoose;
}

/** Drop the test database and recreate indexes for every model compiled so far. */
async function resetDatabase() {
  const mongoose = require("mongoose");
  await mongoose.connection.dropDatabase();
  await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).createIndexes()));
}

/** A commerce repo: Mongo when the seam is active, otherwise in-memory. */
function makeRepo({ now } = {}) {
  if (active) return require("../repo/mongoRepo").createMongoRepo({ now });
  return require("../repo/memoryRepo").createMemoryRepo({ now });
}

module.exports = { active, uri, skipReason, prepare, resetDatabase, makeRepo, checkUri };
