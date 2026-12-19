const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, GOOD_CARD, DECLINED_CARD } = require("./harness");

const S = (slug) => `/api/storefront/${slug}`;
const hdr = (cartId) => ({ headers: { "X-Cart-Id": cartId } });

async function payOrder(api, slug, orderRes, card = GOOD_CARD) {
  return api.post(`${S(slug)}/orders/${orderRes.data.order._id}/pay`, { card }, { headers: { "X-Order-Token": orderRes.data.orderToken } });
}

test("tenant isolation: catalog, product detail, cart and branding never cross tenants", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", config: { tagline: "Alpha tagline", theme: { primary: "#1d4ed8" } } });
  const B = await api.tenant({ name: "Bravo", slug: "bravo-shop", config: { tagline: "Bravo tagline" } });

  const listA = await api.get(`${S("alpha-shop")}/products`);
  assert.equal(listA.status, 200);
  assert.deepEqual(listA.data.items.map((i) => i.name), ["Alpha Shirt"]);
  const listB = await api.get(`${S("bravo-shop")}/products`);
  assert.deepEqual(listB.data.items.map((i) => i.name), ["Bravo Shirt"]);

  // B's product through A's slug is a plain 404, and so is its variant in A's cart.
  assert.equal((await api.get(`${S("alpha-shop")}/products/${B.product._id}`)).status, 404);
  assert.equal((await api.get(`${S("bravo-shop")}/products/${B.product._id}`)).status, 200);
  const cross = await api.post(`${S("alpha-shop")}/cart/items`, { variantId: B.variant._id, qty: 1 });
  assert.equal(cross.status, 404);

  // Branding stays with its tenant.
  const brandA = (await api.get(S("alpha-shop"))).data;
  const brandB = (await api.get(S("bravo-shop"))).data;
  assert.equal(brandA.tagline, "Alpha tagline");
  assert.equal(brandB.tagline, "Bravo tagline");
  assert.equal(brandA.theme.primary, "#1d4ed8");
  assert.notEqual(brandB.theme.primary, "#1d4ed8");
  assert.equal(JSON.stringify(brandA).includes("Bravo"), false);
  assert.equal("merchantId" in brandA, false);

  // A cart made on A is invisible on B and cannot be checked out there.
  const cartA = await api.cartWith("alpha-shop", A.variant._id);
  const seenFromB = await api.get(`${S("bravo-shop")}/cart`, hdr(cartA));
  assert.equal(seenFromB.data.lines.length, 0);
  assert.equal((await api.checkout("bravo-shop", cartA)).status, 422);

  // Orders are tenant scoped too: A's order token does not open B's route, and B's merchant cannot read A's orders.
  const co = await api.checkout("alpha-shop", cartA);
  assert.equal(co.status, 201);
  const wrongTenant = await api.get(`${S("bravo-shop")}/orders/${co.data.order._id}`, { headers: { "X-Order-Token": co.data.orderToken } });
  assert.equal(wrongTenant.status, 404);
  assert.equal((await api.get(`${S("admin")}/orders/${co.data.order._id}`, { token: B.m.token })).status, 404);
  assert.equal((await api.get(`${S("admin")}/orders`, { token: B.m.token })).data.total, 0);
  assert.equal((await api.get(`${S("admin")}/orders`, { token: A.m.token })).data.total, 1);

  // Unpublished or unknown stores are indistinguishable.
  await api.put(`${S("admin")}/storefront`, { published: false }, { token: B.m.token });
  assert.equal((await api.get(S("bravo-shop"))).status, 404);
  assert.equal((await api.get(S("no-such-shop"))).status, 404);
});

