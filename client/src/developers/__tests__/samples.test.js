import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { buildRequest, classifyKey, parseOrigins, PRESETS, toCurl, WEBHOOK_VERIFY_JS, SYNC_BODY_EXAMPLE } from "../samples.js";

const preset = (id) => PRESETS.find((p) => p.id === id);

test("buildRequest fills path params and query, encoding values", () => {
  const r = buildRequest({ base: "https://api.test/", preset: preset("product"), params: { id: "a/b c" } });
  assert.equal(r.url, "https://api.test/api/v1/products/a%2Fb%20c");
  assert.throws(() => buildRequest({ base: "x", preset: preset("product"), params: { id: " " } }), /id is required/);
  const q = buildRequest({ base: "", preset: preset("variants"), query: { sku: "TEE 1", empty: "" } });
  assert.equal(q.path, "/api/v1/variants?sku=TEE+1");
  assert.equal(q.method, "GET");
});

test("toCurl never contains a real key and escapes single quotes", () => {
  const c = toCurl({ method: "POST", url: "https://api.test/api/v1/catalog/sync", body: { items: [{ name: "Men's tee" }] }, idempotencyKey: "k1" });
  assert.match(c, /Authorization: Bearer \$STYLLO_KEY/);
  assert.match(c, /Idempotency-Key: k1/);
  assert.ok(c.includes("Men'\\''s tee"));
  assert.equal(toCurl({ method: "GET", url: "u" }).includes("-d"), false);
});

test("classifyKey and parseOrigins", () => {
  assert.equal(classifyKey("pk_test_" + "a".repeat(32)), "publishable");
  assert.equal(classifyKey(" sk_test_" + "B-_".repeat(11) + " "), "secret");
  assert.equal(classifyKey("sk_live_" + "a".repeat(32)), null);
  assert.equal(classifyKey("v1.abc.def"), null);
  assert.deepEqual(parseOrigins("https://a.test\nhttps://b.test, https://a.test"), ["https://a.test", "https://b.test"]);
  assert.deepEqual(parseOrigins(""), []);
});

test("the documented sync example is valid for the tester body", () => {
  assert.ok(Array.isArray(SYNC_BODY_EXAMPLE.items) && SYNC_BODY_EXAMPLE.items.every((i) => i.sku && i.name));
  assert.ok(PRESETS.every((p) => p.method && p.path.startsWith("/")));
});

test("the documented webhook verifier accepts a good signature and rejects tampering and stale timestamps", async () => {
  // Execute the documented verify() against an HMAC computed the way the server signs.
  const fnSource = WEBHOOK_VERIFY_JS.slice(WEBHOOK_VERIFY_JS.indexOf("function verify"), WEBHOOK_VERIFY_JS.indexOf("const app"));
  const SECRET = "whsec_test_secret";
  const TOLERANCE_SEC = 300;
  const verify = new Function("crypto", "SECRET", "TOLERANCE_SEC", `${fnSource}\nreturn verify;`)(crypto, SECRET, TOLERANCE_SEC);
  const body = JSON.stringify({ id: "evt_1", type: "catalog.synced" });
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
  const headers = { "styllo-timestamp": String(ts), "styllo-signature": `v1=${sig}` };
  assert.equal(verify(body, headers), true);
  assert.equal(verify(body + " ", headers), false);
  assert.equal(verify(body, { ...headers, "styllo-signature": `v1=${"0".repeat(64)}` }), false);
  const old = ts - 400;
  const oldSig = crypto.createHmac("sha256", SECRET).update(`${old}.${body}`).digest("hex");
  assert.equal(verify(body, { "styllo-timestamp": String(old), "styllo-signature": `v1=${oldSig}` }), false, "replay window");
  assert.equal(verify(body, {}), false);
});
