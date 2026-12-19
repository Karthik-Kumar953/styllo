/**
 * The gate must answer 503 (never 500, never memory data) while MongoDB is unreachable, and must reconnect on
 * demand: a server whose startup connection failed, or whose database restarted, recovers without a restart.
 *
 * The scenario (gateReconnectScenario.js) runs in its own process and starts its OWN throwaway standalone mongod on a
 * spare loopback port, stopping only that PID, so it can take the database down and bring it back. Runs only under
 * the Mongo harness (STYLLO_TEST_MONGO_URI set) because it needs the mongod binary.
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const seam = require("./mongoSeam");

const MONGOD = process.env.MONGOD_PATH || "C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe";
const skip = !seam.active ? seam.skipReason : !fs.existsSync(MONGOD) ? `mongod not found at ${MONGOD}` : false;

test("gate: 503 while MongoDB is down, automatic reconnect when it returns, 503 again after it dies (no memory fallback)", { skip, timeout: 170_000 }, async () => {
  const env = { ...process.env };
  for (const k of ["STYLLO_TEST_MONGO_URI", "COMMERCE_TEST_MONGO_URI", "MONGODB_URI"]) delete env[k]; // the scenario uses only its own database
  const child = spawn(process.execPath, [path.join(__dirname, "gateReconnectScenario.js")], { env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const code = await new Promise((resolve) => child.once("exit", resolve));
  assert.equal(code, 0, out.slice(-3000));
  assert.match(out, /GATE-SCENARIO-OK/);
});