test("cart prices are recomputed on the server and ignore anything the client sends", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", price: 1000 });
  const sneaky = await api.post(`${S("alpha-shop")}/cart/items`, { variantId: A.variant._id, qty: 2, price: 1, pricePaise: 1, unitPricePaise: 1, totalPaise: 1 });
  assert.equal(sneaky.status, 200);
  const cartId = sneaky.data.cartId;
  assert.equal(sneaky.data.lines[0].unitPricePaise, 100000);
  assert.equal(sneaky.data.subtotalPaise, 200000);
  assert.equal(sneaky.data.totalPaise, 200000);
  assert.equal(sneaky.data.sandbox, true);

  // A catalog price change shows up on the next read and in the order.
  await api.put(`/api/merchant/products/${A.product._id}`, { variants: [{ _id: A.variant._id, sku: A.variant.sku, size: "M", color: "white", price: 1500 }] }, { token: A.m.token });
  const reread = await api.get(`${S("alpha-shop")}/cart`, hdr(cartId));
  assert.equal(reread.data.totalPaise, 300000);
  const patched = await api.patch(`${S("alpha-shop")}/cart/items/${A.variant._id}`, { qty: 1, price: 5 }, hdr(cartId));
  assert.equal(patched.data.totalPaise, 150000);
  const co = await api.checkout("alpha-shop", cartId, { lines: [{ variantId: A.variant._id, unitPricePaise: 1 }], pricing: { totalPaise: 1 } });
  assert.equal(co.status, 201);
  assert.equal(co.data.order.pricing.totalPaise, 150000);
  assert.equal(co.data.paymentIntent.amountPaise, 150000);

  // Quantity above the stock is refused; a missing cart is a 404 for edits.
  assert.equal((await api.patch(`${S("alpha-shop")}/cart/items/${A.variant._id}`, { qty: 10 }, hdr(cartId))).status, 409);
  assert.equal((await api.patch(`${S("alpha-shop")}/cart/items/${A.variant._id}`, { qty: 1 })).status, 404);
  assert.equal((await api.post(`${S("alpha-shop")}/cart/items`, { variantId: "nonsense", qty: 1 })).status, 400);
});

test("checkout is idempotent: same key = same order, stock held once", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 5 });
  const cartId = await api.cartWith("alpha-shop", A.variant._id, 2);
  const body = api.checkoutBody();
  const rs = await Promise.all(Array.from({ length: 6 }, () => api.post(`${S("alpha-shop")}/checkout`, body, hdr(cartId))));
  assert.ok(rs.every((r) => r.status === 200 || r.status === 201), JSON.stringify(rs.map((r) => r.status)));
  assert.equal(new Set(rs.map((r) => r.data.order._id)).size, 1);
  assert.equal(rs.filter((r) => r.status === 201).length, 1);
  assert.equal(new Set(rs.map((r) => r.data.orderToken)).size, 1);
  const inv = (await api.inventory(A.m.token))[0];
  assert.deepEqual([inv.onHand, inv.reserved, inv.available], [5, 2, 3]);
  assert.equal((await api.get(`${S("admin")}/orders`, { token: A.m.token })).data.total, 1);

  // Same key on another cart is a conflict, never a second order.
  const other = await api.cartWith("alpha-shop", A.variant._id, 1);
  const clash = await api.post(`${S("alpha-shop")}/checkout`, body, hdr(other));
  assert.equal(clash.status, 409);
  assert.equal(clash.error.code, "idempotency_conflict");
  assert.equal((await api.inventory(A.m.token))[0].reserved, 2);
});

test("concurrent checkout for the last unit: exactly one succeeds, the rest see insufficient_stock", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 1 });
  const carts = await Promise.all(Array.from({ length: 8 }, () => api.cartWith("alpha-shop", A.variant._id, 1)));
  const results = await Promise.all(carts.map((c) => api.checkout("alpha-shop", c)));
  const wins = results.filter((r) => r.status === 201);
  const losses = results.filter((r) => r.status === 409);
  assert.equal(wins.length, 1, JSON.stringify(results.map((r) => r.status)));
  assert.equal(losses.length, 7);
  assert.ok(losses.every((r) => r.error.code === "insufficient_stock"));
  const inv = (await api.inventory(A.m.token))[0];
  assert.deepEqual([inv.onHand, inv.reserved, inv.available], [1, 1, 0]);
  assert.equal((await api.get(`${S("admin")}/orders`, { token: A.m.token })).data.total, 1); // losers left no order behind

  // The winner pays: the unit is sold, nothing stays reserved.
  const paid = await payOrder(api, "alpha-shop", wins[0]);
  assert.equal(paid.status, 200);
  assert.equal(paid.data.order.status, "paid");
  const after = (await api.inventory(A.m.token))[0];
  assert.deepEqual([after.onHand, after.reserved, after.available], [0, 0, 0]);
});

