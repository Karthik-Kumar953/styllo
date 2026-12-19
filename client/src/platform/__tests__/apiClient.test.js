import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError, buildQuery, createApiClient, isAbortError, makeIdempotencyKey, mapEnvelope } from "../apiClient.js";
import { safeNext, homeForRole } from "../paths.js";
import { validateAuthForm } from "../authValidation.js";

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { impl, calls };
}
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

test("buildQuery skips empty values and repeats arrays", () => {
  assert.equal(buildQuery({ q: "linen shirt", page: 2, minPrice: "", x: undefined, y: null }), "?q=linen+shirt&page=2");
  assert.equal(buildQuery({ color: ["red", "blue"] }), "?color=red&color=blue");
  assert.equal(buildQuery({}), "");
  assert.equal(buildQuery(undefined), "");
});

test("mapEnvelope: success returns data, failures become ApiError", () => {
  assert.deepEqual(mapEnvelope(200, true, { success: true, data: { a: 1 } }), { data: { a: 1 } });
  const f = mapEnvelope(409, false, { success: false, error: { code: "out_of_stock", message: "Sold out" } });
  assert.ok(f.error instanceof ApiError);
  assert.equal(f.error.code, "out_of_stock");
  assert.equal(f.error.message, "Sold out");
  assert.equal(f.error.status, 409);
  assert.equal(mapEnvelope(500, false, null).error.code, "http_500");
  assert.equal(mapEnvelope(200, true, { nope: 1 }).error.code, "bad_response");
});

test("get attaches bearer token, query and parses the envelope", async () => {
  const { impl, calls } = fakeFetch(() => json(200, { success: true, data: { items: [1], page: 1, pageSize: 20, total: 1 } }));
  const c = createApiClient({ baseUrl: "http://x", fetchImpl: impl, getToken: () => "tok" });
  const data = await c.get("/api/marketplace/products", { query: { q: "a", page: 1 } });
  assert.equal(data.total, 1);
  assert.equal(calls[0].url, "http://x/api/marketplace/products?q=a&page=1");
  assert.equal(calls[0].init.headers.Authorization, "Bearer tok");
  assert.equal(calls[0].init.method, "GET");
});

test("post sends JSON; auth:false omits the token", async () => {
  const { impl, calls } = fakeFetch(() => json(200, { success: true, data: { token: "t" } }));
  const c = createApiClient({ fetchImpl: impl, getToken: () => "tok" });
  await c.post("/api/auth/login", { email: "a@b.co", password: "pw" }, { auth: false });
  assert.equal(calls[0].init.headers.Authorization, undefined);
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0].init.body), { email: "a@b.co", password: "pw" });
});

test("server error envelope is surfaced with code/message and 401 notifies", async () => {
  const { impl } = fakeFetch(() => json(401, { success: false, error: { code: "unauthorized", message: "Token expired" } }));
  let notified = null;
  const c = createApiClient({ fetchImpl: impl, getToken: () => "tok", onUnauthorized: (e) => (notified = e) });
  await assert.rejects(c.get("/api/auth/me"), (e) => e.code === "unauthorized" && e.message === "Token expired" && e.status === 401);
  assert.equal(notified.code, "unauthorized");
});

test("401 on a login attempt (auth:false) does not trigger onUnauthorized", async () => {
  const { impl } = fakeFetch(() => json(401, { success: false, error: { code: "invalid_credentials", message: "Wrong password" } }));
  let notified = false;
  const c = createApiClient({ fetchImpl: impl, onUnauthorized: () => (notified = true) });
  await assert.rejects(c.post("/api/auth/login", {}, { auth: false }), (e) => e.code === "invalid_credentials");
  assert.equal(notified, false);
});

test("network failure maps to network_error; non-JSON maps to http_<status>", async () => {
  const c1 = createApiClient({ fetchImpl: async () => { throw new TypeError("Failed to fetch"); } });
  await assert.rejects(c1.get("/x"), (e) => e.code === "network_error" && e.status === 0);
  const c2 = createApiClient({ fetchImpl: async () => ({ ok: false, status: 502, json: async () => { throw new Error("html"); }, text: async () => "<html>" }) });
  await assert.rejects(c2.get("/x"), (e) => e.code === "http_502");
});

test("AbortController: aborting rejects with an abort-flagged error", async () => {
  const fetchImpl = (url, init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });
  const c = createApiClient({ fetchImpl });
  const ac = new AbortController();
  const p = c.get("/slow", { signal: ac.signal });
  ac.abort();
  await assert.rejects(p, (e) => isAbortError(e) && e.code === "aborted");
});

test("timeout maps to a timeout error that is not an abort", async () => {
  const fetchImpl = (url, init) =>
    new Promise((_, reject) => {
      init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    });
  const c = createApiClient({ fetchImpl });
  await assert.rejects(c.get("/slow", { timeoutMs: 10 }), (e) => e.code === "timeout" && !isAbortError(e));
});

test("requestText returns CSV text and unwraps a JSON envelope", async () => {
  const csv = createApiClient({ fetchImpl: async () => ({ ok: true, status: 200, text: async () => "name,sku\nA,1\n" }) });
  assert.equal(await csv.requestText("/api/merchant/products/export"), "name,sku\nA,1\n");
  const wrapped = createApiClient({ fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ success: true, data: { csv: "a,b" } }) }) });
  assert.equal(await wrapped.requestText("/x"), "a,b");
});

test("idempotency keys are unique and prefixed", () => {
  const a = makeIdempotencyKey("res");
  const b = makeIdempotencyKey("res");
  assert.match(a, /^res-/);
  assert.notEqual(a, b);
});

test("safeNext only allows same-site absolute paths", () => {
  assert.equal(safeNext("/shop/product/1"), "/shop/product/1");
  assert.equal(safeNext("//evil.com"), "/");
  assert.equal(safeNext("https://evil.com"), "/");
  assert.equal(safeNext("/\\evil.com"), "/");
  assert.equal(safeNext(null, "/shop"), "/shop");
  assert.equal(homeForRole("merchant_owner"), "/merchant");
  assert.equal(homeForRole("customer"), "/shop");
});

test("validateAuthForm", () => {
  assert.deepEqual(validateAuthForm("login", { email: "a@b.co", password: "x" }), {});
  assert.ok(validateAuthForm("login", { email: "nope", password: "" }).email);
  const r = validateAuthForm("register", { name: "", email: "a@b.co", password: "short", accountType: "merchant", businessName: "" });
  assert.ok(r.name && r.password && r.businessName);
  assert.deepEqual(validateAuthForm("register", { name: "A", email: "a@b.co", password: "longenough", accountType: "customer" }), {});
});
