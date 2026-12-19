#!/usr/bin/env node
/**
 * Disposable real-MongoDB harness for the repository parity tests.
 *
 *   node scripts/mongo-test-harness.js [options] -- <command> [args...]
 *
 * Starts a throwaway mongod on a loopback port (single-node replica set "rs0"
 * unless --standalone), runs <command> with
 *   COMMERCE_TEST_MONGO_URI / STYLLO_TEST_MONGO_URI = mongodb://127.0.0.1:<port>/styllo_m9_test_<random>[?replicaSet=rs0]
 * then shuts mongod down and deletes only the data directory it created.
 *
 * Options:
 *   --port <n>        loopback port (default 27991; the next free one is used if taken)
 *   --standalone      no replica set (nothing in Styllo uses transactions)
 *   --tmp <dir>       base directory for the data dir (default: OS temp dir)
 *   --keep-alive      do not run a command; print the URI and wait (Ctrl+C to stop)
 *
 * Safety: only 127.0.0.1/localhost URIs whose database name contains "test"
 * are ever handed out or used. It never connects anywhere else, only stops the
 * mongod PID it started, and only removes a directory named mongo-l3-*.
 */
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

const MONGOD = process.env.MONGOD_PATH || "C:\\Program Files\\MongoDB\\Server\\8.2\\bin\\mongod.exe";
const URI_RE = /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/([\w-]+)(\?[\w=&.-]*)?$/i;

/** Throws unless the URI is loopback-only and names a database containing "test". */
function assertSafeUri(uri) {
  const m = URI_RE.exec(String(uri || ""));
  if (!m) throw new Error(`Refusing unsafe Mongo URI (must be mongodb://127.0.0.1|localhost[:port]/<db>[?opts]): ${String(uri).replace(/\/\/[^@/]*@/, "//***@")}`);
  if (!/test/i.test(m[3])) throw new Error(`Refusing Mongo URI: database name "${m[3]}" must contain "test".`);
  return uri;
}

function isFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });
}

