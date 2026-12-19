/* Starts / stops the isolated Styllo stack: API (memory mode, fixture providers, no keys)
 * plus the production SPA build behind a tiny static server with SPA fallback.
 * Only processes this module started are ever stopped. */
const { spawn, spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const cfg = require("./config");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".onnx": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
};

function portFree(port) {
  return new Promise((resolve) => {
    const s = http.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, cfg.HOST, () => s.close(() => resolve(true)));
  });
}

async function waitFor(fn, { timeout = 60000, interval = 250, what = "condition" } = {}) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      if (await fn()) return;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

/** Build the client with VITE_API_URL pointing at our API, into a dir outside the repo. */
function buildClient() {
  const reuse = process.env.E2E_REUSE_BUILD === "1";
  const marker = path.join(cfg.SPA_DIR, ".built-for");
  if (reuse && fs.existsSync(marker) && fs.readFileSync(marker, "utf8") === cfg.API_URL) return "reused";
  fs.mkdirSync(cfg.WORK_DIR, { recursive: true });
  const clientDir = path.join(cfg.REPO_ROOT, "client");
  const vite = path.join(clientDir, "node_modules", "vite", "bin", "vite.js");
  const res = spawnSync(process.execPath, [vite, "build", "--outDir", cfg.SPA_DIR, "--emptyOutDir"], {
    cwd: clientDir,
    env: { ...process.env, VITE_API_URL: cfg.API_URL, NODE_ENV: "production" },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  fs.writeFileSync(path.join(cfg.WORK_DIR, "build.log"), `${res.stdout || ""}\n${res.stderr || ""}`);
  if (res.status !== 0) throw new Error(`client build failed (see ${path.join(cfg.WORK_DIR, "build.log")})`);
  fs.writeFileSync(marker, cfg.API_URL);
  return "built";
}

function startApi(secrets) {
  const serverDir = path.join(cfg.REPO_ROOT, "server");
  // Minimal inherited environment: nothing from the developer's shell (keys, tokens) reaches the API.
  const base = {};
  for (const k of ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "windir", "TEMP", "TMP", "COMSPEC", "PATHEXT"]) {
    if (process.env[k] !== undefined) base[k] = process.env[k];
  }
  // The server loads <repo>/.env with dotenv (which never overrides an already-set variable),
  // so blank every key name that file defines. Values are never read.
  const blank = {};
  try {
    const dotenv = fs.readFileSync(path.join(cfg.REPO_ROOT, ".env"), "utf8");
    for (const line of dotenv.split(/\r?\n/)) {
      const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line);
      if (m) blank[m[1]] = "";
    }
  } catch {
    /* no .env */
  }
  const env = {
    ...base,
    ...blank,
    GROQ_API_KEY: "",
    CLOUDFLARE_API_TOKEN: "",
    CLOUDFLARE_ACCOUNT_ID: "",
    FASHN_API_KEY: "",
    MIRROR_PROVIDER: "fixture",
    MIRROR_LIVE_ENABLED: "false",
    COMMERCE_STORE: "memory",
    // M10.1: run the suite against either stylist engine (default legacy, as in production).
    STYLIST_ENGINE: process.env.E2E_STYLIST_ENGINE === "intelligence" ? "intelligence" : "legacy",
    STYLIST_STORE: "memory",
    COMMERCE_DEMO_SEED: "1",
    SUPPLIERS_DEMO_SEED: "1",
    NODE_ENV: "development",
    MONGODB_URI: "mongodb://127.0.0.1:1/none",
    PORT: String(cfg.API_PORT),
    CORS_ORIGINS: cfg.SPA_URL,
    AUTH_SECRET: secrets.authSecret,
    ADMIN_TOKEN: secrets.adminToken,
    // One browser IP drives the whole suite; keep the per-IP limiter out of the way.
    RATE_LIMIT_GENERAL_PER_MIN: "100000",
    RATE_LIMIT_AI_PER_MIN: "100000",
  };
  const out = fs.openSync(path.join(cfg.WORK_DIR, "api.log"), "w");
  const child = spawn(process.execPath, ["index.js"], { cwd: serverDir, env, stdio: ["ignore", out, out], windowsHide: true });
  return child;
}

