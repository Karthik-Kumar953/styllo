const test = require("node:test");
const assert = require("node:assert/strict");
const { main, syntheticPng } = require("../../../scripts/smoke-providers");

const SECRET_ENV = {
  GROQ_API_KEY: "gsk_SMOKE_SECRET_VALUE_123",
  CLOUDFLARE_API_TOKEN: "cf-token-SMOKE-SECRET",
  CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
  FASHN_API_KEY: "fashn-SMOKE-SECRET",
  ADMIN_TOKEN: "admin-SMOKE-SECRET",
  AUTH_SECRET: "auth-SMOKE-SECRET-padding-padding-1234",
};

async function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return await fn(); } finally { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } }
}

test("offline mode makes NO network call, prints no secrets, and passes the shape checks", async () => {
  const lines = [];
  const net = [];
  const fetchImpl = async (...a) => { net.push(a[0]); throw new Error("network must not be used"); };
  const code = await withEnv({ ...SECRET_ENV, MIRROR_PROVIDER: "fixture", FASHN_BASE_URL: "http://fashn.invalid" }, () => main([], { out: (l) => lines.push(l), fetchImpl, loadEnv: false }));
  const text = lines.join("\n");
  assert.equal(code, 0, text);
  assert.equal(net.length, 0);
  assert.match(text, /mode: offline/);
  for (const name of ["shape.groq-text", "shape.groq-vision", "shape.cloudflare-flux2", "shape.fashn"]) assert.match(text, new RegExp(`PASS ${name.replace(".", "\\.")}`));
  assert.match(text, /set=yes length=\d+ chars/);
  assert.ok(!/SMOKE[-_]SECRET|gsk_SMOKE|0123456789abcdef/i.test(text), "no secret or account id in output");
});

test("--live-paid without --i-understand-this-costs refuses (exit 2) and does nothing", async () => {
  const lines = [];
  let called = false;
  const code = await main(["--live-paid"], { out: (l) => lines.push(l), fetchImpl: async () => { called = true; }, loadEnv: false });
  assert.equal(code, 2);
  assert.equal(called, false);
  assert.match(lines.join("\n"), /i-understand-this-costs/);
});

test("--live-free uses only the free endpoints (Groq model list, Cloudflare token verify)", async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    if (/groq\.com/.test(url)) return { ok: true, status: 200, json: async () => ({ data: [{ id: "openai/gpt-oss-20b" }, { id: "qwen/qwen3.8-27b" }] }) };
    return { ok: true, status: 200, json: async () => ({ result: { status: "active" } }) };
  };
  const lines = [];
  const code = await withEnv({ ...SECRET_ENV, GROQ_TEXT_MODEL: undefined, GROQ_VISION_MODEL: undefined }, () => main(["--live-free"], { out: (l) => lines.push(l), fetchImpl, loadEnv: false }));
  assert.equal(code, 0, lines.join("\n"));
  assert.ok(urls.length >= 2);
  for (const u of urls) assert.match(u, /^https:\/\/api\.(groq|cloudflare)\.com\/.*(\/models|\/tokens\/verify)$/);
  assert.ok(!lines.join("\n").includes("SMOKE"));
});

test("syntheticPng is a valid PNG", () => {
  const png = syntheticPng(8);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.readUInt32BE(16), 8); // IHDR width
});
