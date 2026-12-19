const { E } = require("./errors");
const { str, int, oneOf, rupeesToPaise, strArray, isPlainObject } = require("./validate");
const { isId } = require("./util");

const ACTIVE_RESERVATION = ["held", "confirmed", "ready"];
const MAX_IMAGE_CHARS = 900_000; // data URL length; ~650 KB of image
const DATA_URL_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const SKU_RE = /^[A-Z0-9][A-Z0-9._-]*$/;
const MAX_PRICE_PAISE = 1_000_000_000;
const PRODUCT_FIELDS = ["name", "brand", "category", "colors", "pattern", "fabric", "description", "tags", "images", "status"];

function normalizeImages(v) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw E.badRequest("images must be an array.");
  if (v.length > 6) throw E.badRequest("A product can have at most 6 images.");
  return v.map((img) => {
    if (typeof img !== "string") throw E.badRequest("Each image must be a string.");
    if (img.startsWith("data:")) {
      if (img.length > MAX_IMAGE_CHARS || !DATA_URL_RE.test(img)) {
        throw E.badRequest("Embedded images must be JPEG, PNG or WebP and under about 650 KB. Resize the photo first.");
      }
      return img;
    }
    if (img.length > 2048 || !/^(https?:\/\/|\/)[^\s]+$/.test(img)) throw E.badRequest("Image URLs must start with http(s):// or /.");
    return img;
  });
}

function setStr(out, body, key, opts) {
  if (body[key] === undefined) return;
  out[key] = str(body[key] === null ? "" : body[key], { name: key, ...opts }) ?? "";
}

function normalizeProductBody(body, { creating }) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const out = {};
  if (creating || body.name !== undefined) out.name = str(body.name, { name: "name", max: 120, required: true });
  setStr(out, body, "brand", { max: 80 });
  setStr(out, body, "category", { max: 40, lower: true });
  setStr(out, body, "pattern", { max: 60 });
  setStr(out, body, "fabric", { max: 60 });
  setStr(out, body, "description", { max: 2000 });
  const colors = strArray(body.colors, { name: "colors", maxItems: 10, maxLen: 30 });
  if (colors) out.colors = colors;
  const tags = strArray(body.tags, { name: "tags", maxItems: 20, maxLen: 30 });
  if (tags) out.tags = tags;
  const images = normalizeImages(body.images);
  if (images) out.images = images;
  const status = oneOf(body.status, ["draft", "published"], { name: "status" });
  if (status) out.status = status;
  return out;
}

function normalizeVariantBody(v, { creating, index = 0 }) {
  const label = `variants[${index}]`;
  if (!isPlainObject(v)) throw E.badRequest(`${label} must be an object.`);
  const out = {};
  if (creating || v.sku !== undefined) {
    out.sku = str(v.sku, { name: `${label}.sku`, max: 40, required: true, upper: true, pattern: SKU_RE });
  }
  if (v.size !== undefined) out.size = str(v.size === null ? "" : v.size, { name: `${label}.size`, max: 20 }) ?? "";
  if (v.color !== undefined) out.color = str(v.color === null ? "" : v.color, { name: `${label}.color`, max: 30, lower: true }) ?? "";
  if (v.pricePaise !== undefined) {
    out.price = int(v.pricePaise, { name: `${label}.pricePaise`, min: 1, max: MAX_PRICE_PAISE, required: true });
  } else if (creating || v.price !== undefined) {
    out.price = rupeesToPaise(v.price, { name: `${label}.price (rupees)`, required: true });
  }
  return out;
}

const viewVariant = (v) => ({ _id: v._id, productId: v.productId, sku: v.sku, size: v.size || "", color: v.color || "", price: v.price / 100, pricePaise: v.price, currency: "INR", demo: Boolean(v.demo) });

/** Full product for its owner, including embedded images. */
function viewProduct(p, variants) {
  const { __v, ...rest } = p;
  return { ...rest, variants: variants.map(viewVariant) };
}

