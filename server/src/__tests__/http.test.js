// App-level checks over real HTTP (ephemeral port). No AI, no Mongo: only paths that never reach them.
const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createCors } = require("../middleware/cors");
const { createApiRateLimits } = require("../middleware/rateLimit");
const { apiNotFound, errorHandler } = require("../middleware/errorHandler");
const analyzeRoutes = require("../routes/analyze");
const adminRoutes = require("../routes/admin");

function start(envOverrides = {}) {
  Object.assign(process.env, { NODE_ENV: "production", ADMIN_TOKEN: "tok-123-0123456789-abcdefghijklmnopqrstuv", ...envOverrides });
  const app = express();
  app.use(createCors({ origins: ["http://localhost:5173"] }));
  app.use("/api", createApiRateLimits({ aiMax: 3, generalMax: 50 }));
  app.use(express.json({ limit: "10mb" }));
  app.use("/api", analyzeRoutes);
  app.use("/api/admin", adminRoutes);
  app.use("/api", apiNotFound);
  app.use(errorHandler);
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}
const post = (base, path, body, headers = {}) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("http: admin 401 without token, CORS allowlist, 404, validation, malformed JSON, rate limit", async (t) => {
  const { server, base } = await start();
  t.after(() => server.close());

  let r = await fetch(`${base}/api/admin/stats`);
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error.code, "UNAUTHORIZED");
  r = await fetch(`${base}/api/admin/stats`, { headers: { Authorization: "Bearer wrong" } });
  assert.equal(r.status, 401);

  r = await fetch(`${base}/api/health-nope`);
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error.code, "NOT_FOUND");

  r = await fetch(`${base}/api/nope`, { headers: { Origin: "https://evil.example" } });
  assert.equal(r.headers.get("access-control-allow-origin"), null);
  r = await fetch(`${base}/api/nope`, { headers: { Origin: "http://localhost:5173" } });
  assert.equal(r.headers.get("access-control-allow-origin"), "http://localhost:5173");

  r = await post(base, "/api/analyze-text", { prompt: "hi" });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.code, "VALIDATION_ERROR");

  r = await post(base, "/api/decode-outfit-image", { image: Buffer.from("hello world").toString("base64"), mimeType: "image/jpeg" });
  assert.equal(r.status, 400);

  r = await post(base, "/api/trends", "{not json");
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error.code, "INVALID_JSON");

  // AI limit is 3/min: earlier AI-path POSTs (3 so far, all rejected before AI) already count, so we are limited now.
  r = await post(base, "/api/analyze-text", { prompt: "hi" });
  assert.equal(r.status, 429);
  const body = await r.json();
  assert.equal(body.error.code, "RATE_LIMITED");
  assert.ok(r.headers.get("retry-after"));
});

test("http: production with no ADMIN_TOKEN denies admin outright", async (t) => {
  const { server, base } = await start({ ADMIN_TOKEN: "" });
  t.after(() => server.close());
  const r = await fetch(`${base}/api/admin/stats`, { headers: { Authorization: "Bearer anything" } });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error.code, "ADMIN_DISABLED");
});
