const test = require("node:test");
const assert = require("node:assert/strict");
const { startApp, GOOD_CARD } = require("./harness");
const { orderToken, tokenMatches, ORDER_TOKEN_TTL_MS } = require("../orderService");

const S = (slug) => `/api/storefront/${slug}`;
const SECRET = "order-token-secret-".padEnd(40, "x");

test("order token: carries an expiry, is deterministic per order, and is bound to order id, secret and expiry", () => {
  const order = { _id: "o1", createdAt: new Date("2026-01-01T00:00:00Z") };
  const tok = orderToken(SECRET, order._id, order.createdAt);
  assert.equal(tok, orderToken(SECRET, order._id, order.createdAt), "replays get the identical token");
  assert.match(tok, /^[0-9a-z]+\.[A-Za-z0-9_-]{32}$/);
  const t0 = order.createdAt.getTime();
  assert.equal(tokenMatches(SECRET, order, tok, t0 + 1000), true);
  assert.equal(tokenMatches(SECRET, order, tok, t0 + ORDER_TOKEN_TTL_MS - 1000), true);
  assert.equal(tokenMatches(SECRET, order, tok, t0 + ORDER_TOKEN_TTL_MS + 1000), false, "expired after 30 days");
  assert.equal(tokenMatches(SECRET, { ...order, _id: "o2" }, tok, t0), false, "another order");
  assert.equal(tokenMatches("other-secret".padEnd(40, "y"), order, tok, t0), false, "another secret");
  // Extending the expiry without the secret invalidates the MAC.
  const forged = (Number.parseInt(tok.split(".")[0], 36) + 10 * 365 * 86400).toString(36) + "." + tok.split(".")[1];
  assert.equal(tokenMatches(SECRET, order, forged, t0 + ORDER_TOKEN_TTL_MS + 1000), false);
  for (const bad of [undefined, null, "", "abc", tok.split(".")[1], "x.".padEnd(40, "a"), tok + "x", 123]) assert.equal(tokenMatches(SECRET, order, bad, t0), false);
});

test("order token: expires after 30 days over HTTP; JSON endpoints accept the header only, the invoice link may carry ?token=", async (t) => {
  const api = await startApp();
  t.after(() => api.close());
  const A = await api.tenant({ name: "Alpha", slug: "alpha-shop" });
  const cart = await api.cartWith("alpha-shop", A.variant._id, 1);
  const co = await api.checkout("alpha-shop", cart);
  const id = co.data.order._id;
  const token = co.data.orderToken;
  const withHeader = { headers: { "X-Order-Token": token } };

  assert.equal((await api.get(`${S("alpha-shop")}/orders/${id}`, withHeader)).status, 200);
  assert.equal((await api.get(`${S("alpha-shop")}/orders/${id}?token=${encodeURIComponent(token)}`)).status, 404, "no ?token= on JSON endpoints");
  assert.equal((await api.post(`${S("alpha-shop")}/orders/${id}/cancel?token=${encodeURIComponent(token)}`, {})).status, 404);
  assert.equal((await api.post(`${S("alpha-shop")}/orders/${id}/pay?token=${encodeURIComponent(token)}`, { card: GOOD_CARD })).status, 404);

  assert.equal((await api.post(`${S("alpha-shop")}/orders/${id}/pay`, { card: GOOD_CARD }, withHeader)).status, 200);
  const viaQuery = await api.get(`${S("alpha-shop")}/orders/${id}/invoice?token=${encodeURIComponent(token)}`);
  assert.equal(viaQuery.status, 200, "the printable invoice link still works");
  assert.match(viaQuery.headers.get("referrer-policy"), /no-referrer/);
  assert.equal((await api.get(`${S("alpha-shop")}/orders/${id}/invoice?token=nope`)).status, 404);

  // 30 days later the same token is a plain 404 everywhere, including the invoice.
  api.clock.t += ORDER_TOKEN_TTL_MS + 60_000;
  assert.equal((await api.get(`${S("alpha-shop")}/orders/${id}`, withHeader)).status, 404);
  assert.equal((await api.get(`${S("alpha-shop")}/orders/${id}/invoice`, withHeader)).status, 404);
  assert.equal((await api.get(`${S("alpha-shop")}/orders/${id}/invoice?token=${encodeURIComponent(token)}`)).status, 404);
});
