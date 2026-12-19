/**
 * Scenario for gate.reconnect.mongo-parity.test.js, run in its own process (it ends with process.exit so lingering
 * driver timers can never hold a test runner open). Starts a throwaway standalone mongod on a spare loopback port
 * and stops only that PID.
 */
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const seam = require("./mongoSeam");
const { startApp } = require("./harness");

const cleanups = [];
const t = { after: (fn) => cleanups.push(fn) };

const MONGOD = process.env.MONGOD_PATH || "C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = (start) =>
  new Promise((resolve, reject) => {
    const tryPort = (p) => {
      if (p > start + 40) return reject(new Error("no free port"));
      const s = net.createServer();
      s.once("error", () => tryPort(p + 1));
      s.listen(p, "127.0.0.1", () => s.close(() => resolve(p)));
    };
    tryPort(start);
  });

async function main() {
  const mongoose = require("mongoose");
  const port = await freePort(27971);
  const dbpath = fs.mkdtempSync(path.join(os.tmpdir(), "mongo-l3-gate-"));
  const uri = `mongodb://127.0.0.1:${port}/styllo_gate_test`;
  seam.checkUri(uri);
  let proc = null;
  const startMongod = () => {
    proc = spawn(MONGOD, ["--dbpath", dbpath, "--port", String(port), "--bind_ip", "127.0.0.1", "--wiredTigerCacheSizeGB", "0.25"], { stdio: "ignore", windowsHide: true });
    proc.unref(); // never keep the test process alive because of the database child
    return proc.pid;
  };
  const stopMongod = async () => {
    if (!proc || proc.exitCode !== null) return;
    const exited = new Promise((r) => proc.once("exit", r));
    spawnSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" }); // only the PID started here
    await Promise.race([exited, sleep(10_000)]);
  };

  const savedUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = uri;
  await mongoose.disconnect(); // nothing may be connected when the test starts (the harness DB is not used here)
  const { createMongoRepo } = require("../repo/mongoRepo");
  const api = await startApp({ repoFactory: ({ now }) => createMongoRepo({ now }) });
  t.after(async () => {
    await api.close();
    await mongoose.disconnect().catch(() => {});
    await stopMongod();
    if (savedUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = savedUri;
    if (path.basename(dbpath).startsWith("mongo-l3-gate-")) fs.rmSync(dbpath, { recursive: true, force: true });
  });

  // 1. database down at "startup": every route is 503, never 500
  const down = await api.get("/api/marketplace/products");
  assert.equal(down.status, 503, down.text);
  assert.equal(down.error.code, "unavailable");
  assert.equal((await api.post("/api/auth/login", { email: "a@b.co", password: "whatever123" })).status, 503);

  // 2. database comes up: the next requests succeed without restarting anything
  startMongod();
  let ok = null;
  for (let i = 0; i < 60 && !(ok && ok.status === 200); i += 1) {
    ok = await api.get("/api/marketplace/products");
    if (ok.status !== 200) await sleep(1000);
  }
  assert.equal(ok.status, 200, `did not recover: ${ok.text}`);
  const c = await api.registerCustomer("Recovered");
  assert.ok(c.token);

  // 3. database dies: 503 again, and no data is served from anywhere else
  await stopMongod();
  let gone = null;
  for (let i = 0; i < 40 && !(gone && gone.status === 503); i += 1) {
    gone = await api.get("/api/marketplace/products");
    if (gone.status !== 503) await sleep(500);
  }
  assert.equal(gone.status, 503, gone.text);
  assert.equal((await api.get("/api/auth/me", { token: c.token })).status, 503);

  // 4. database restarts on the same data directory: service resumes and the account is still there
  startMongod();
  let back = null;
  for (let i = 0; i < 60 && !(back && back.status === 200); i += 1) {
    back = await api.get("/api/auth/me", { token: c.token });
    if (back.status !== 200) await sleep(1000);
  }
  assert.equal(back.status, 200, `did not recover after restart: ${back.text}`);
  assert.equal(back.data.user.email, c.email);
}

let code = 0;
main()
  .catch((e) => {
    code = 1;
    console.error("GATE-SCENARIO-FAILED", (e && e.stack) || e);
  })
  .then(async () => {
    for (const fn of cleanups.reverse()) await Promise.resolve(fn()).catch(() => {}); // always stops the mongod it started
    if (code === 0) console.log("GATE-SCENARIO-OK");
    process.exit(code);
  });