test("payment success converts stock and issues sequential invoices; decline releases the hold", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 5, price: 1000 });

  // Declined card: 402, order cancelled, stock back, cart kept.
  const cart1 = await api.cartWith("alpha-shop", A.variant._id, 2);
  const co1 = await api.checkout("alpha-shop", cart1);
  assert.equal((await api.inventory(A.m.token))[0].reserved, 2);
  assert.equal(co1.data.order.status, "pending_payment");
  const declined = await payOrder(api, "alpha-shop", co1, DECLINED_CARD);
  assert.equal(declined.status, 402);
  assert.equal(declined.error.code, "payment_declined");
  const inv1 = (await api.inventory(A.m.token))[0];
  assert.deepEqual([inv1.onHand, inv1.reserved, inv1.available], [5, 0, 5]);
  const o1 = await api.get(`${S("alpha-shop")}/orders/${co1.data.order._id}`, { headers: { "X-Order-Token": co1.data.orderToken } });
  assert.equal(o1.data.status, "cancelled");
  assert.equal(o1.data.payment.status, "failed");
  assert.equal((await api.get(`${S("alpha-shop")}/cart`, hdr(cart1))).data.lines.length, 1);
  assert.equal((await payOrder(api, "alpha-shop", co1)).status, 409); // cancelled orders cannot be paid later

  // Real-looking card numbers are refused outright and leave the order payable.
  const co2 = await api.checkout("alpha-shop", cart1);
  const real = await payOrder(api, "alpha-shop", co2, { number: "4111 1111 1111 1111", expMonth: 12, expYear: 2099, cvc: "123" });
  assert.equal(real.status, 400);
  assert.equal(real.error.code, "invalid_test_card");
  assert.equal(JSON.stringify(real.json).includes("4111"), false);
  assert.equal((await api.get(`${S("alpha-shop")}/orders/${co2.data.order._id}`, { headers: { "X-Order-Token": co2.data.orderToken } })).data.status, "pending_payment");

  // Success: sold, invoice INV-000001, cart cleared; a repeat pay is a no-op.
  const paid = await payOrder(api, "alpha-shop", co2);
  assert.equal(paid.status, 200);
  assert.equal(paid.data.order.status, "paid");
  assert.equal(paid.data.order.payment.last4, "4242");
  assert.equal(paid.data.order.invoice.number, "INV-000001");
  assert.equal("clientSecret" in paid.data.order.payment, false);
  const inv2 = (await api.inventory(A.m.token))[0];
  assert.deepEqual([inv2.onHand, inv2.reserved, inv2.available], [3, 0, 3]);
  assert.equal((await payOrder(api, "alpha-shop", co2)).data.duplicate, true);
  assert.equal((await api.inventory(A.m.token))[0].onHand, 3);
  assert.equal((await api.get(`${S("alpha-shop")}/cart`, hdr(cart1))).data.lines.length, 0);

  const cart3 = await api.cartWith("alpha-shop", A.variant._id, 1);
  const co3 = await api.checkout("alpha-shop", cart3);
  const paid3 = await payOrder(api, "alpha-shop", co3);
  assert.equal(paid3.data.order.invoice.number, "INV-000002");

  // Wrong or missing token never opens an order.
  assert.equal((await api.post(`${S("alpha-shop")}/orders/${co3.data.order._id}/pay`, { card: GOOD_CARD })).status, 404);
  assert.equal((await api.get(`${S("alpha-shop")}/orders/${co3.data.order._id}`, { headers: { "X-Order-Token": "x".repeat(32) } })).status, 404);
});

test("unpaid holds expire and release stock", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 1 });
  const cart = await api.cartWith("alpha-shop", A.variant._id, 1);
  const co = await api.checkout("alpha-shop", cart);
  assert.equal((await api.inventory(A.m.token))[0].available, 0);
  api.clock.t += 16 * 60 * 1000;
  const late = await payOrder(api, "alpha-shop", co);
  assert.equal(late.status, 409);
  const inv = (await api.inventory(A.m.token))[0];
  assert.deepEqual([inv.onHand, inv.reserved], [1, 0]);
  const o = await api.get(`${S("admin")}/orders/${co.data.order._id}`, { token: A.m.token });
  assert.equal(o.data.status, "cancelled");
});

