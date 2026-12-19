const crypto = require("crypto");
const { E, ApiError } = require("../commerce/errors");
const { isId, availableOf } = require("../commerce/util");
const { isPlainObject, oneOf, str } = require("../commerce/validate");
const { publicImages } = require("../commerce/marketplaceService");
const C = require("./constants");

const TICKET_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const HANDOFF_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const SKU_RE = /^[A-Z0-9][A-Z0-9._\-/]{0,39}$/;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const newHandoffToken = () => crypto.randomBytes(32).toString("base64url");

function newTicket() {
  const bytes = crypto.randomBytes(4);
  return Array.from(bytes, (b) => TICKET_ALPHABET[b % TICKET_ALPHABET.length]).join("");
}

/* ------------------------------------------------------------------ */
/* kiosk devices                                                       */
/* ------------------------------------------------------------------ */

async function startKiosk(deps, { merchantId, userId, storeId, label }) {
  const { ctx, kstore, tokens } = deps;
  if (!isId(storeId)) throw E.badRequest("storeId is required.");
  const store = await ctx.repo.getStore(storeId);
  if (!store || store.merchantId !== String(merchantId) || store.active === false) throw E.notFound("Store");
  const now = ctx.now();
  const active = await kstore.listKiosks({ merchantId, now, activeOnly: true });
  if (active.length >= C.MAX_ACTIVE_KIOSKS_PER_MERCHANT) {
    throw E.conflict("kiosk_limit", `At most ${C.MAX_ACTIVE_KIOSKS_PER_MERCHANT} kiosks can be active at once. End one first.`);
  }
  const cleanLabel = str(label, { name: "label", max: 60 }) || "";
  const expiresAt = new Date(now.getTime() + C.KIOSK_TTL_SECONDS * 1000);
  const kiosk = await kstore.createKiosk({ merchantId: String(merchantId), storeId: store._id, startedBy: String(userId), label: cleanLabel, createdAt: now, expiresAt });
  const { token } = tokens.issue({ kioskId: kiosk._id, merchantId, storeId: store._id, ttlSeconds: C.KIOSK_TTL_SECONDS });
  return { kiosk: kioskView(kiosk, store), token, expiresAt };
}

const kioskView = (k, store) => ({
  _id: k._id,
  storeId: k.storeId,
  storeName: store ? store.name : undefined,
  label: k.label || "",
  createdAt: k.createdAt,
  expiresAt: k.expiresAt,
  endedAt: k.endedAt || null,
  pinLocked: Boolean(k.pinLockedAt),
});

async function listKiosks(deps, merchantId) {
  const { ctx, kstore } = deps;
  const list = await kstore.listKiosks({ merchantId, now: ctx.now(), activeOnly: true });
  const stores = new Map((await ctx.repo.listStores({ merchantId })).map((s) => [s._id, s]));
  return list.map((k) => kioskView(k, stores.get(k.storeId)));
}

async function endKioskByStaff(deps, merchantId, kioskId) {
  const { ctx, kstore } = deps;
  if (!isId(kioskId)) throw E.notFound("Kiosk");
  const now = ctx.now();
  const k = await kstore.endKiosk(kioskId, { merchantId, at: now });
  if (!k) throw E.notFound("Kiosk");
  await kstore.revokeHandoffsForKiosk(kioskId, now);
  return { ended: true };
}

/**
 * Verify a kiosk bearer token and re-check live state: the device must not be
 * ended or expired, its store and merchant must still be active and the staff
 * member who started it must still be active. Returns the kiosk scope.
 */
