const crypto = require("crypto");
const { E } = require("../commerce/errors");
const { int, isPlainObject } = require("../commerce/validate");
const { isId, DAY_MS } = require("../commerce/util");
const { publicImages } = require("../commerce/marketplaceService");
const { getStore } = require("./store");
const { stockByVariant, bestAvailable } = require("./catalog");
const { priceCart } = require("./pricing");

const CART_ID_RE = /^[A-Za-z0-9_-]{32}$/;
const MAX_LINES = 30;
const MAX_QTY = 10;
const CART_TTL_DAYS = 30;
const MAX_ATTEMPTS = 5;

const newCartId = () => crypto.randomBytes(24).toString("base64url");
const isCartId = (v) => typeof v === "string" && CART_ID_RE.test(v);

async function loadCart(ctx, config, cartId) {
  if (!isCartId(cartId)) return null;
  const cart = await getStore(ctx).get("carts", cartId);
  // A cart is bound to the tenant that created it; another tenant sees nothing.
  if (!cart || cart.merchantId !== config.merchantId) return null;
  if (cart.expiresAt && new Date(cart.expiresAt) <= ctx.now()) return null;
  return cart;
}

/**
 * Join cart lines with live commerce records and recompute every price.
 * Nothing the client ever sent about prices is stored, so there is nothing to trust.
 */
async function resolveEntries(ctx, config, lines) {
  const variantIds = lines.map((l) => l.variantId);
  const variants = variantIds.length ? await ctx.repo.listVariants({ ids: variantIds }) : [];
  const vById = new Map(variants.map((v) => [v._id, v]));
  const productIds = [...new Set(variants.map((v) => v.productId))];
  const { items: products } = productIds.length ? await ctx.repo.findProducts({ ids: productIds, merchantId: config.merchantId, status: "published" }, { limit: 200 }) : { items: [] };
  const pById = new Map(products.map((p) => [p._id, p]));
  const stock = await stockByVariant(ctx, config.merchantId, variants.filter((v) => v.merchantId === config.merchantId).map((v) => v._id));
  return lines.map((l) => {
    const variant = vById.get(l.variantId);
    const product = variant ? pById.get(variant.productId) : null;
    const valid = Boolean(variant && product && variant.merchantId === config.merchantId && product.merchantId === config.merchantId);
    return { variantId: l.variantId, qty: l.qty, variant: valid ? variant : null, product: valid ? product : null, stock: valid ? stock.get(variant._id) || [] : [] };
  });
}

async function cartView(ctx, config, cart) {
  if (!cart) {
    const empty = priceCart([], config);
    return { cartId: null, ...empty, lines: [], itemCount: 0, canCheckout: false, issues: [], sandbox: true };
  }
  const entries = await resolveEntries(ctx, config, cart.lines);
  const usable = entries.filter((e) => e.variant);
  const priced = priceCart(usable.map((e) => ({ variantId: e.variantId, qty: e.qty, variant: e.variant, product: e.product })), config);
  const issues = [];
  const lines = entries.map((e) => {
    if (!e.variant) {
      issues.push({ variantId: e.variantId, code: "unavailable", message: "This item is no longer available." });
      return { variantId: e.variantId, qty: e.qty, unavailable: true, name: "Unavailable item", linePaise: 0, unitPricePaise: 0 };
    }
    const p = priced.lines.find((l) => l.variantId === e.variantId);
    const available = bestAvailable(e.stock);
    const short = e.qty > available;
    if (short) issues.push({ variantId: e.variantId, code: "insufficient_stock", message: available ? `Only ${available} left.` : "Out of stock.", available });
    return { ...p, image: publicImages(e.product)[0] || null, available: Math.min(available, MAX_QTY), insufficientStock: short, unavailable: false };
  });
  return {
    cartId: cart._id,
    ...priced,
    lines,
    itemCount: lines.reduce((s, l) => s + (l.unavailable ? 0 : l.qty), 0),
    canCheckout: lines.length > 0 && issues.length === 0,
    issues,
    updatedAt: cart.updatedAt,
    sandbox: true,
  };
}

