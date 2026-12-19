/* Direct API helpers for SET-UP and VERIFICATION steps (the journeys themselves go through the UI). */
const crypto = require("node:crypto");
const { getState, demo } = require("./state");

async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${getState().apiUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  return { status: res.status, ok: res.ok, json, data: json && json.data };
}

async function login(email, password = demo.password()) {
  const r = await call("POST", "/api/auth/login", { body: { email, password } });
  if (!r.ok) throw new Error(`login failed for ${email}: ${r.status} ${r.json && r.json.error && r.json.error.message}`);
  return r.data; // { token, user }
}

const unique = (prefix) => `${prefix}-${crypto.randomBytes(3).toString("hex")}`;

/** Owner creates a staff account (merchant_staff). Returns its credentials. */
async function createStaff(ownerToken, label = "staff") {
  const email = `${unique(label)}@e2e.styllo.test`;
  const password = `E2e-${crypto.randomBytes(6).toString("hex")}!`;
  const r = await call("POST", "/api/merchant/staff", { token: ownerToken, body: { name: `E2E ${label}`, email, password } });
  if (!r.ok) throw new Error(`createStaff failed: ${r.status} ${JSON.stringify(r.json)}`);
  return { email, password };
}

/** A fresh shopper account so journeys never share a wardrobe / reservations with each other. */
async function registerCustomer(label = "shopper") {
  const email = `${unique(label)}@e2e.styllo.test`;
  const password = `E2e-${crypto.randomBytes(6).toString("hex")}!`;
  const r = await call("POST", "/api/auth/register", { body: { name: `E2E ${label}`, email, password, role: "customer" } });
  if (!r.ok) throw new Error(`register failed: ${r.status} ${JSON.stringify(r.json)}`);
  return { email, password, ...r.data };
}

/** Pick an in-stock demo product of a given merchant name fragment, returning ids for a reservation. */
async function pickStockedVariant(nameFragment) {
  const list = await call("GET", "/api/marketplace/products?limit=100");
  const items = (list.data && (list.data.items || list.data.products)) || list.data || [];
  for (const p of items) {
    const id = p.productId || p.id || p._id;
    if (nameFragment && !String(p.merchantName || "").includes(nameFragment)) continue;
    const d = await call("GET", `/api/marketplace/products/${id}`);
    const prod = d.data && (d.data.product || d.data);
    if (!prod || !prod.variants) continue;
    for (const v of prod.variants) {
      for (const s of v.stores || []) {
        if (s.available >= 2) return { productId: id, productName: prod.name, variantId: v._id || v.id, storeId: s.storeId, storeName: s.storeName };
      }
    }
  }
  throw new Error(`no stocked variant found for ${nameFragment || "any merchant"}`);
}

async function createReservation(customerToken, pick, qty = 1) {
  const r = await call("POST", "/api/marketplace/reservations", {
    token: customerToken,
    body: { variantId: pick.variantId, storeId: pick.storeId, qty, idempotencyKey: unique("e2e-res") },
  });
  if (!r.ok) throw new Error(`reservation failed: ${r.status} ${JSON.stringify(r.json)}`);
  return r.data.reservation || r.data;
}

module.exports = { call, login, createStaff, registerCustomer, pickStockedVariant, createReservation, unique };