test("merchant delivery updates follow the allowed sequence", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop" });
  const co = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id));
  const id = co.data.order._id;
  const st = (body, token = A.m.token) => api.patch(`${S("admin")}/orders/${id}/status`, body, { token });
  assert.equal((await st({ status: "packed" })).status, 409); // unpaid
  await payOrder(api, "alpha-shop", co);
  assert.equal((await st({ status: "shipped" })).status, 409); // must be packed first
  assert.equal((await st({ status: "packed" })).data.status, "packed");
  const shipped = await st({ status: "shipped", carrier: "BlueDart", trackingNumber: "BD123" });
  assert.equal(shipped.data.status, "shipped");
  assert.equal(shipped.data.delivery.trackingNumber, "BD123");
  assert.equal((await st({ status: "delivered" })).data.status, "delivered");
  assert.equal((await st({ status: "cancelled" })).status, 409); // paid orders are refunded, not cancelled
  assert.equal((await st({ status: "bogus" })).status, 400);
  const tl = (await api.get(`${S("admin")}/orders/${id}`, { token: A.m.token })).data.timeline.map((x) => x.status);
  assert.deepEqual(tl, ["pending_payment", "paid", "packed", "shipped", "delivered"]);
  const other = await api.registerMerchant("Other");
  assert.equal((await st({ status: "packed" }, other.token)).status, 404);
  assert.equal((await api.patch(`${S("admin")}/orders/${id}/status`, { status: "packed" })).status, 401);
});

test("sandbox refunds: partial, full with restock, idempotent, never above the total", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", units: 5, price: 1000 });
  const co = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id, 2));
  const id = co.data.order._id;
  const refund = (body, token = A.m.token) => api.post(`${S("admin")}/orders/${id}/refund`, body, { token });

  assert.equal((await refund({ idempotencyKey: api.key("rf") })).status, 409); // not paid yet
  await payOrder(api, "alpha-shop", co);
  assert.deepEqual([(await api.inventory(A.m.token))[0].onHand], [3]);

  const key1 = api.key("rf");
  const part = await refund({ idempotencyKey: key1, amountPaise: 50000, reason: "Size issue" });
  assert.equal(part.status, 201);
  assert.equal(part.data.order.status, "paid");
  assert.equal(part.data.order.refundedPaise, 50000);
  assert.equal(part.data.order.payment.status, "partially_refunded");
  assert.match(part.data.refund.providerRefundId, /^re_sandbox_/);
  const replay = await refund({ idempotencyKey: key1, amountPaise: 50000 });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.duplicate, true);
  assert.equal(replay.data.order.refundedPaise, 50000);
  assert.equal((await refund({ idempotencyKey: key1, amountPaise: 60000 })).status, 409);

  assert.equal((await refund({ idempotencyKey: api.key("rf"), amountPaise: 150001 })).error.code, "refund_exceeds_total");
  const full = await refund({ idempotencyKey: api.key("rf"), reason: "Customer return" });
  assert.equal(full.status, 201);
  assert.equal(full.data.order.status, "refunded");
  assert.equal(full.data.order.refundedPaise, 200000);
  assert.equal(full.data.restocked, true);
  assert.equal(full.data.sandbox, true);
  const inv = (await api.inventory(A.m.token))[0];
  assert.deepEqual([inv.onHand, inv.reserved], [5, 0]);
  assert.equal((await refund({ idempotencyKey: api.key("rf") })).status, 409); // already refunded

  // Concurrent refunds can never add up to more than the total.
  const co2 = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id, 1));
  await payOrder(api, "alpha-shop", co2);
  const race = await Promise.all(Array.from({ length: 5 }, () => api.post(`${S("admin")}/orders/${co2.data.order._id}/refund`, { idempotencyKey: api.key("rf"), amountPaise: 60000 }, { token: A.m.token })));
  assert.equal(race.filter((r) => r.status === 201).length, 1);
  const o2 = await api.get(`${S("admin")}/orders/${co2.data.order._id}`, { token: A.m.token });
  assert.equal(o2.data.refundedPaise, 60000);
});

