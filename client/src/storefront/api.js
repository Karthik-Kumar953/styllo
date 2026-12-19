import { api, makeIdempotencyKey } from "../platform/apiClient.js";

export { makeIdempotencyKey };

const base = (slug) => `/api/storefront/${encodeURIComponent(slug)}`;
const cartHeaders = (cartId) => (cartId ? { "X-Cart-Id": cartId } : undefined);
const orderHeaders = (token) => ({ "X-Order-Token": token || "" });

/** Public storefront calls. No sign-in is sent: shoppers are guests. */
export const storeApi = {
  config: (slug, signal) => api.get(base(slug), { auth: false, signal }),
  products: (slug, query, signal) => api.get(`${base(slug)}/products`, { auth: false, query, signal }),
  product: (slug, id, signal) => api.get(`${base(slug)}/products/${encodeURIComponent(id)}`, { auth: false, signal }),
  cart: (slug, cartId, signal) => api.get(`${base(slug)}/cart`, { auth: false, headers: cartHeaders(cartId), signal }),
  addItem: (slug, cartId, variantId, qty) => api.post(`${base(slug)}/cart/items`, { variantId, qty }, { auth: false, headers: cartHeaders(cartId) }),
  setQty: (slug, cartId, variantId, qty) => api.patch(`${base(slug)}/cart/items/${encodeURIComponent(variantId)}`, { qty }, { auth: false, headers: cartHeaders(cartId) }),
  removeItem: (slug, cartId, variantId) => api.delete(`${base(slug)}/cart/items/${encodeURIComponent(variantId)}`, { auth: false, headers: cartHeaders(cartId) }),
  checkout: (slug, cartId, body) => api.post(`${base(slug)}/checkout`, body, { auth: false, headers: cartHeaders(cartId) }),
  order: (slug, id, token, signal) => api.get(`${base(slug)}/orders/${encodeURIComponent(id)}`, { auth: false, headers: orderHeaders(token), signal }),
  pay: (slug, id, token, card) => api.post(`${base(slug)}/orders/${encodeURIComponent(id)}/pay`, { card }, { auth: false, headers: orderHeaders(token) }),
  cancel: (slug, id, token) => api.post(`${base(slug)}/orders/${encodeURIComponent(id)}/cancel`, {}, { auth: false, headers: orderHeaders(token) }),
  invoice: (slug, id, token) => api.requestText(`${base(slug)}/orders/${encodeURIComponent(id)}/invoice`, { auth: false, headers: orderHeaders(token) }),
};

/** Merchant calls (signed-in, own tenant only). */
export const adminApi = {
  storefront: (signal) => api.get("/api/storefront/admin/storefront", { signal }),
  create: (body) => api.post("/api/storefront/admin/storefront", body),
  update: (body) => api.put("/api/storefront/admin/storefront", body),
  domain: (signal) => api.get("/api/storefront/admin/domain", { signal }),
  setDomain: (domain) => api.put("/api/storefront/admin/domain", { domain }),
  clearDomain: () => api.delete("/api/storefront/admin/domain"),
  orders: (query, signal) => api.get("/api/storefront/admin/orders", { query, signal }),
  setStatus: (id, body) => api.patch(`/api/storefront/admin/orders/${encodeURIComponent(id)}/status`, body),
  refund: (id, body) => api.post(`/api/storefront/admin/orders/${encodeURIComponent(id)}/refund`, body),
  invoice: (id) => api.requestText(`/api/storefront/admin/orders/${encodeURIComponent(id)}/invoice`),
  plan: (signal) => api.get("/api/storefront/admin/plan", { signal }),
  setPlan: (plan) => api.put("/api/storefront/admin/plan", { plan }),
  usage: (signal) => api.get("/api/storefront/admin/usage", { signal }),
  topUp: (credits) => api.post("/api/storefront/admin/credits/topup", { credits, idempotencyKey: makeIdempotencyKey("topup") }),
};

/** Open invoice HTML in a new tab without putting a token in a URL. */
export function openHtmlInNewTab(html) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const w = window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return Boolean(w);
}