async function authenticateKiosk(deps, token) {
  const { ctx, kstore, tokens } = deps;
  const fail = () => E.unauthorized("This kiosk session is invalid or has ended. Ask staff to start it again.", "invalid_kiosk_token");
  const claims = tokens.verify(token);
  if (!claims || !isId(claims.sub)) throw fail();
  const kiosk = await kstore.getKiosk(claims.sub);
  const now = ctx.now();
  if (!kiosk || kiosk.endedAt || kiosk.expiresAt <= now) throw fail();
  if (kiosk.merchantId !== claims.merchantId || kiosk.storeId !== claims.storeId) throw fail();
  const [store, merchant, starter] = await Promise.all([ctx.repo.getStore(kiosk.storeId), ctx.repo.getMerchant(kiosk.merchantId), ctx.repo.getUserById(kiosk.startedBy)]);
  if (!store || store.active === false || store.merchantId !== kiosk.merchantId) throw fail();
  if (!merchant || merchant.active === false) throw fail();
  if (!starter || starter.active === false) throw fail();
  return { kioskId: kiosk._id, merchantId: kiosk.merchantId, storeId: kiosk.storeId, storeName: store.name, merchantName: merchant.name, expiresAt: kiosk.expiresAt, label: kiosk.label || "" };
}

function contextView(k) {
  return { kioskId: k.kioskId, storeId: k.storeId, storeName: k.storeName, merchantName: k.merchantName, label: k.label, expiresAt: k.expiresAt };
}

/* ------------------------------------------------------------------ */
/* catalog (published products stocked at THIS store only)             */
/* ------------------------------------------------------------------ */

async function loadStoreEntries(ctx, k, { q, category, ids } = {}) {
  const { items: products } = await ctx.repo.findProducts(
    { merchantId: k.merchantId, status: "published", q: q || undefined, category: category || undefined, ids },
    { limit: 500 },
  );
  if (!products.length) return [];
  const variants = await ctx.repo.listVariants({ merchantId: k.merchantId, productIds: products.map((p) => p._id) });
  const rows = await ctx.repo.listInventory({ merchantId: k.merchantId, storeId: k.storeId, variantIds: variants.map((v) => v._id) });
  const rowByVariant = new Map(rows.map((r) => [r.variantId, r]));
  const byProduct = new Map();
  for (const v of variants) {
    const row = rowByVariant.get(v._id);
    if (!row) continue; // not carried at this store
    (byProduct.get(v.productId) || byProduct.set(v.productId, []).get(v.productId)).push({ v, available: availableOf(row) });
  }
  const entries = [];
  for (const p of products) {
    const list = byProduct.get(p._id);
    if (list && list.length) entries.push({ p, list });
  }
  return entries;
}

function productView({ p, list }, storeId) {
  const variants = list.map(({ v, available }) => ({
    variantId: v._id,
    sku: v.sku,
    size: v.size || "",
    color: v.color || "",
    price: v.price / 100,
    currency: "INR",
    available,
    inStock: available > 0,
  }));
  const priced = variants.filter((v) => v.inStock);
  const basis = priced.length ? priced : variants;
  const images = publicImages(p);
  return {
    productId: p._id,
    name: p.name,
    brand: p.brand || "",
    category: p.category || "",
    colors: p.colors || [],
    pattern: p.pattern || "",
    fabric: p.fabric || "",
    description: (p.description || "").slice(0, 400),
    images,
    image: images[0] || null,
    demo: Boolean(p.demo),
    storeId,
    inStock: priced.length > 0,
    priceFrom: Math.min(...basis.map((v) => v.price)),
    currency: "INR",
    variants,
  };
}