async function pickPort(start) {
  for (let p = start; p < start + 50; p += 1) if (await isFree(p)) return p;
  throw new Error(`No free loopback port near ${start}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const opts = { port: 27991, standalone: false, tmp: os.tmpdir(), keepAlive: false, cmd: [] };
  const sep = argv.indexOf("--");
  const own = sep === -1 ? argv : argv.slice(0, sep);
  opts.cmd = sep === -1 ? [] : argv.slice(sep + 1);
  for (let i = 0; i < own.length; i += 1) {
    const a = own[i];
    if (a === "--port") opts.port = Number(own[++i]);
    else if (a === "--standalone") opts.standalone = true;
    else if (a === "--tmp") opts.tmp = own[++i];
    else if (a === "--keep-alive") opts.keepAlive = true;
    else throw new Error(`Unknown option ${a}`);
  }
  if (!opts.cmd.length && !opts.keepAlive) throw new Error("Usage: node scripts/mongo-test-harness.js [--port N] [--standalone] [--tmp DIR] -- <command> [args...]");
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { MongoClient } = require("mongodb");
  if (!fs.existsSync(MONGOD)) throw new Error(`mongod not found at ${MONGOD} (set MONGOD_PATH)`);

  const port = await pickPort(opts.port);
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const dbpath = path.join(opts.tmp, `mongo-l3-${stamp}-${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(dbpath, { recursive: true });
  const dbName = `styllo_m9_test_${Math.random().toString(36).slice(2, 8)}`;
  const uri = `mongodb://127.0.0.1:${port}/${dbName}${opts.standalone ? "" : "?replicaSet=rs0"}`;
  assertSafeUri(uri);

  const args = ["--dbpath", dbpath, "--port", String(port), "--bind_ip", "127.0.0.1", "--wiredTigerCacheSizeGB", "0.25"];
  if (!opts.standalone) args.push("--replSet", "rs0");
  const logPath = path.join(dbpath, "mongod.out.log");
  const logFd = fs.openSync(logPath, "a");
  const child = spawn(MONGOD, args, { stdio: ["ignore", logFd, logFd], windowsHide: true });
  const pid = child.pid;
  let exited = false;
  child.on("exit", () => {
    exited = true;
  });
  console.error(`[mongo-harness] started mongod pid=${pid} port=${port} dbpath=${dbpath} ${opts.standalone ? "standalone" : "replSet=rs0"}`);

  let exitCode = 1;
  let cleaned = false;
  async function cleanup() {
    if (cleaned) return;
    cleaned = true;
    if (!exited) {
      try {
        const c = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 3000 });
        await c.connect();
        await c.db("admin").command({ shutdown: 1, force: true }).catch(() => {});
        await c.close().catch(() => {});
      } catch {
        /* fall through to the forced stop */
      }
      for (let i = 0; i < 50 && !exited; i += 1) await sleep(200);
      if (!exited) {
        // Only ever our own PID (and its children).
        spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
        for (let i = 0; i < 25 && !exited; i += 1) await sleep(200);
      }
    }
    try {
      fs.closeSync(logFd);
    } catch {
      /* already closed */
    }
    const safe = path.basename(dbpath).startsWith("mongo-l3-") && path.resolve(dbpath).startsWith(path.resolve(opts.tmp));
    if (safe) {
      for (let i = 0; i < 10; i += 1) {
        try {
          fs.rmSync(dbpath, { recursive: true, force: true });
          break;
        } catch {
          await sleep(300);
        }
      }
    }
    console.error(`[mongo-harness] mongod pid=${pid} ${exited ? "stopped" : "NOT confirmed stopped"}; dbpath ${fs.existsSync(dbpath) ? "STILL PRESENT (" + dbpath + ")" : "removed"}`);
  }
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      cleanup().finally(() => process.exit(130));
    });
  }

  try {
    // wait for the server to accept connections
    const direct = new MongoClient(`mongodb://127.0.0.1:${port}/?directConnection=true`, { serverSelectionTimeoutMS: 2000 });
    let up = false;
    for (let i = 0; i < 60 && !up && !exited; i += 1) {
      try {
        await direct.connect();
        up = true;
      } catch {
        await sleep(500);
      }
    }
    if (!up) {
      let tail = "";
      try {
        tail = fs.readFileSync(logPath, "utf8").split("\n").slice(-5).join("\n").slice(-1500);
      } catch {
        /* no log */
      }
      throw new Error(`mongod did not start:\n${tail}`);
    }
    if (!opts.standalone) {
      await direct
        .db("admin")
        .command({ replSetInitiate: { _id: "rs0", members: [{ _id: 0, host: `127.0.0.1:${port}` }] } })
        .catch((e) => {
          if (!/already initialized/i.test(String(e.message))) throw e;
        });
      let primary = false;
      for (let i = 0; i < 60 && !primary; i += 1) {
        const hello = await direct.db("admin").command({ hello: 1 }).catch(() => ({}));
        primary = Boolean(hello.isWritablePrimary);
        if (!primary) await sleep(500);
      }
      if (!primary) throw new Error("replica set never elected a primary");
    }
    await direct.close();
    console.error(`[mongo-harness] ready: ${uri}`);

    if (opts.keepAlive) {
      console.log(uri);
      await new Promise(() => {});
    }

    const env = { ...process.env, COMMERCE_TEST_MONGO_URI: uri, STYLLO_TEST_MONGO_URI: uri, STYLLO_TEST_MONGO_RS: opts.standalone ? "0" : "1" };
    // never leak a real database into the child
    delete env.MONGODB_URI;
    const [cmd, ...rest] = opts.cmd;
    exitCode = await new Promise((resolve) => {
      const p = spawn(cmd, rest, { stdio: "inherit", env, shell: process.platform === "win32" && !/\.exe$/i.test(cmd) && cmd !== "node" });
      p.on("exit", (code, sig) => resolve(code === null ? (sig ? 1 : 0) : code));
      p.on("error", (e) => {
        console.error(`[mongo-harness] failed to run command: ${e.message}`);
        resolve(1);
      });
    });
  } catch (err) {
    console.error(`[mongo-harness] ${err.message}`);
    exitCode = 1;
  } finally {
    await cleanup();
  }
  process.exit(exitCode);
}

if (require.main === module) {
  main();
}

module.exports = { assertSafeUri, URI_RE };
