import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PRELOAD_MAX_BYTES,
  PreloadError,
  fetchProductPhoto,
  loadProductPhoto,
  matchProductImagePath,
  productReference,
  resolveSessionProduct,
  studioCategoryFor,
} from "../productPreload.js";
import { entryKey, parseMirrorEntry, safeReturnPath } from "../entry.js";

const PID = "a".repeat(24);
const OTHER = "b".repeat(24);
const OWN_PATH = `/api/marketplace/products/${PID}/image/0`;

const headers = (map) => ({ get: (k) => map[k.toLowerCase()] ?? null });
const okRes = (type = "image/jpeg", size = 1000, extra = {}) => ({
  ok: true,
  status: 200,
  headers: headers({ "content-type": type, ...extra }),
  blob: async () => ({ size }),
});
const fakeNormalize = async (blob) => ({ blob: { size: 10, from: blob }, width: 800, height: 1000, originalType: "image/jpeg", originalWidth: 900, originalHeight: 1200 });
const detail = (over = {}) => ({ _id: PID, name: "Linen Shirt", category: "Shirt", merchantName: "Acme", images: [OWN_PATH], ...over });
const deps = (over = {}) => {
  const calls = { fetch: [], json: [] };
  return {
    calls,
    getJson: async (path) => {
      calls.json.push(path);
      return detail();
    },
    fetchImpl: async (path) => {
      calls.fetch.push(path);
      return okRes();
    },
    normalize: fakeNormalize,
    signal: undefined,
    ...over,
  };
};
const code = async (promise) => {
  try {
    await promise;
  } catch (err) {
    return err.code;
  }
  return null;
};

test("only this app's image route for the SAME product is ever fetched", () => {
  assert.deepEqual(matchProductImagePath(PID, OWN_PATH), { path: OWN_PATH, index: 0 });
  assert.equal(matchProductImagePath(PID, `/api/marketplace/products/${OTHER}/image/0`), null, "another product's image");
  for (const bad of [
    "https://cdn.example.test/a.jpg",
    "http://cdn.example.test/a.jpg",
    "//evil.test/api/marketplace/products/" + PID + "/image/0",
    "data:image/png;base64,AAAA",
    `/api/marketplace/products/${PID}/image/0?x=1`,
    `/api/marketplace/products/${PID}/image/10`,
    `/api/marketplace/products/${PID}/image/-1`,
    `/api/marketplace/products/${PID}/image/0/../1`,
    `/api/marketplace/products/${PID}/../${OTHER}/image/0`,
    `https://x.test${OWN_PATH}`,
    "",
    null,
    42,
  ]) {
    assert.equal(matchProductImagePath(PID, bad), null, String(bad));
  }
});

test("external merchant URLs, data URLs and other products' images are never fetched", async () => {
  for (const image of ["https://cdn.example.test/a.jpg", "http://cdn.example.test/a.jpg", "data:image/png;base64,AAAA", `/api/marketplace/products/${OTHER}/image/0`]) {
    const d = deps({ getJson: async () => detail({ images: [image] }) });
    assert.equal(await code(loadProductPhoto({ productId: PID }, d)), "external_image", image);
    assert.deepEqual(d.calls.fetch, [], "no request was made for it");
  }
});

test("no image, unpublished (404) and expired product map to quiet fallbacks", async () => {
  assert.equal(await code(loadProductPhoto({ productId: PID }, deps({ getJson: async () => detail({ images: [] }) }))), "no_image");
  assert.equal(await code(loadProductPhoto({ productId: PID }, deps({ getJson: async () => detail({ images: undefined }) }))), "no_image");
  assert.equal(await code(loadProductPhoto({ productId: PID }, deps({ getJson: async () => { throw Object.assign(new Error("nf"), { status: 404 }); } }))), "unavailable");
  assert.equal(await code(loadProductPhoto({ productId: PID }, deps({ getJson: async () => { throw Object.assign(new Error("x"), { status: 500 }); } }))), "network");
  const d = deps({ fetchImpl: async () => ({ ok: false, status: 404, headers: headers({}) }) });
  assert.equal(await code(loadProductPhoto({ productId: PID }, d)), "unavailable", "image revoked after the detail loaded");
});

test("bytes are checked: status, content type, declared and actual size, empty body", async () => {
  const f = (res) => fetchProductPhoto(OWN_PATH, { fetchImpl: async () => res });
  assert.ok(await f(okRes("image/jpeg", 100)));
  assert.ok(await f(okRes("image/png; charset=binary", 100)));
  assert.ok(await f(okRes("image/webp", PRELOAD_MAX_BYTES)), "exactly at the limit is fine");
  assert.equal(await code(f(okRes("image/svg+xml", 100))), "invalid_image");
  assert.equal(await code(f(okRes("text/html", 100))), "invalid_image");
  assert.equal(await code(f(okRes("", 100))), "invalid_image");
  assert.equal(await code(f(okRes("image/jpeg", 0))), "invalid_image");
  assert.equal(await code(f(okRes("image/jpeg", PRELOAD_MAX_BYTES + 1))), "too_large");
  assert.equal(await code(f(okRes("image/jpeg", 100, { "content-length": String(PRELOAD_MAX_BYTES + 1) }))), "too_large", "declared length stops it before download");
  assert.equal(await code(f({ ok: false, status: 500, headers: headers({}) })), "network");
  assert.equal(await code(fetchProductPhoto(OWN_PATH, { fetchImpl: async () => { throw new TypeError("offline"); } })), "network");
});

