/**
 * Marketplace → Mirror product-photo preload (pure; network and image
 * decoding are injected so every branch is testable with fakes).
 *
 * Safety rules, all enforced here and not in the UI:
 *  - Bytes are fetched ONLY from this app's own product image route for the
 *    SAME product ("/api/marketplace/products/<id>/image/<n>"). Merchant
 *    http(s) image URLs, data: URLs and anything else are never fetched.
 *  - The response must be OK, a JPEG/PNG/WebP content type and <= 700 KB,
 *    and then goes through the same sanitising normaliser as a user file.
 *  - Nothing is sent anywhere by this module. Generating still needs the
 *    shopper's consent and a press of Generate.
 */

export const PRELOAD_MAX_BYTES = 700 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const IMAGE_PATH_RE = /^\/api\/marketplace\/products\/([A-Za-z0-9_-]{1,64})\/image\/(\d)$/;
const PRODUCT_ID_RE = /^[a-f0-9]{24}$/;

/** Short, shopper-facing note for each way a preload can fail. Always falls back to normal capture. */
export const PRELOAD_NOTES = {
  no_image: "This product has no photo to use. Photograph or choose the shirt instead.",
  external_image: "This product's photo can't be used here. Photograph or choose the shirt instead.",
  unavailable: "That product is no longer available. Photograph or choose the shirt instead.",
  expired: "This try-on link has expired.",
  network: "Couldn't load the product photo. Photograph or choose the shirt instead.",
  invalid_image: "The product photo couldn't be used. Photograph or choose the shirt instead.",
  too_large: "The product photo is too large to use. Photograph or choose the shirt instead.",
  unsupported: "This product can't be loaded automatically. Photograph or choose the shirt instead.",
};

export class PreloadError extends Error {
  constructor(code) {
    super(PRELOAD_NOTES[code] || PRELOAD_NOTES.network);
    this.name = "PreloadError";
    this.code = code;
  }
}

/** The image route path for THIS product, or null (external URL, other product, data:, malformed). */
export function matchProductImagePath(productId, image) {
  if (typeof image !== "string" || image.length > 200) return null;
  const m = IMAGE_PATH_RE.exec(image);
  return m && m[1] === productId ? { path: image, index: Number(m[2]) } : null;
}

/**
 * Studio category for a product, only for the four types Mirror treats as a
 * plain single garment. Anything else leaves the studio on its default.
 */
export function studioCategoryFor(category) {
  const key = typeof category === "string" ? category.toLowerCase().replace(/[^a-z]/g, "") : "";
  if (key === "shirt") return "shirt";
  if (key === "tshirt" || key === "tee") return "tshirt";
  if (key === "trousers" || key === "trouser" || key === "pants") return "trousers";
  if (key === "jacket") return "jacket";
  return null;
}

function mapStatus(err, fallback) {
  const status = err && err.status;
  if (status === 410) return "expired";
  if (status === 404) return "unavailable";
  if (err && err.aborted) return "aborted";
  return fallback;
}

/** Product to use for an SDK session: from its context, catalog products only. */
export async function resolveSessionProduct(session, { getJson, signal }) {
  let data;
  try {
    data = await getJson(`/api/v1/tryon-sessions/${encodeURIComponent(session)}/context`, { signal, auth: false });
  } catch (err) {
    const code = mapStatus(err, "network");
    if (code === "aborted") throw err;
    throw new PreloadError(code === "unavailable" ? "expired" : code);
  }
  const product = data && data.product;
  if (!product || product.source !== "catalog" || !PRODUCT_ID_RE.test(String(product.productId || ""))) {
    throw new PreloadError("unsupported");
  }
  return { productId: product.productId, variantId: product.variantId && typeof product.variantId === "string" ? product.variantId : null, shop: data.merchantName || "" };
}

/**
 * Validate and read the photo bytes. `fetchImpl(path, { signal })` must return a
 * fetch Response. Throws PreloadError; an aborted request rethrows the abort.
 */
export async function fetchProductPhoto(path, { fetchImpl, signal }) {
  let res;
  try {
    res = await fetchImpl(path, { signal });
  } catch (err) {
    if (err && (err.name === "AbortError" || err.aborted)) throw err;
    throw new PreloadError("network");
  }
  if (!res || !res.ok) {
    throw new PreloadError(res && res.status === 404 ? "unavailable" : "network");
  }
  const type = String((res.headers && res.headers.get && res.headers.get("content-type")) || "").split(";")[0].trim().toLowerCase();
  if (!IMAGE_TYPES.has(type)) throw new PreloadError("invalid_image");
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > PRELOAD_MAX_BYTES) throw new PreloadError("too_large");
  let blob;
  try {
    blob = await res.blob();
  } catch (err) {
    if (err && (err.name === "AbortError" || err.aborted)) throw err;
    throw new PreloadError("network");
  }
  if (!blob || !blob.size) throw new PreloadError("invalid_image");
  if (blob.size > PRELOAD_MAX_BYTES) throw new PreloadError("too_large");
  return blob;
}

/**
 * Whole preload for one product. `deps`: getJson(path, opts), fetchImpl(path, opts),
 * normalize(blob) (the Mirror image sanitiser). Returns { out, meta }.
 */
export async function loadProductPhoto({ productId, variantId, shop }, deps) {
  const { getJson, fetchImpl, normalize, signal } = deps;
  let data;
  try {
    data = await getJson(`/api/marketplace/products/${encodeURIComponent(productId)}`, { signal, auth: false });
  } catch (err) {
    const code = mapStatus(err, "network");
    if (code === "aborted") throw err;
    throw new PreloadError(code);
  }
  const p = data && data.product ? data.product : data;
  if (!p || typeof p !== "object") throw new PreloadError("unavailable");
  const first = Array.isArray(p.images) ? p.images[0] : null;
  if (!first) throw new PreloadError("no_image");
  const match = matchProductImagePath(productId, first);
  if (!match) throw new PreloadError("external_image");

  const blob = await fetchProductPhoto(match.path, { fetchImpl, signal });
  let out;
  try {
    out = await normalize(blob);
  } catch (err) {
    if (err && (err.name === "AbortError" || err.aborted)) throw err;
    throw new PreloadError("invalid_image");
  }
  // The raw bytes are not kept: only the re-encoded JPEG goes on.
  return {
    out,
    meta: {
      productId,
      variantId: variantId || null,
      imageIndex: match.index,
      label: typeof p.name === "string" ? p.name.slice(0, 120) : "",
      shop: String((data && data.merchantName) || p.merchantName || shop || "").slice(0, 80),
      category: studioCategoryFor(p.category),
    },
  };
}

/** Build the reference the reducer stores, mirroring how photos are built in runProcess. */
export function productReference(out, createId) {
  return {
    id: createId(),
    source: "product",
    blob: out.blob,
    width: out.width,
    height: out.height,
    originalType: out.originalType,
    originalWidth: out.originalWidth,
    originalHeight: out.originalHeight,
    auto: false,
  };
}