async function catalog(ctx, k, query) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const pageSize = Math.min(50, Math.max(1, Number.parseInt(query.pageSize, 10) || 24));
  let ids;
  if (query.ids !== undefined) {
    ids = String(query.ids).split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length > C.MAX_SHORTLIST || !ids.every(isId)) throw E.badRequest(`ids must be up to ${C.MAX_SHORTLIST} product ids.`);
    if (!ids.length) return { items: [], page: 1, pageSize, total: 0 };
  }
  const entries = await loadStoreEntries(ctx, k, {
    q: query.q ? String(query.q).slice(0, 80) : undefined,
    category: query.category ? String(query.category).slice(0, 40) : undefined,
    ids,
  });
  // Browsing lists what can be tried or bought now; a shortlist refresh (ids) also shows items that sold out.
  const shown = (ids ? entries : entries.filter((e) => e.list.some((x) => x.available > 0))).map((e) => productView(e, k.storeId));
  const categories = ids ? undefined : [...new Set(shown.map((p) => p.category).filter(Boolean))].sort();
  const items = shown.slice((page - 1) * pageSize, page * pageSize);
  return { items, page, pageSize, total: shown.length, ...(categories ? { categories } : {}) };
}

/** What a scanned QR / barcode / typed SKU means: a product URL or a SKU. */
function parseCode(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text || text.length > 600) throw E.badRequest("A code is required.");
  if (/^https?:\/\//i.test(text)) {
    let url;
    try {
      url = new URL(text);
    } catch {
      throw E.badRequest("That code is not recognised.");
    }
    const m = /\/product\/([a-f0-9]{24})(?:\/|$)/.exec(url.pathname);
    if (!m) throw E.badRequest("That code is not a Styllo product.");
    const variant = url.searchParams.get("variant");
    return { kind: "product", productId: m[1], variantId: isId(variant) ? variant : undefined };
  }
  const sku = text.toUpperCase();
  if (!SKU_RE.test(sku)) throw E.badRequest("That code is not recognised.");
  return { kind: "sku", sku };
}

async function lookup(ctx, k, code) {
  const parsed = parseCode(code);
  let productId = parsed.productId;
  let variantId = parsed.variantId;
  if (parsed.kind === "sku") {
    const v = await ctx.repo.getVariantBySku(k.merchantId, parsed.sku);
    if (!v) throw E.notFound("Item");
    productId = v.productId;
    variantId = v._id;
  }
  const entries = await loadStoreEntries(ctx, k, { ids: [productId] });
  if (!entries.length) throw E.notFound("Item at this store");
  const product = productView(entries[0], k.storeId);
  const matchedVariantId = product.variants.some((v) => v.variantId === variantId) ? variantId : null;
  return { product, matchedVariantId };
}

/* ------------------------------------------------------------------ */
/* trial-room requests                                                 */
/* ------------------------------------------------------------------ */