/** List rows omit embedded image bytes. */
function viewProductRow(p, variants) {
  const { __v, images, ...rest } = p;
  const prices = variants.map((v) => v.price);
  return {
    ...rest,
    images: (images || []).filter((i) => !i.startsWith("data:")),
    imageCount: (images || []).length,
    variants: variants.map(viewVariant),
    priceFrom: prices.length ? Math.min(...prices) / 100 : null,
    currency: "INR",
  };
}

async function assertSkusFree(ctx, merchantId, skus, ignoreVariantIds = []) {
  const seen = new Set();
  for (const sku of skus) {
    if (seen.has(sku)) throw E.conflict("duplicate_sku", `SKU ${sku} appears more than once.`, { sku });
    seen.add(sku);
    const existing = await ctx.repo.getVariantBySku(merchantId, sku);
    if (existing && !ignoreVariantIds.includes(existing._id)) throw E.conflict("duplicate_sku", `SKU ${sku} already exists.`, { sku });
  }
}

async function createProduct(ctx, merchantId, body, { source = "manual", extra = {} } = {}) {
  const fields = normalizeProductBody(body, { creating: true });
  const rawVariants = body.variants === undefined ? [] : body.variants;
  if (!Array.isArray(rawVariants) || rawVariants.length > 100) throw E.badRequest("variants must be an array of at most 100 entries.");
  const variants = rawVariants.map((v, i) => normalizeVariantBody(v, { creating: true, index: i }));
  if ((fields.status || "draft") === "published" && variants.length === 0) {
    throw E.unprocessable("no_variants", "Add at least one variant (SKU and price) before publishing.");
  }
  await assertSkusFree(ctx, merchantId, variants.map((v) => v.sku));
  const product = await ctx.repo.createProduct({ ...fields, ...extra, merchantId, source, demo: false });
  const created = [];
  try {
    for (const v of variants) {
      created.push(await ctx.repo.createVariant({ ...v, merchantId, productId: product._id }));
    }
  } catch (err) {
    for (const c of created) await ctx.repo.deleteVariant(c._id, merchantId);
    await ctx.repo.deleteProduct(product._id, merchantId);
    if (err.code === "duplicate") throw E.conflict("duplicate_sku", "A SKU in this product already exists.");
    throw err;
  }
  return viewProduct(product, created);
}

async function loadOwned(ctx, merchantId, id) {
  if (!isId(id)) throw E.notFound("Product");
  const p = await ctx.repo.getProduct(id);
  if (!p || p.merchantId !== String(merchantId)) throw E.notFound("Product");
  return p;
}

async function getProduct(ctx, merchantId, id) {
  const p = await loadOwned(ctx, merchantId, id);
  return viewProduct(p, await ctx.repo.listVariants({ productId: p._id }));
}

async function listProducts(ctx, merchantId, { q, status, category, skip, limit }) {
  if (status !== undefined && !["draft", "published"].includes(status)) throw E.badRequest("status must be draft or published.");
  const { items, total } = await ctx.repo.findProducts(
    { merchantId, status, category: category || undefined, q: q ? String(q).slice(0, 80) : undefined },
    { skip, limit },
  );
  const variants = await ctx.repo.listVariants({ productIds: items.map((p) => p._id) });
  const byProduct = new Map();
  for (const v of variants) (byProduct.get(v.productId) || byProduct.set(v.productId, []).get(v.productId)).push(v);
  return { items: items.map((p) => viewProductRow(p, byProduct.get(p._id) || [])), total };
}