test("invoice is printable HTML with GST lines, labelled sandbox, and sequential per merchant", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha <b>", slug: "alpha-shop", price: 1050, config: { shipping: { flatPaise: 5000, freeAbovePaise: 0 }, business: { legalName: "Alpha Retail Pvt Ltd", line1: "1 Main St", city: "Hyderabad", state: "Telangana" } } });
  const B = await api.tenant({ name: "Bravo", slug: "bravo-shop" });

  const coA = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id, 1));
  assert.equal(coA.data.order.pricing.totalPaise, 110000); // 105000 + 5000 shipping
  assert.equal((await api.get(`${S("alpha-shop")}/orders/${coA.data.order._id}/invoice`, { headers: { "X-Order-Token": coA.data.orderToken } })).status, 409); // unpaid
  await payOrder(api, "alpha-shop", coA);
  const inv = await api.get(`${S("alpha-shop")}/orders/${coA.data.order._id}/invoice`, { headers: { "X-Order-Token": coA.data.orderToken } });
  assert.equal(inv.status, 200);
  assert.match(inv.headers.get("content-type"), /text\/html/);
  assert.match(inv.headers.get("content-security-policy"), /default-src 'none'/);
  assert.ok(inv.text.includes("Sandbox — no real payments"));
  assert.ok(inv.text.includes("INV-000001"));
  assert.ok(inv.text.includes("CGST") && inv.text.includes("SGST"), "same state -> CGST + SGST");
  assert.equal(inv.text.includes("IGST"), false);
  assert.ok(inv.text.includes("Alpha Retail Pvt Ltd"));
  assert.ok(inv.text.includes("Shipping"));
  assert.equal(inv.text.includes("Alpha <b>"), false); // escaped
  assert.ok(!/<script/i.test(inv.text));
  // Tax is carved out of the inclusive price: 105000 / 1.05 = 100000 taxable, 5000 GST.
  const adminInv = await api.get(`${S("admin")}/orders/${coA.data.order._id}/invoice`, { token: A.m.token });
  assert.equal(adminInv.status, 200);
  assert.ok(adminInv.text.includes("₹1,000.00"));

  // Inter-state buyer -> IGST; numbering is per merchant, so Bravo also starts at 1.
  const coA2 = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id, 1), { shipping: { line1: "5 Park St", city: "Kolkata", state: "West Bengal", pincode: "700016" } });
  await payOrder(api, "alpha-shop", coA2);
  const inv2 = await api.get(`${S("admin")}/orders/${coA2.data.order._id}/invoice`, { token: A.m.token });
  assert.ok(inv2.text.includes("INV-000002") && inv2.text.includes("IGST"));
  assert.equal(inv2.text.includes("CGST"), false);
  const coB = await api.checkout("bravo-shop", await api.cartWith("bravo-shop", B.variant._id, 1));
  assert.equal((await payOrder(api, "bravo-shop", coB)).data.order.invoice.number, "INV-000001");
  // B's merchant cannot print A's invoice.
  assert.equal((await api.get(`${S("admin")}/orders/${coA.data.order._id}/invoice`, { token: B.m.token })).status, 404);
});

test("sitemap.xml and robots.txt are per tenant", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", config: { categories: [{ label: "Shirts" }] } });
  const B = await api.tenant({ name: "Bravo", slug: "bravo-shop" });
  const draft = await api.makeProduct(A.m.token, { name: "Hidden Draft", status: "draft" });

  const smA = await api.get(`${S("alpha-shop")}/sitemap.xml`);
  assert.equal(smA.status, 200);
  assert.match(smA.headers.get("content-type"), /application\/xml/);
  assert.ok(smA.text.startsWith('<?xml version="1.0"'));
  assert.ok(smA.text.includes("/store/alpha-shop</loc>"));
  assert.ok(smA.text.includes(`/store/alpha-shop/product/${A.product._id}`));
  assert.ok(smA.text.includes("/store/alpha-shop/products?category=shirts"));
  assert.equal(smA.text.includes(B.product._id), false);
  assert.equal(smA.text.includes("bravo-shop"), false);
  assert.equal(smA.text.includes(draft._id), false);
  const smB = await api.get(`${S("bravo-shop")}/sitemap.xml`);
  assert.ok(smB.text.includes(B.product._id) && !smB.text.includes(A.product._id));

  const robots = await api.get(`${S("alpha-shop")}/robots.txt`);
  assert.equal(robots.status, 200);
  assert.ok(robots.text.includes("Disallow: /store/alpha-shop/cart"));
  assert.ok(robots.text.includes("/api/storefront/alpha-shop/sitemap.xml"));
  assert.equal(robots.text.includes("bravo"), false);

  await api.put(`${S("admin")}/storefront`, { published: false }, { token: B.m.token });
  assert.equal((await api.get(`${S("bravo-shop")}/sitemap.xml`)).status, 404);
  assert.equal((await api.get(`${S("bravo-shop")}/robots.txt`)).text.includes("Disallow: /\n"), true);
});

