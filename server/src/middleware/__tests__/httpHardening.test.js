const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { createBodyParsers, securityHeaders, isEmbedRequest } = require("../httpHardening");
const { createMerchantRouter } = require("../../routes/merchant");
const { createKioskRouter } = require("../../routes/kiosk");
const { createContext } = require("../../services/commerce/context");
const { createMemoryRepo } = require("../../services/commerce/repo/memoryRepo");

const kb = (n) => ({ blob: "x".repeat(n * 1024) });

/** The same middleware order as server/index.js, with echo routes standing in for the real handlers. */
async function start() {
  const app = express();
  app.use(securityHeaders());
  app.use(createBodyParsers());
  const echo = (_req, res) => res.json({ ok: true });
  const ownParser = (limit) => {
    const r = express.Router();
    r.use(express.json({ limit }));
    r.post("/echo", (req, res) => res.json({ ok: true, size: JSON.stringify(req.body).length }));
    return r;
  };
  app.post("/api/analyze", echo);
  app.post("/api/analyze-form", echo);
  app.post("/api/decode-outfit-image", echo);
  app.post("/api/mirror/generate", echo);
  app.post("/api/admin/anything", echo);
  app.post("/api/health", echo);
  app.use("/api/merchant", ownParser("2mb")); // like routes/merchant.js
  app.use("/api/kiosk", ownParser("20kb")); // like routes/kiosk.js
  app.use("/api/wardrobe", ownParser("1mb"));
  app.get("/mirror", echo);
  app.get("/store/:slug", echo);
  app.get("/api/ping", echo);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.type || "error" }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { base, post, close: () => new Promise((r) => server.close(r)) };
}

test("body limits: small by default, 10 MB only for photo routes, per-router limits are no longer pre-empted", async (t) => {
  const a = await start();
  t.after(a.close);
  // generic and admin routes: a 300 KB body is rejected with 413
  assert.equal((await a.post("/api/health", kb(300))).status, 413);
  assert.equal((await a.post("/api/admin/anything", kb(300))).status, 413);
  assert.equal((await a.post("/api/health", kb(100))).status, 200);
  // photo routes still take multi-megabyte bodies
  for (const p of ["/api/analyze", "/api/analyze-form", "/api/decode-outfit-image", "/api/mirror/generate"]) {
    assert.equal((await a.post(p, kb(3000))).status, 200, p);
    assert.equal((await a.post(p, { blob: "x".repeat(11 * 1024 * 1024) })).status, 413, `${p} is still bounded at 10 MB`);
  }
  // a router that declares a bigger limit than the default keeps it (global parser must not run first)
  assert.equal((await a.post("/api/merchant/echo", kb(1500))).status, 200);
  assert.equal((await a.post("/api/merchant/echo", kb(2500))).status, 413);
  assert.equal((await a.post("/api/wardrobe/echo", kb(600))).status, 200);
  // a router that declares a smaller limit actually enforces it
  assert.equal((await a.post("/api/kiosk/echo", kb(50))).status, 413, "kiosk's 20 KB limit applies, not the global one");
  assert.equal((await a.post("/api/kiosk/echo", kb(5))).status, 200);
  // route matching is case-insensitive in Express, so the policy must be too
  assert.equal((await a.post("/API/Merchant/echo", kb(1500))).status, 200);
  assert.equal((await a.post("/API/ANALYZE", kb(3000))).status, 200);
});

test("body limits: the real routers declare their own parsers and keep working under the global policy", async (t) => {
  const ctx = createContext({ repo: createMemoryRepo() });
  const app = express();
  app.use(createBodyParsers());
  const merchant = createMerchantRouter({ ctx, secret: "s".repeat(48), sweeper: false });
  app.use("/api/merchant", merchant);
  app.use("/api/kiosk", createKioskRouter({ ctx, secret: "s".repeat(48) }));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => {
    merchant.dispose && merchant.dispose();
    server.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const big = JSON.stringify({ imageBase64: "A".repeat(900 * 1024) });
  // 900 KB passes the body parser (merchant's own 2 MB limit) and is then stopped by auth, not by a 413.
  const r = await fetch(`${base}/api/merchant/drafts`, { method: "POST", headers: { "Content-Type": "application/json" }, body: big });
  assert.equal(r.status, 401);
  const k = await fetch(`${base}/api/kiosk/anything`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(kb(50)) });
  assert.equal(k.status, 413, "kiosk keeps its own 20 KB limit");
});

test("index.js wires the policy: no global 10 MB parser, security headers first", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../../index.js"), "utf8");
  assert.ok(!/app\.use\(express\.json\(/.test(src), "a global express.json() would pre-empt per-router limits");
  assert.match(src, /app\.use\(createBodyParsers\(\)\)/);
  assert.ok(src.indexOf("securityHeaders()") < src.indexOf("/api/v1"), "headers apply to the public API too");
});

test("security headers: nosniff and referrer policy everywhere; framing restricted except the SDK embed page", async (t) => {
  const a = await start();
  t.after(a.close);
  const get = (p) => fetch(a.base + p);
  for (const p of ["/api/ping", "/mirror", "/store/acme"]) {
    const r = await get(p);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", p);
    assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin", p);
  }
  for (const p of ["/mirror", "/mirror?session=abc", "/store/acme", "/mirror?embed=0", "/mirror?embed=1x", "/store/acme?embed=1"]) {
    const r = await get(p);
    assert.equal(r.headers.get("content-security-policy"), "frame-ancestors 'self'", p);
    assert.equal(r.headers.get("x-frame-options"), "SAMEORIGIN", p);
  }
  const embed = await get("/mirror?session=abc&embed=1");
  assert.equal(embed.headers.get("x-frame-options"), null, "the SDK iframe must be allowed to load");
  assert.equal(embed.headers.get("content-security-policy"), null);
  assert.equal(embed.headers.get("x-content-type-options"), "nosniff", "other headers still apply to the embed page");
  const api = await get("/api/ping");
  assert.equal(api.headers.get("x-frame-options"), null, "JSON responses are not documents to frame");
  assert.equal(isEmbedRequest({ path: "/mirror", query: { embed: "1" } }), true);
  assert.equal(isEmbedRequest({ path: "/Mirror/", query: { embed: "1" } }), true);
  assert.equal(isEmbedRequest({ path: "/mirror", query: { embed: ["1", "1"] } }), false);
});