/** True only when `file` is `root` or lies inside it (a sibling like "<root>-evil" or another drive never qualifies). */
function insideRoot(root, file) {
  const rel = path.relative(path.resolve(root), path.resolve(file));
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

function startStatic() {
  const root = cfg.SPA_DIR;
  const server = http.createServer((req, res) => {
    // Same-origin /api passthrough (like production, where one server hosts both). The SPA itself talks to
    // the API cross-origin via VITE_API_URL; the passthrough exists for pages that assume one origin (SDK demo).
    if (req.url.startsWith("/api/") || req.url === "/api") {
      const up = http.request(
        { host: cfg.HOST, port: cfg.API_PORT, path: req.url, method: req.method, headers: { ...req.headers, host: `${cfg.HOST}:${cfg.API_PORT}` } },
        (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); },
      );
      up.on("error", () => { res.writeHead(502).end(); });
      req.pipe(up);
      return;
    }
    try {
      const url = new URL(req.url, "http://x");
      let rel = decodeURIComponent(url.pathname);
      if (rel.includes("\0")) throw new Error("bad path");
      let file = path.normalize(path.join(root, rel));
      if (!insideRoot(root, file)) {
        res.writeHead(403).end();
        return;
      }
      let st = fs.existsSync(file) ? fs.statSync(file) : null;
      if (st && st.isDirectory()) {
        file = path.join(file, "index.html");
        st = fs.existsSync(file) ? fs.statSync(file) : null;
      }
      if (!st) {
        // A path with an extension that is missing is a real 404 (not an SPA route).
        if (path.extname(rel)) {
          res.writeHead(404, { "content-type": "text/plain" }).end("not found");
          return;
        }
        file = path.join(root, "index.html");
      }
      const ext = path.extname(file).toLowerCase();
      const headers = { "content-type": MIME[ext] || "application/octet-stream" };
      if (/\/sw(-policy)?\.js$/.test(file.replace(/\\/g, "/"))) headers["cache-control"] = "no-cache";
      res.writeHead(200, headers);
      fs.createReadStream(file).pipe(res);
    } catch {
      res.writeHead(400).end();
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(cfg.SPA_PORT, cfg.HOST, () => resolve(server));
  });
}

function readDemoConstants() {
  // DEMO_PASSWORD / DEMO_DOMAIN are synthetic seed data for the in-memory dev store.
  const file = path.join(cfg.REPO_ROOT, "server", "src", "services", "commerce", "demoSeed.js");
  const src = fs.readFileSync(file, "utf8");
  const pick = (name) => {
    const m = new RegExp(`const ${name} = "([^"]+)"`).exec(src);
    if (!m) throw new Error(`could not read ${name} from demoSeed.js`);
    return m[1];
  };
  return { demoPassword: pick("DEMO_PASSWORD"), demoDomain: pick("DEMO_DOMAIN") };
}

async function startStack() {
  for (const [name, port] of [["API", cfg.API_PORT], ["SPA", cfg.SPA_PORT]]) {
    if (!(await portFree(port))) throw new Error(`${name} port ${port} is already in use; set E2E_API_PORT / E2E_SPA_PORT`);
  }
  fs.mkdirSync(cfg.WORK_DIR, { recursive: true });
  const build = buildClient();
  const secrets = {
    authSecret: crypto.randomBytes(32).toString("hex"),
    adminToken: crypto.randomBytes(24).toString("hex"),
  };
  const { demoPassword, demoDomain } = readDemoConstants();
  const api = startApi(secrets);
  let apiExited = null;
  api.once("exit", (code) => (apiExited = code));
  await waitFor(
    async () => {
      if (apiExited !== null) throw new Error(`API exited with code ${apiExited} (see ${path.join(cfg.WORK_DIR, "api.log")})`);
      const r = await fetch(`${cfg.API_URL}/api/health`);
      return r.ok;
    },
    { timeout: 60000, what: "API /api/health" },
  );
  const staticServer = await startStatic();
  const state = { ...secrets, demoPassword, demoDomain, apiUrl: cfg.API_URL, spaUrl: cfg.SPA_URL, build };
  fs.writeFileSync(cfg.STATE_FILE, JSON.stringify(state));
  // Workers inherit these.
  process.env.E2E_STATE_FILE = cfg.STATE_FILE;
  return {
    state,
    async stop() {
      await new Promise((r) => staticServer.close(() => r()));
      if (apiExited === null) {
        api.kill();
        await new Promise((r) => {
          const t = setTimeout(r, 5000);
          api.once("exit", () => { clearTimeout(t); r(); });
        });
      }
      try { fs.rmSync(cfg.STATE_FILE, { force: true }); } catch { /* ignore */ }
    },
  };
}

module.exports = { startStack, insideRoot };