test("storefront config: slug rules, contrast check, plan limits, custom domain record", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const m = await api.registerMerchant("Cfg Shop");
  const create = (body, token = m.token) => api.post(`${S("admin")}/storefront`, body, { token });
  assert.equal((await create({ slug: "Bad Slug!" })).status, 400);
  assert.equal((await create({ slug: "admin" })).status, 409);
  assert.equal((await api.get(`${S("admin")}/storefront`, { token: m.token })).data.config, null);
  const made = await create({ slug: "cfg-shop", published: true });
  assert.equal(made.status, 201);
  assert.equal(made.data.name, "Cfg Shop");
  assert.equal((await create({ slug: "cfg-shop-2" })).error.code, "storefront_exists");
  const other = await api.registerMerchant("Other");
  assert.equal((await create({ slug: "cfg-shop" }, other.token)).error.code, "slug_taken");
  assert.equal((await api.put(`${S("admin")}/storefront`, { slug: "new-slug" }, { token: m.token })).status, 400);

  // Contrast: light-grey text on white fails; a dark primary passes and reports ratios.
  const bad = await api.put(`${S("admin")}/storefront`, { theme: { text: "#cccccc" } }, { token: m.token });
  assert.equal(bad.status, 422);
  assert.equal(bad.error.code, "low_contrast");
  const badBtn = await api.put(`${S("admin")}/storefront`, { theme: { primary: "#fde047", background: "#ffffff" } }, { token: m.token });
  assert.equal(badBtn.status, 422); // primary vs background below 3:1
  const good = await api.put(`${S("admin")}/storefront`, { theme: { primary: "#0f766e", accent: "#9d174d" }, logo: "data:image/png;base64,iVBORw0KGgo=" }, { token: m.token });
  assert.equal(good.status, 200);
  assert.ok(good.data.contrast.textOnBackground >= 4.5);
  assert.equal((await api.put(`${S("admin")}/storefront`, { logo: "data:image/svg+xml;base64,PHN2Zz4=" }, { token: m.token })).status, 400);

  // Free plan: 4 sections, SEO for home only, no custom domain. Pro unlocks them.
  const sec = (n) => Array.from({ length: n }, (_, i) => ({ type: "text", title: `S${i}`, text: "hello" }));
  assert.equal((await api.put(`${S("admin")}/storefront`, { sections: sec(5) }, { token: m.token })).error.code, "plan_feature_required");
  assert.equal((await api.put(`${S("admin")}/storefront`, { sections: sec(4) }, { token: m.token })).status, 200);
  assert.equal((await api.put(`${S("admin")}/storefront`, { seo: { home: { title: "Cfg Shop - Home", description: "Welcome" } } }, { token: m.token })).data.config.seo.home.title, "Cfg Shop - Home");
  assert.equal((await api.put(`${S("admin")}/storefront`, { seo: { cart: { title: "x" } } }, { token: m.token })).status, 403);
  assert.equal((await api.put(`${S("admin")}/domain`, { domain: "shop.example.org" }, { token: m.token })).status, 403);
  assert.equal((await api.get(S("cfg-shop"))).data.showBranding, true);

  assert.equal((await api.put(`${S("admin")}/plan`, { plan: "pro" }, { token: m.token })).data.plan.id, "pro");
  assert.equal((await api.get(S("cfg-shop"))).data.showBranding, false);
  assert.equal((await api.put(`${S("admin")}/storefront`, { sections: sec(6), seo: { cart: { title: "Your bag" } } }, { token: m.token })).status, 200);
  assert.equal((await api.put(`${S("admin")}/domain`, { domain: "localhost" }, { token: m.token })).status, 400);
  const dom = await api.put(`${S("admin")}/domain`, { domain: "Shop.Example.org" }, { token: m.token });
  assert.equal(dom.status, 200);
  assert.equal(dom.data.domain.name, "shop.example.org");
  assert.equal(dom.data.domain.status, "pending_dns");
  assert.match(dom.data.domain.verification.txtValue, /^styllo-verify=[a-f0-9]{24}$/);
  assert.ok(dom.data.domain.instructions.some((l) => l.includes("CNAME")));
  assert.ok(dom.data.domain.instructions.some((l) => l.includes("does not look up DNS")));
  assert.equal(JSON.stringify((await api.get(S("cfg-shop"))).data).includes("styllo-verify"), false); // never public
  // A domain belongs to one storefront.
  await api.put(`${S("admin")}/plan`, { plan: "pro" }, { token: other.token });
  await api.post(`${S("admin")}/storefront`, { slug: "other-shop" }, { token: other.token });
  assert.equal((await api.put(`${S("admin")}/domain`, { domain: "shop.example.org" }, { token: other.token })).error.code, "domain_taken");
  assert.equal((await api.del(`${S("admin")}/domain`, { token: m.token })).data.removed, true);
  assert.equal((await api.put(`${S("admin")}/domain`, { domain: "shop.example.org" }, { token: other.token })).status, 200);
});