test("an aborted request rethrows the abort instead of becoming a note", async () => {
  const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
  await assert.rejects(fetchProductPhoto(OWN_PATH, { fetchImpl: async () => { throw abort; } }), (e) => e === abort);
  const d = deps({ getJson: async () => { throw Object.assign(new Error("a"), { aborted: true }); } });
  await assert.rejects(loadProductPhoto({ productId: PID }, d), (e) => !(e instanceof PreloadError));
});

test("success: normalized by the same sanitiser, meta carries shop/category, nothing else leaks", async () => {
  const seen = [];
  const d = deps({ normalize: async (blob) => { seen.push(blob); return fakeNormalize(blob); } });
  const { out, meta } = await loadProductPhoto({ productId: PID, variantId: "v1", shop: "" }, d);
  assert.equal(seen.length, 1, "went through normalizeImageFile exactly once");
  assert.deepEqual(d.calls.fetch, [OWN_PATH]);
  assert.equal(out.width, 800);
  assert.deepEqual(meta, { productId: PID, variantId: "v1", imageIndex: 0, label: "Linen Shirt", shop: "Acme", category: "shirt" });
  const ref = productReference(out, () => "ref-1");
  assert.equal(ref.source, "product");
  assert.equal(ref.id, "ref-1");
  assert.equal(ref.auto, false);
});

test("invalid bytes after download are a quiet fallback (decoder rejects)", async () => {
  const d = deps({ normalize: async () => { throw new Error("corrupt"); } });
  assert.equal(await code(loadProductPhoto({ productId: PID }, d)), "invalid_image");
});

test("studio category is set only for shirt, tshirt, trousers, jacket", () => {
  assert.equal(studioCategoryFor("Shirt"), "shirt");
  assert.equal(studioCategoryFor("T-Shirt"), "tshirt");
  assert.equal(studioCategoryFor("tshirt"), "tshirt");
  assert.equal(studioCategoryFor("Trousers"), "trousers");
  assert.equal(studioCategoryFor("Jacket"), "jacket");
  for (const other of ["kurta", "saree", "sherwani", "lehenga", "dress", "", null, undefined, 5]) assert.equal(studioCategoryFor(other), null, String(other));
});

test("SDK session: catalog product resolves; expired (410), unknown and external products fall back", async () => {
  const ctx = (product, merchantName = "Acme") => async () => ({ product, merchantName });
  const ok = await resolveSessionProduct("ts_abcdef12", { getJson: ctx({ productId: PID, variantId: "v9", source: "catalog" }) });
  assert.deepEqual(ok, { productId: PID, variantId: "v9", shop: "Acme" });
  const err = (status) => async () => { throw Object.assign(new Error("e"), { status }); };
  assert.equal(await code(resolveSessionProduct("ts_abcdef12", { getJson: err(410) })), "expired");
  assert.equal(await code(resolveSessionProduct("ts_abcdef12", { getJson: err(404) })), "expired");
  assert.equal(await code(resolveSessionProduct("ts_abcdef12", { getJson: err(500) })), "network");
  assert.equal(await code(resolveSessionProduct("ts_abcdef12", { getJson: ctx({ productId: "DEMO-1", source: "external" }) })), "unsupported");
  assert.equal(await code(resolveSessionProduct("ts_abcdef12", { getJson: ctx({ productId: "not-an-id", source: "catalog" }) })), "unsupported");
});

test("entry: router state is validated; only same-app return paths survive", () => {
  const e = parseMirrorEntry({ productId: PID, variantId: "v1", returnTo: "/kiosk/run", kiosk: true, source: "stylist", image: "https://evil.test/x.jpg" }, new URLSearchParams());
  assert.deepEqual(e, { session: null, productId: PID, variantId: "v1", returnTo: "/kiosk/run", kiosk: true, source: "stylist" });
  assert.equal(parseMirrorEntry({ productId: "../x", returnTo: "https://evil.test" }, new URLSearchParams()).productId, null);
  assert.equal(parseMirrorEntry({ returnTo: "//evil.test" }, new URLSearchParams()).returnTo, null);
  assert.equal(parseMirrorEntry(null, new URLSearchParams("session=ts_abcdef12")).session, "ts_abcdef12");
  assert.equal(parseMirrorEntry(null, new URLSearchParams("session=nope")).session, null);
  for (const bad of ["https://x.test", "//x.test", "/\\x", "javascript:alert(1)", "/a b", "", null, 5, "/" + "a".repeat(250)]) assert.equal(safeReturnPath(bad), null, String(bad));
  for (const good of ["/kiosk/run", "/stylist", "/shop/product/abc", "/analyze"]) assert.equal(safeReturnPath(good), good);
  assert.notEqual(entryKey({ session: null, productId: PID, variantId: null }), entryKey({ session: null, productId: OTHER, variantId: null }));
  assert.equal(entryKey({ session: null, productId: null }), "");
});