/** Staff and shopper view. There is no customer data of any kind on a request. */
function trialView(t) {
  return {
    _id: t._id,
    ticket: t.ticket,
    status: t.status,
    productId: t.productId,
    productName: t.productName,
    variantId: t.variantId,
    sku: t.sku,
    size: t.size || "",
    color: t.color || "",
    storeId: t.storeId,
    note: t.note || "",
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

async function createTrial(deps, k, body) {
  const { ctx, kstore } = deps;
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  if (!isId(body.productId) || !isId(body.variantId)) throw E.badRequest("productId and variantId are required.");
  const product = await ctx.repo.getProduct(body.productId);
  if (!product || product.status !== "published" || product.merchantId !== k.merchantId) throw E.notFound("Product");
  const variant = await ctx.repo.getVariant(body.variantId);
  if (!variant || variant.productId !== product._id || variant.merchantId !== k.merchantId) throw E.notFound("Size");
  const row = await ctx.repo.getInventoryRow(variant._id, k.storeId);
  if (!row) throw E.notFound("Size at this store");
  if (availableOf(row) < 1) throw E.conflict("unavailable", "That size is not available at this store right now.");

  const existing = await kstore.findActiveTrial({ kioskId: k.kioskId, variantId: variant._id });
  if (existing) return { request: trialView(existing), duplicate: true };
  if ((await kstore.countActiveTrials({ kioskId: k.kioskId })) >= C.MAX_ACTIVE_TRIALS_PER_KIOSK) {
    throw E.conflict("trial_limit", `You can have at most ${C.MAX_ACTIVE_TRIALS_PER_KIOSK} open requests. Cancel one or ask staff.`);
  }
  let ticket = newTicket();
  for (let i = 0; i < 5 && (await kstore.ticketInUse({ storeId: k.storeId, ticket })); i += 1) ticket = newTicket();
  const now = ctx.now();
  const t = await kstore.createTrial({
    kioskId: k.kioskId,
    merchantId: k.merchantId,
    storeId: k.storeId,
    productId: product._id,
    variantId: variant._id,
    productName: product.name,
    sku: variant.sku,
    size: variant.size || "",
    color: variant.color || "",
    ticket,
    status: "pending",
    note: "",
    createdAt: now,
    updatedAt: now,
  });
  return { request: trialView(t), duplicate: false };
}

async function listShopperTrials(ctx, kstore, k) {
  const since = new Date(ctx.now().getTime() - C.TRIAL_LIST_WINDOW_MS);
  return (await kstore.listTrials({ kioskId: k.kioskId, since, limit: 50 })).map(trialView);
}

async function cancelByShopper(deps, k, id) {
  const { ctx, kstore } = deps;
  const t = isId(id) ? await kstore.getTrial(id) : null;
  if (!t || t.kioskId !== k.kioskId) throw E.notFound("Request");
  const updated = await kstore.transitionTrial(id, Object.keys(C.SHOPPER_TRANSITIONS), { status: "cancelled", cancelledBy: "shopper", updatedAt: ctx.now() });
  if (!updated) throw E.conflict("invalid_transition", `A ${t.status} request can no longer be cancelled here.`);
  return trialView(updated);
}

const STATUS_ORDER = { pending: 0, ready: 1, unavailable: 2, collected: 3, cancelled: 4 };

async function listStaffTrials(ctx, kstore, merchantId, query) {
  let statuses;
  if (query.status !== undefined && query.status !== "") {
    statuses = String(query.status).split(",").map((s) => s.trim()).filter(Boolean);
    if (!statuses.length || !statuses.every((s) => C.TRIAL_STATUSES.includes(s))) throw E.badRequest(`status must be a comma list of: ${C.TRIAL_STATUSES.join(", ")}.`);
  }
  if (query.storeId !== undefined && query.storeId !== "" && !isId(query.storeId)) throw E.badRequest("storeId is invalid.");
  const since = new Date(ctx.now().getTime() - C.TRIAL_LIST_WINDOW_MS);
  const rows = await kstore.listTrials({ merchantId, storeId: query.storeId || undefined, statuses, since, limit: 300 });
  const stores = new Map((await ctx.repo.listStores({ merchantId })).map((s) => [s._id, s.name]));
  return rows
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.createdAt - b.createdAt)
    .map((t) => ({ ...trialView(t), storeName: stores.get(t.storeId) || "" }));
}

async function updateTrialByStaff(ctx, kstore, merchantId, userId, id, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const to = oneOf(body.status, C.TRIAL_STATUSES.filter((s) => s !== "pending"), { name: "status", required: true });
  const note = str(body.note, { name: "note", max: 120 });
  const t = isId(id) ? await kstore.getTrial(id) : null;
  if (!t || t.merchantId !== String(merchantId)) throw E.notFound("Request");
  const from = Object.keys(C.STAFF_TRANSITIONS).filter((s) => C.STAFF_TRANSITIONS[s].includes(to));
  const patch = { status: to, updatedBy: String(userId), updatedAt: ctx.now() };
  if (note !== undefined) patch.note = note;
  if (to === "cancelled") patch.cancelledBy = "staff";
  const updated = await kstore.transitionTrial(id, from, patch);
  if (!updated) throw E.conflict("invalid_transition", `A ${t.status} request cannot be marked ${to}.`);
  return trialView(updated);
}

/* ------------------------------------------------------------------ */
/* single-use mobile handoff                                           */
/* ------------------------------------------------------------------ */

async function createHandoff(deps, k, body) {
  const { ctx, kstore } = deps;
  if (!isPlainObject(body) || !Array.isArray(body.items)) throw E.badRequest("items must be an array.");
  if (!body.items.length) throw E.badRequest("Add at least one item to share.");
  if (body.items.length > C.MAX_SHORTLIST) throw E.badRequest(`You can share at most ${C.MAX_SHORTLIST} items.`);
  const items = [];
  const seen = new Set();
  for (const raw of body.items) {
    if (!isPlainObject(raw) || !isId(raw.productId)) throw E.badRequest("Each item needs a productId.");
    if (raw.variantId !== undefined && raw.variantId !== null && !isId(raw.variantId)) throw E.badRequest("variantId is invalid.");
    if (seen.has(raw.productId)) continue;
    seen.add(raw.productId);
    const product = await ctx.repo.getProduct(raw.productId);
    if (!product || product.status !== "published" || product.merchantId !== k.merchantId) throw E.notFound("Product");
    let variantId;
    if (raw.variantId) {
      const v = await ctx.repo.getVariant(raw.variantId);
      if (!v || v.productId !== product._id) throw E.notFound("Size");
      variantId = v._id;
    }
    items.push(variantId ? { productId: product._id, variantId } : { productId: product._id });
  }
  const now = ctx.now();
  await kstore.revokeHandoffsForKiosk(k.kioskId, now); // one live code per kiosk
  const token = newHandoffToken();
  const expiresAt = new Date(now.getTime() + C.HANDOFF_TTL_MS);
  await kstore.createHandoff({ tokenHash: hashToken(token), kioskId: k.kioskId, merchantId: k.merchantId, storeId: k.storeId, items, createdAt: now, expiresAt });
  return {
    token,
    path: `/kiosk/handoff/${token}`,
    expiresAt,
    ttlSeconds: C.HANDOFF_TTL_MS / 1000,
    itemCount: items.length,
    scope: { shares: ["product ids", "size (variant) ids", "the store name"], doesNotShare: ["photos", "session ids", "personal details"] },
  };
}

/** Public. One valid redemption per token; unknown, used, revoked and expired all look the same. */
async function redeemHandoff(ctx, kstore, token) {
  const gone = () => new ApiError(410, "handoff_invalid", "This link has expired or was already used. Ask the kiosk for a new code.");
  if (typeof token !== "string" || !HANDOFF_TOKEN_RE.test(token)) throw gone();
  const now = ctx.now();
  const h = await kstore.redeemHandoff(hashToken(token), now);
  if (!h) throw gone();
  const store = await ctx.repo.getStore(h.storeId);
  return { items: h.items.map((i) => ({ productId: i.productId, ...(i.variantId ? { variantId: i.variantId } : {}) })), storeId: h.storeId, storeName: store ? store.name : "" };
}

/* ------------------------------------------------------------------ */
/* analytics events (real taps only)                                   */
/* ------------------------------------------------------------------ */

async function recordEvent(ctx, k, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const type = oneOf(body.type, ["try_on", "shortlist"], { name: "type", required: true });
  if (!isId(body.productId)) throw E.badRequest("productId is required.");
  const p = await ctx.repo.getProduct(body.productId);
  if (!p || p.status !== "published" || p.merchantId !== k.merchantId) throw E.notFound("Product");
  await ctx.repo.insertEvent({ type, merchantId: k.merchantId, productId: p._id, storeId: k.storeId, createdAt: ctx.now() });
  return { recorded: true };
}

module.exports = {
  startKiosk,
  listKiosks,
  endKioskByStaff,
  authenticateKiosk,
  contextView,
  catalog,
  lookup,
  parseCode,
  createTrial,
  listShopperTrials,
  cancelByShopper,
  listStaffTrials,
  updateTrialByStaff,
  createHandoff,
  redeemHandoff,
  recordEvent,
  hashToken,
  trialView,
};
