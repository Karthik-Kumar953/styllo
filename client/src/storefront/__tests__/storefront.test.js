import { test } from "node:test";
import assert from "node:assert/strict";
import { formatPaise, groupCardNumber } from "../format.js";
import { bestOn, checkTheme, contrastRatio, DEFAULT_THEME, normalizeHex } from "../contrast.js";
import { themeVars } from "../theme.js";
import { validateCheckout } from "../checkoutValidation.js";
import { getCartId, getLastOrderId, getOrderToken, rememberOrder, setCartId } from "../storage.js";
import { adminApi, storeApi } from "../api.js";

test("formatPaise shows rupees from integer paise and survives bad input", () => {
  assert.match(formatPaise(129900), /1,299/);
  assert.match(formatPaise(129950), /1,299\.50/);
  assert.equal(formatPaise(undefined), "—");
  assert.equal(formatPaise(NaN), "—");
  assert.equal(groupCardNumber("4242424242424242"), "4242 4242 4242 4242");
  assert.equal(groupCardNumber("42a42"), "4242");
});

test("contrast helpers agree with the WCAG reference and the server rules", () => {
  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(normalizeHex("#ABC"), "#aabbcc");
  assert.equal(normalizeHex("blue"), null);
  assert.equal(bestOn("#000000").color, "#ffffff");
  assert.equal(bestOn("#ffffff").color, "#111111");
  assert.equal(checkTheme(DEFAULT_THEME).ok, true);
  const low = checkTheme({ ...DEFAULT_THEME, text: "#cccccc" });
  assert.equal(low.ok, false);
  assert.equal(low.checks.find((c) => c.id === "text").pass, false);
  assert.equal(checkTheme({ ...DEFAULT_THEME, primary: "#fde047" }).ok, false);
  assert.equal(checkTheme({ ...DEFAULT_THEME, primary: "nope" }).invalid, true);
});

test("themeVars exposes one tenant's colours and falls back safely", () => {
  const v = themeVars({ primary: "#0f766e", background: "#ffffff" });
  assert.equal(v["--sf-primary"], "#0f766e");
  assert.equal(v["--sf-on-primary"], "#ffffff");
  assert.equal(v["--sf-accent"], DEFAULT_THEME.accent);
  assert.equal(themeVars({ primary: "javascript:1" })["--sf-primary"], DEFAULT_THEME.primary);
});

test("checkout form validation", () => {
  const ok = { name: "Asha Rao", email: "a@b.co", phone: "", line1: "1 Road", line2: "", city: "Hyd", state: "TS", pincode: "500001" };
  assert.deepEqual(validateCheckout(ok), {});
  const bad = validateCheckout({ ...ok, name: "A", email: "nope", pincode: "012345", phone: "x" });
  assert.deepEqual(Object.keys(bad).sort(), ["email", "name", "phone", "pincode"]);
});

test("storage keeps carts and order tokens per store", () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  setCartId("alpha", "cart-a");
  setCartId("bravo", "cart-b");
  assert.equal(getCartId("alpha"), "cart-a");
  assert.equal(getCartId("bravo"), "cart-b");
  setCartId("alpha", null);
  assert.equal(getCartId("alpha"), null);
  rememberOrder("alpha", "o1", "tok1");
  assert.equal(getOrderToken("alpha", "o1"), "tok1");
  assert.equal(getOrderToken("bravo", "o1"), null);
  assert.equal(getLastOrderId("alpha"), "o1");
  delete globalThis.localStorage;
});

test("api helpers send the cart id / order token headers and never a price", async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ success: true, data: { ok: true } }), text: async () => "<html></html>" };
  };
  await storeApi.addItem("alpha", "c".repeat(32), "v1", 2);
  assert.equal(calls[0].url, "/api/storefront/alpha/cart/items");
  assert.equal(calls[0].init.headers["X-Cart-Id"], "c".repeat(32));
  assert.deepEqual(JSON.parse(calls[0].init.body), { variantId: "v1", qty: 2 });
  assert.equal(calls[0].init.headers.Authorization, undefined);

  await storeApi.pay("alpha", "o1", "t".repeat(32), { number: "4242424242424242" });
  assert.equal(calls[1].url, "/api/storefront/alpha/orders/o1/pay");
  assert.equal(calls[1].init.headers["X-Order-Token"], "t".repeat(32));

  await storeApi.products("alpha", { q: "shirt", page: 2, color: "" });
  assert.equal(calls[2].url, "/api/storefront/alpha/products?q=shirt&page=2");

  await adminApi.topUp(5);
  const body = JSON.parse(calls[3].init.body);
  assert.equal(body.credits, 5);
  assert.match(body.idempotencyKey, /^topup-/);
  assert.equal(calls[3].url, "/api/storefront/admin/credits/topup");
  delete globalThis.fetch;
});