async function updateProduct(ctx, merchantId, id, body) {
  const product = await loadOwned(ctx, merchantId, id);
  const fields = normalizeProductBody(body, { creating: false });
  let existing = await ctx.repo.listVariants({ productId: product._id });

  const variantInputs = body.variants;
  if (variantInputs !== undefined) {
    if (!Array.isArray(variantInputs) || variantInputs.length > 100) throw E.badRequest("variants must be an array of at most 100 entries.");
    const plan = variantInputs.map((v, index) => {
      const own = isPlainObject(v) && v._id !== undefined;
      if (own) {
        const target = existing.find((e) => e._id === String(v._id));
        if (!target) throw E.notFound("Variant");
        return { target, patch: normalizeVariantBody(v, { creating: false, index }) };
      }
      return { target: null, patch: normalizeVariantBody(v, { creating: true, index }) };
    });
    const touchedIds = plan.filter((p) => p.target).map((p) => p.target._id);
    await assertSkusFree(ctx, merchantId, plan.filter((p) => p.patch.sku).map((p) => p.patch.sku), touchedIds);
    // Rows that keep their SKU are not conflicts with themselves; re-check only renamed ones above.
    try {
      for (const p of plan) {
        if (p.target) await ctx.repo.updateVariant(p.target._id, merchantId, p.patch);
        else await ctx.repo.createVariant({ ...p.patch, merchantId, productId: product._id });
      }
    } catch (err) {
      if (err.code === "duplicate") throw E.conflict("duplicate_sku", "A SKU in this update already exists.");
      throw err;
    }
    existing = await ctx.repo.listVariants({ productId: product._id });
  }

  const nextStatus = fields.status || product.status;
  if (nextStatus === "published" && existing.length === 0) {
    throw E.unprocessable("no_variants", "Add at least one variant (SKU and price) before publishing.");
  }
  // Fields the merchant has now set themselves are no longer "suggested".
  const touched = PRODUCT_FIELDS.filter((k) => body[k] !== undefined);
  if (product.suggestedFields && product.suggestedFields.length) {
    fields.suggestedFields = product.suggestedFields.filter((f) => !touched.includes(f));
  }
  const updated = await ctx.repo.updateProduct(product._id, merchantId, fields);
  return viewProduct(updated, existing);
}

async function assertNoLiveStock(ctx, merchantId, variants) {
  for (const v of variants) {
    const { total } = await ctx.repo.listReservations({ merchantId, variantId: v._id, statuses: ACTIVE_RESERVATION, limit: 1 });
    if (total > 0) throw E.conflict("has_active_reservations", `Variant ${v.sku} has active reservations. Cancel or complete them first.`);
    const rows = await ctx.repo.listInventory({ merchantId, variantIds: [v._id] });
    if (rows.some((r) => r.onHand > 0)) throw E.conflict("has_stock", `Variant ${v.sku} still has stock. Adjust it to zero before deleting.`);
  }
}

async function deleteProduct(ctx, merchantId, id) {
  const product = await loadOwned(ctx, merchantId, id);
  const variants = await ctx.repo.listVariants({ productId: product._id });
  await assertNoLiveStock(ctx, merchantId, variants);
  for (const v of variants) {
    await ctx.repo.deleteInventoryForVariant(v._id);
    await ctx.repo.deleteVariant(v._id, merchantId);
  }
  await ctx.repo.deleteProduct(product._id, merchantId);
  return { deleted: true };
}

async function deleteVariant(ctx, merchantId, productId, variantId) {
  const product = await loadOwned(ctx, merchantId, productId);
  const variants = await ctx.repo.listVariants({ productId: product._id });
  const v = variants.find((x) => x._id === String(variantId));
  if (!v) throw E.notFound("Variant");
  if (product.status === "published" && variants.length === 1) {
    throw E.unprocessable("no_variants", "A published product needs at least one variant. Unpublish it first.");
  }
  await assertNoLiveStock(ctx, merchantId, [v]);
  await ctx.repo.deleteInventoryForVariant(v._id);
  await ctx.repo.deleteVariant(v._id, merchantId);
  return { deleted: true };
}

module.exports = {
  ACTIVE_RESERVATION,
  createProduct,
  getProduct,
  listProducts,
  updateProduct,
  deleteProduct,
  deleteVariant,
  normalizeProductBody,
  viewVariant,
  viewProduct,
  MAX_IMAGE_CHARS,
};
