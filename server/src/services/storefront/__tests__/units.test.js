const test = require("node:test");
const assert = require("node:assert/strict");
const { contrastRatio, parseTheme, DEFAULT_THEME } = require("../theme");
const { priceCart, splitInclusive, shippingFor } = require("../pricing");
const { sandboxProvider, parseCard } = require("../payments/sandboxProvider");
const { getProvider } = require("../payments");
const { createMemoryStore } = require("../repo/memoryStore");
const { buildInvoice, splitGst } = require("../invoice");

test("contrast ratio matches WCAG reference values", () => {
  assert.equal(contrastRatio("#000000", "#ffffff"), 21);
  assert.equal(contrastRatio("#ffffff", "#ffffff"), 1);
  assert.ok(Math.abs(contrastRatio("#777777", "#ffffff") - 4.48) < 0.02);
  assert.doesNotThrow(() => parseTheme({}));
  assert.equal(parseTheme({ primary: "#345" }, DEFAULT_THEME).theme.primary, "#334455");
  assert.throws(() => parseTheme({ text: "#999999" }), (e) => e.code === "low_contrast");
  assert.throws(() => parseTheme({ primary: "red" }), (e) => e.status === 400);
});

test("pricing: GST is carved out of tax-inclusive prices and totals add up", () => {
  assert.deepEqual(splitInclusive(10500, 5), { taxableValuePaise: 10000, gstPaise: 500 });
  assert.deepEqual(splitInclusive(9999, 12), { taxableValuePaise: 8928, gstPaise: 1071 });
  assert.equal(shippingFor(50000, { flatPaise: 4000, freeAbovePaise: 50000 }), 0);
  assert.equal(shippingFor(49999, { flatPaise: 4000, freeAbovePaise: 50000 }), 4000);
  const entries = [
    { variantId: "v1", qty: 3, variant: { price: 33333, sku: "A", size: "M", color: "red" }, product: { _id: "p1", name: "One" } },
    { variantId: "v2", qty: 1, variant: { price: 12345, sku: "B" }, product: { _id: "p2", name: "Two" } },
  ];
  const p = priceCart(entries, { tax: { ratePercent: 18 }, shipping: { flatPaise: 7000 } });
  assert.equal(p.subtotalPaise, 99999 + 12345);
  assert.equal(p.totalPaise, p.subtotalPaise + 7000);
  assert.equal(p.taxableValuePaise + p.gstPaise, p.totalPaise);
  assert.ok(p.lines.every((l) => l.taxableValuePaise + l.gstPaise === l.linePaise));
  assert.equal(priceCart([], {}).totalPaise, 0);
});

test("sandbox provider: deterministic intents, only the two test cards, refunds are fake ids", () => {
  const a = sandboxProvider.createIntent({ orderId: "o1", amountPaise: 5000 });
  assert.deepEqual(a, sandboxProvider.createIntent({ orderId: "o1", amountPaise: 5000 }));
  assert.notEqual(a.id, sandboxProvider.createIntent({ orderId: "o1", amountPaise: 5001 }).id);
  const ok = parseCard({ number: "4242-4242-4242-4242", expMonth: 1, expYear: 2099, cvc: "123" });
  assert.equal(sandboxProvider.confirm(a, ok).status, "succeeded");
  const no = parseCard({ number: "4000 0000 0000 0002", expMonth: 1, expYear: 2099, cvc: "123" });
  const r = sandboxProvider.confirm(a, no);
  assert.deepEqual([r.status, r.code, r.last4], ["failed", "card_declined", "0002"]);
  assert.throws(() => parseCard({ number: "5555 5555 5555 4444", expMonth: 1, expYear: 2099, cvc: "123" }), (e) => e.code === "invalid_test_card");
  assert.throws(() => parseCard({ number: "4242424242424242", expMonth: 1, expYear: 2001, cvc: "123" }), (e) => e.status === 400);
  assert.throws(() => parseCard({ number: "4242424242424242", expMonth: 1, expYear: 2099, cvc: "1" }), (e) => e.status === 400);
  assert.match(sandboxProvider.refund({ intentId: a.id, amountPaise: 100, refundKey: "k" }).id, /^re_sandbox_/);
  assert.equal(getProvider("sandbox"), sandboxProvider);
  assert.throws(() => getProvider("stripe"), (e) => e.code === "provider_unavailable");
});

test("memory store: unique keys, compare-and-set, counters", async () => {
  const s = createMemoryStore();
  await s.insert("configs", { _id: "c1", merchantId: "m1", slug: "one", domainName: null });
  await assert.rejects(() => s.insert("configs", { merchantId: "m2", slug: "one" }), (e) => e.code === "duplicate");
  await s.insert("configs", { merchantId: "m2", slug: "two", domainName: null }); // nulls never collide
  assert.equal(await s.update("configs", { _id: "c1", slug: "nope" }, { set: { x: 1 } }), null);
  const u = await s.update("configs", { _id: "c1" }, { set: { x: 1 }, inc: { n: 2 }, push: { tags: "a" } });
  assert.deepEqual([u.x, u.n, u.tags], [1, 2, ["a"]]);
  assert.equal(await s.update("creditAccounts", { _id: "none" }, { inc: { balance: 1 } }), null);
  await s.insert("creditAccounts", { _id: "m", balance: 2 });
  assert.equal(await s.update("creditAccounts", { _id: "m", balance: { $gte: 3 } }, { inc: { balance: -3 } }), null);
  assert.equal((await s.update("creditAccounts", { _id: "m", balance: { $gte: 2 } }, { inc: { balance: -2 } })).balance, 0);
  assert.deepEqual([await s.nextSeq("a"), await s.nextSeq("a"), await s.nextSeq("b")], [1, 2, 1]);
});

test("invoice GST split: CGST+SGST in state, IGST out of state, no paise lost", () => {
  assert.deepEqual(splitGst(501, true), { cgstPaise: 250, sgstPaise: 251, igstPaise: 0 });
  assert.deepEqual(splitGst(501, false), { cgstPaise: 0, sgstPaise: 0, igstPaise: 501 });
  const order = {
    orderNo: "ORD-1", customer: { name: "A", email: "a@x.test" }, shipping: { state: "telangana" },
    pricing: { ratePercent: 5, shippingPaise: 0, totalPaise: 10500 },
    lines: [{ name: "Shirt", sku: "S", size: "M", color: "", qty: 1, unitPricePaise: 10500, taxableValuePaise: 10000, gstPaise: 500, linePaise: 10500, ratePercent: 5 }],
  };
  const inv = buildInvoice(order, { name: "Shop", tax: { state: "Telangana" }, business: {} }, { number: "INV-000001", issuedAt: new Date() });
  assert.equal(inv.intraState, true);
  assert.equal(inv.totals.cgstPaise + inv.totals.sgstPaise, 500);
  assert.equal(inv.totals.taxableValuePaise + inv.totals.cgstPaise + inv.totals.sgstPaise + inv.totals.igstPaise, inv.totals.totalPaise);
  assert.equal(buildInvoice(order, { name: "Shop", tax: {}, business: {} }, { number: "x", issuedAt: new Date() }).intraState, false);
});