test("products listing filters and pagination, tenant scoped", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop", price: 1000 });
  const p2 = await api.makeProduct(A.m.token, { name: "Pricey Coat", price: 5000 });
  await api.stock(A.m.token, p2.variants[0]._id, A.store._id, 2);
  await api.makeProduct(A.m.token, { name: "No Stock Tee", price: 700 });
  const all = (await api.get(`${S("alpha-shop")}/products`)).data;
  assert.equal(all.total, 3);
  assert.deepEqual(all.facets.sizes, ["M"]);
  assert.equal(all.facets.maxPricePaise, 500000);
  const cheap = (await api.get(`${S("alpha-shop")}/products?maxPrice=1000&sort=price_asc`)).data;
  assert.deepEqual(cheap.items.map((i) => i.name), ["No Stock Tee", "Alpha Shirt"]);
  assert.equal((await api.get(`${S("alpha-shop")}/products?inStock=1`)).data.total, 2);
  assert.equal((await api.get(`${S("alpha-shop")}/products?q=coat`)).data.items[0].name, "Pricey Coat");
  assert.equal((await api.get(`${S("alpha-shop")}/products?minPrice=900&maxPrice=100`)).status, 400);
  const page = (await api.get(`${S("alpha-shop")}/products?pageSize=2&page=2&sort=name`)).data;
  assert.equal(page.items.length, 1);
  const detail = (await api.get(`${S("alpha-shop")}/products/${p2._id}`)).data;
  assert.equal(detail.variants[0].pricePaise, 500000);
  assert.equal(detail.variants[0].available, 2);
  assert.equal(JSON.stringify(detail).includes("merchantId"), false);
});

test("every API response carries the sandbox marker", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop" });
  for (const path of [S("alpha-shop"), `${S("alpha-shop")}/products`, `${S("alpha-shop")}/cart`, S("plans")]) {
    const r = await api.get(path);
    assert.equal(r.headers.get("x-styllo-sandbox"), "true", path);
  }
  assert.equal((await api.get(S("alpha-shop"))).data.sandboxNotice, "Sandbox — no real payments");
  const co = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id));
  assert.equal(co.data.order.sandbox, true);
  assert.equal(co.data.paymentIntent.provider, "sandbox");
  assert.match(co.data.paymentIntent.intentId, /^pi_sandbox_/);
  const bad = await api.checkout("alpha-shop", await api.cartWith("alpha-shop", A.variant._id), { payment: { provider: "stripe" } });
  assert.equal(bad.status, 400);
  assert.equal(bad.error.code, "provider_unavailable");
});

test("admin order list: status must be a known string, never an operator object", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-q" });
  const base = "/api/storefront/admin/orders";
  for (const qs of ["status[$ne]=x", "status[$regex]=.*", "status=bogus", "status[]=paid"]) assert.equal((await api.get(`${base}?${qs}`, { token: A.m.token })).status, 400, qs);
  assert.equal((await api.get(base, { token: A.m.token })).status, 200);
});
