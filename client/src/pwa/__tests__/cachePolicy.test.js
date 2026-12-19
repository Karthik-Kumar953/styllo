import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

// sw-policy.js is a classic UMD script; evaluate it the way importScripts would.
const src = readFileSync(fileURLToPath(new URL("../../../public/sw-policy.js", import.meta.url)), "utf8");
const sandbox = { module: { exports: {} }, URL };
vm.runInNewContext(src, sandbox);
const P = sandbox.module.exports;

const ORIGIN = "https://styllo.example";
const kind = (url, extra = {}) => P.classify({ url, method: "GET", ...extra }, ORIGIN);

test("hashed build assets are cacheable", () => {
  assert.equal(kind("/assets/x.js"), "asset");
  assert.equal(kind("https://styllo.example/assets/index-AbC123.css"), "asset");
  assert.equal(kind("/assets/outfit-latin.woff2"), "asset");
  assert.equal(P.isCacheable({ url: "/assets/x.js", method: "GET" }, ORIGIN), true);
});

test("icons and manifest are cacheable, navigations use the shell strategy", () => {
  assert.equal(kind("/manifest.webmanifest"), "static");
  assert.equal(kind("/icons/icon-192.png"), "static");
  assert.equal(kind("/mirror", { mode: "navigate" }), "navigate");
  assert.equal(kind("/", { mode: "navigate" }), "navigate");
});

test("/api/* is never handled, whatever the mode", () => {
  for (const url of ["/api/analyze", "/api/mirror/generate", "/api/", "/api"]) {
    assert.equal(kind(url), null, url);
    assert.equal(kind(url, { mode: "navigate" }), null, url);
  }
});

test("non-GET methods are never handled", () => {
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD"]) {
    assert.equal(P.classify({ url: "/assets/x.js", method }, ORIGIN), null, method);
    assert.equal(P.classify({ url: "/", method, mode: "navigate" }, ORIGIN), null, method);
  }
});

test("blob:, data: and other schemes are never handled", () => {
  for (const url of [
    "blob:https://styllo.example/3f2a",
    "data:image/png;base64,AAAA",
    "chrome-extension://abc/assets/x.js",
    "file:///assets/x.js",
  ]) {
    assert.equal(kind(url), null, url);
  }
});

test("/mirror-models/* (large models) is never handled", () => {
  for (const url of [
    "/mirror-models/yolov8n-fashionpedia-1.onnx",
    "/mirror-models/ort/ort-wasm.wasm",
    "/mirror-models/manifest.json",
    "/mirror-models/assets/x.js",
  ]) {
    assert.equal(kind(url), null, url);
  }
});

test("cross-origin requests are never handled", () => {
  for (const url of [
    "https://fonts.googleapis.com/css2?family=Inter",
    "https://fonts.gstatic.com/s/inter/v1/x.woff2",
    "https://cdn.example.com/assets/x.js",
    "https://evil.example/api/x",
  ]) {
    assert.equal(kind(url), null, url);
    assert.equal(kind(url, { mode: "navigate" }), null, url);
  }
});

test("uploaded images, other files and the SW scripts are not cacheable", () => {
  for (const url of [
    "/uploads/me.jpg",
    "/assets/photo.jpg",
    "/assets/nested/x.js",
    "/images/capture.png",
    "/sw.js",
    "/sw-policy.js",
    "/assets/x.js.map",
  ]) {
    assert.equal(kind(url), null, url);
  }
});

test("malformed input does not throw", () => {
  assert.equal(P.classify(null, ORIGIN), null);
  assert.equal(P.classify({}, ORIGIN), null);
  assert.equal(P.classify({ url: "http://[bad", method: "GET" }, ORIGIN), null);
});

test("extractAssetUrls finds only same-origin hashed assets", () => {
  const html = `
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
    <link rel="stylesheet" href="/assets/index-def.css">
    <link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">
    <link rel="manifest" href="/manifest.webmanifest">
    <script src="https://cdn.example.com/assets/evil.js"></script>
    <script src="/assets/index-abc.js"></script>`;
  assert.deepEqual([...P.extractAssetUrls(html, ORIGIN)], ["/assets/index-abc.js", "/assets/index-def.css"]);
});

test("staleCacheNames removes old styllo caches only", () => {
  const names = [P.SHELL_CACHE, P.STATIC_CACHE, "styllo-shell-v0", "styllo-static-v0", "other-app-cache"];
  assert.deepEqual([...P.staleCacheNames(names)], ["styllo-shell-v0", "styllo-static-v0"]);
});

test("only SPA routes are handled as navigations (not /sdk/* or file URLs)", () => {
  for (const url of ["/sdk/demo-store.html", "/sdk/", "/sdk", "/sdk/styllo.js", "/robots.txt", "/docs/guide.html", "/some/file.pdf"]) {
    assert.equal(kind(url, { mode: "navigate" }), null, url);
  }
  for (const url of ["/", "/shop", "/shop/product/abc", "/store/demo-store/checkout", "/merchant/inventory", "/analyze/results"]) {
    assert.equal(kind(url, { mode: "navigate" }), "navigate", url);
  }
  assert.equal(P.isSpaPath("/sdk/demo-store.html"), false);
  assert.equal(P.isSpaPath("/shop"), true);
});

test("filterAssetUrls keeps only same-origin hashed assets and dedupes", () => {
  const out = P.filterAssetUrls(
    [
      "https://styllo.example/assets/MarketplaceApp-abc.js",
      "https://styllo.example/assets/MarketplaceApp-abc.js",
      "https://styllo.example/assets/index-def.css",
      "https://styllo.example/api/analyze",
      "https://evil.example/assets/x.js",
      "https://styllo.example/uploads/me.jpg",
      "https://styllo.example/assets/nested/x.js",
      42,
      null,
    ],
    ORIGIN,
  );
  assert.deepEqual([...out], ["/assets/MarketplaceApp-abc.js", "/assets/index-def.css"]);
  assert.deepEqual([...P.filterAssetUrls("nope", ORIGIN)], []);
  assert.equal(P.filterAssetUrls(Array.from({ length: 200 }, (_, i) => `/assets/c${i}.js`), ORIGIN, 5).length, 5);
});
