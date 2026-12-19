const crypto = require("crypto");
const { E } = require("../commerce/errors");
const { str, isPlainObject } = require("../commerce/validate");
const { isId } = require("../commerce/util");

const SESSION_RE = /^ts_[A-Za-z0-9_-]{20,64}$/;
const EXTERNAL_ID_RE = /^[\w.:-]{1,64}$/;
const newSessionId = () => "ts_" + crypto.randomBytes(24).toString("base64url");

/**
 * First usable product image. Merchant http(s) URLs pass through; an embedded data: image is never
 * copied into the session (no bytes), but is referenced by this app's own image route, which serves
 * published products only. Mirror fetches it from there for its product-photo preload.
 */
const firstImage = (p) => {
  const images = Array.isArray(p.images) ? p.images : [];
  for (let i = 0; i < images.length; i += 1) {
    const img = images[i];
    if (typeof img !== "string" || !img) continue;
    if (!img.startsWith("data:")) return img;
    if (/^data:image\/(?:jpeg|png|webp);base64,/.test(img) && isId(p._id)) return `/api/marketplace/products/${p._id}/image/${i}`;
  }
  return undefined;
};

async function resolveProduct(ctx, merchantId, body) {
  const productId = str(body.productId, { name: "productId", max: 64, required: true });
  const variantId = str(body.variantId, { name: "variantId", max: 64 });

  let product = null;
  let variant = null;
  if (isId(productId)) {
    product = await ctx.repo.getProduct(productId);
  } else {
    // Not a Styllo id: treat it as one of the merchant's SKUs.
    const bySku = await ctx.repo.getVariantBySku(merchantId, productId.toUpperCase());
    if (bySku) {
      variant = bySku;
      product = await ctx.repo.getProduct(bySku.productId);
    }
  }
  if (product) {
    if (product.merchantId !== String(merchantId) || product.status !== "published") throw E.notFound("Product");
    if (variantId) {
      if (!isId(variantId)) throw E.notFound("Variant");
      variant = await ctx.repo.getVariant(variantId);
      if (!variant || variant.productId !== product._id || variant.merchantId !== String(merchantId)) throw E.notFound("Variant");
    }
    return {
      productId: product._id,
      variantId: variant ? variant._id : undefined,
      name: product.name,
      brand: product.brand || "",
      category: product.category || "",
      color: (variant && variant.color) || (product.colors && product.colors[0]) || "",
      size: (variant && variant.size) || "",
      image: firstImage(product),
      source: "catalog",
    };
  }

  // Storefronts that are not synced (or demos) can pass their own product description.
  const ext = body.product;
  if (!isPlainObject(ext) || !EXTERNAL_ID_RE.test(productId)) throw E.notFound("Product");
  const image = ext.imageUrl === undefined ? undefined : str(ext.imageUrl, { name: "product.imageUrl", max: 2048 });
  if (image && !/^https?:\/\/\S+$|^\/[^\s/]\S*$/.test(image)) throw E.badRequest("product.imageUrl must be an http(s) URL.");
  return {
    productId,
    variantId: variantId && EXTERNAL_ID_RE.test(variantId) ? variantId : undefined,
    name: str(ext.name, { name: "product.name", max: 120, required: true }),
    brand: str(ext.brand, { name: "product.brand", max: 80 }) ?? "",
    category: str(ext.category, { name: "product.category", max: 40, lower: true }) ?? "",
    color: str(ext.color, { name: "product.color", max: 30, lower: true }) ?? "",
    size: "",
    image,
    source: "external",
  };
}

/** Generations a single try-on session may start (each one is a paid, credit-held render). DEVELOPER_TRYON_MAX_GENERATIONS, default 3. */
const defaultMaxGenerations = () => {
  const n = Number.parseInt(process.env.DEVELOPER_TRYON_MAX_GENERATIONS, 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 1000) : 3;
};

function createTryOnService({ ctx, store, now = () => Date.now(), ttlSec = () => 900, appUrl = () => "", maxGenerations = defaultMaxGenerations }) {
  // Fallback counter when the store has no atomic claimSessionUse(): single-threaded check-and-increment, per process.
  const uses = new Map(); // sessionId -> { n, exp }
  return {
    /** Create a short-lived session carrying product context only. No customer images pass through here. */
    async create({ merchantId, keyId, origin, body }) {
      if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
      const context = await resolveProduct(ctx, merchantId, body);
      const ttl = ttlSec();
      const sessionId = newSessionId();
      const expiresAt = new Date(now() + ttl * 1000);
      await store.insertSession({ sessionId, merchantId: String(merchantId), keyId: String(keyId), origin: origin || "", context, expiresAt });
      const mirrorPath = `/mirror?session=${encodeURIComponent(sessionId)}`;
      const base = appUrl();
      return {
        sessionId,
        expiresAt: expiresAt.toISOString(),
        expiresInSec: ttl,
        mirrorPath,
        mirrorUrl: base ? base.replace(/\/+$/, "") + mirrorPath : undefined,
        product: context,
        // Surfaced for webhooks; never includes the session id itself.
        _event: { productId: context.productId, variantId: context.variantId, source: context.source, origin: origin || null, expiresAt: expiresAt.toISOString() },
      };
    },

    /**
     * Atomically reserve one generation on a session. Returns false when the session already used its allowance.
     * Call BEFORE any provider call; pair with releaseGeneration() when the generation never ran or definitively failed.
     * A persistent store may provide claimSessionUse(sessionId, max) / releaseSessionUse(sessionId) (one conditional
     * findOneAndUpdate with $inc on a "uses" field); otherwise a per-process counter is used.
     */
    async claimGeneration(sessionId, { expiresAt } = {}) {
      const max = maxGenerations();
      if (typeof store.claimSessionUse === "function") return Boolean(await store.claimSessionUse(sessionId, max));
      const t = now();
      if (uses.size > 2000) for (const [k, v] of uses) if (v.exp <= t) uses.delete(k);
      let u = uses.get(sessionId);
      if (!u) {
        u = { n: 0, exp: expiresAt ? new Date(expiresAt).getTime() : t + 3600_000 };
        uses.set(sessionId, u);
      }
      if (u.n >= max) return false;
      u.n += 1;
      return true;
    },

    async releaseGeneration(sessionId) {
      if (typeof store.releaseSessionUse === "function") return store.releaseSessionUse(sessionId);
      const u = uses.get(sessionId);
      if (u && u.n > 0) u.n -= 1;
    },

    /** Public read of a session by its unguessable id (the capability). Product context only. */
    async context(sessionId) {
      if (typeof sessionId !== "string" || !SESSION_RE.test(sessionId)) throw E.notFound("Session");
      const s = await store.getSession(sessionId);
      if (!s) throw E.notFound("Session");
      if (new Date(s.expiresAt).getTime() <= now()) {
        const err = E.unprocessable("session_expired", "This try-on session has expired. Start a new one from the store page.");
        err.status = 410;
        throw err;
      }
      const merchant = await ctx.repo.getMerchant(s.merchantId);
      return { sessionId: s.sessionId, expiresAt: new Date(s.expiresAt).toISOString(), merchantName: merchant ? merchant.name : "", product: s.context };
    },
  };
}

module.exports = { createTryOnService, SESSION_RE, firstImage };