/** Read-modify-write with a version check so concurrent edits never lose an update. */
async function mutate(ctx, config, cartId, fn) {
  const store = getStore(ctx);
  for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
    let cart = await loadCart(ctx, config, cartId);
    if (!cart) {
      const now = ctx.now();
      cart = await store.insert("carts", { _id: newCartId(), merchantId: config.merchantId, slug: config.slug, lines: [], version: 0, expiresAt: new Date(now.getTime() + CART_TTL_DAYS * DAY_MS) });
    }
    const lines = await fn(cart.lines.map((l) => ({ ...l })));
    const saved = await store.update("carts", { _id: cart._id, version: cart.version }, { set: { lines, expiresAt: new Date(ctx.now().getTime() + CART_TTL_DAYS * DAY_MS) }, inc: { version: 1 } });
    if (saved) return saved;
  }
  throw E.conflict("cart_busy", "Your cart changed in another tab. Try again.");
}

async function assertSellable(ctx, config, variantId, qty) {
  const variant = isId(variantId) ? await ctx.repo.getVariant(variantId) : null;
  const product = variant ? await ctx.repo.getProduct(variant.productId) : null;
  if (!variant || !product || product.status !== "published" || variant.merchantId !== config.merchantId || product.merchantId !== config.merchantId) throw E.notFound("Product");
  const stock = (await stockByVariant(ctx, config.merchantId, [variant._id])).get(variant._id);
  if (qty > bestAvailable(stock)) throw E.conflict("insufficient_stock", bestAvailable(stock) ? `Only ${bestAvailable(stock)} left in stock.` : "This item is out of stock.", { available: bestAvailable(stock) });
}

function parseQty(v, { min = 1 } = {}) {
  return int(v === undefined ? 1 : v, { name: "qty", min, max: MAX_QTY, required: true });
}

async function addItem(ctx, config, cartId, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const qty = parseQty(body.qty);
  const variantId = body.variantId;
  if (!isId(variantId)) throw E.badRequest("variantId is required.");
  // body.price (or anything else the client sends) is ignored on purpose.
  let nextQty = qty;
  const saved = await mutate(ctx, config, cartId, async (lines) => {
    const line = lines.find((l) => l.variantId === variantId);
    nextQty = Math.min(MAX_QTY, (line ? line.qty : 0) + qty);
    await assertSellable(ctx, config, variantId, nextQty);
    if (line) line.qty = nextQty;
    else {
      if (lines.length >= MAX_LINES) throw E.conflict("cart_full", `A cart can hold at most ${MAX_LINES} different items.`);
      lines.push({ variantId, qty: nextQty });
    }
    return lines;
  });
  return cartView(ctx, config, saved);
}

async function setQty(ctx, config, cartId, variantId, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const qty = parseQty(body.qty, { min: 0 });
  if (!isId(variantId)) throw E.badRequest("variantId is invalid.");
  if (!(await loadCart(ctx, config, cartId))) throw E.notFound("Cart");
  const saved = await mutate(ctx, config, cartId, async (lines) => {
    const idx = lines.findIndex((l) => l.variantId === variantId);
    if (idx < 0) throw E.notFound("Cart item");
    if (qty === 0) lines.splice(idx, 1);
    else {
      await assertSellable(ctx, config, variantId, qty);
      lines[idx].qty = qty;
    }
    return lines;
  });
  return cartView(ctx, config, saved);
}

const removeItem = (ctx, config, cartId, variantId) => setQty(ctx, config, cartId, variantId, { qty: 0 });

async function getCart(ctx, config, cartId) {
  return cartView(ctx, config, await loadCart(ctx, config, cartId));
}

async function clearCart(ctx, config, cartId) {
  const cart = await loadCart(ctx, config, cartId);
  if (cart) await getStore(ctx).update("carts", { _id: cart._id }, { set: { lines: [] }, inc: { version: 1 } });
}

module.exports = { isCartId, loadCart, resolveEntries, getCart, addItem, setQty, removeItem, clearCart, MAX_QTY };
