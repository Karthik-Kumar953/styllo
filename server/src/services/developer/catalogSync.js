const crypto = require("crypto");
const { E, ApiError } = require("../commerce/errors");
const { str, rupeesToPaise, int, oneOf, isPlainObject } = require("../commerce/validate");
const products = require("../commerce/productService");
const C = require("./constants");

const SKU_RE = /^[A-Z0-9][A-Z0-9._-]*$/;
const PRODUCT_KEYS = ["name", "brand", "category", "colors", "pattern", "fabric", "description", "tags", "status"];

/** Accepts images (array) or imageUrl (string); only http(s) URLs, never embedded image data. */
function imagesOf(row) {
  const raw = row.images !== undefined ? row.images : row.imageUrl !== undefined ? [row.imageUrl] : undefined;
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) throw E.badRequest("images must be an array of URLs.");
  for (const u of raw) if (typeof u !== "string" || !/^https?:\/\/\S+$/.test(u)) throw E.badRequest("Synced images must be http(s) URLs.");
  return raw;
}

function parseRow(row) {
  if (!isPlainObject(row)) throw E.badRequest("Each item must be an object.");
  const sku = str(row.sku, { name: "sku", max: 40, required: true, upper: true, pattern: SKU_RE });
  const product = {};
  for (const k of PRODUCT_KEYS) if (row[k] !== undefined) product[k] = row[k];
  const images = imagesOf(row);
  if (images) product.images = images;
  const variant = {};
  if (row.size !== undefined) variant.size = str(row.size === null ? "" : row.size, { name: "size", max: 20 }) ?? "";
  if (row.color !== undefined) variant.color = str(row.color === null ? "" : row.color, { name: "color", max: 30, lower: true }) ?? "";
  if (row.pricePaise !== undefined) variant.price = int(row.pricePaise, { name: "pricePaise", min: 1, max: 1_000_000_000, required: true });
  else if (row.price !== undefined) variant.price = rupeesToPaise(row.price, { name: "price (rupees)", required: true });
  if (product.status !== undefined) oneOf(product.status, ["draft", "published"], { name: "status" });
  return { sku, product, variant };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function syncRow(ctx, merchantId, row) {
  const { sku, product, variant } = parseRow(row);
  const existing = await ctx.repo.getVariantBySku(merchantId, sku);

  if (existing) {
    const current = await ctx.repo.getProduct(existing.productId);
    if (!current || current.merchantId !== String(merchantId)) throw E.notFound("Product");
    const fields = products.normalizeProductBody(product, { creating: false });
    const productChanged = Object.entries(fields).filter(([k, v]) => !same(v, current[k] === undefined ? (Array.isArray(v) ? [] : "") : current[k]));
    const variantChanged = Object.entries(variant).filter(([k, v]) => (existing[k] ?? (k === "price" ? undefined : "")) !== v);
    if (!productChanged.length && !variantChanged.length) return { sku, status: "unchanged", productId: current._id, variantId: existing._id };
    const body = {};
    // Re-send the raw values so the product service validates them itself.
    for (const [k] of productChanged) body[k] = product[k];
    if (variantChanged.length) {
      body.variants = [{ _id: existing._id, ...Object.fromEntries(variantChanged.map(([k, v]) => [k === "price" ? "pricePaise" : k, v])) }];
    }
    await products.updateProduct(ctx, merchantId, current._id, body);
    return { sku, status: "updated", productId: current._id, variantId: existing._id };
  }

  // New SKU: needs a product name and a price.
  if (product.name === undefined || product.name === "") throw E.badRequest("name is required for a new SKU.");
  if (variant.price === undefined) throw E.badRequest("price (rupees) or pricePaise is required for a new SKU.");
  const fields = products.normalizeProductBody(product, { creating: true });
  const variantBody = { sku, size: variant.size, color: variant.color, pricePaise: variant.price };
  const { items } = await ctx.repo.findProducts({ merchantId, name: fields.name, brand: fields.brand || "" }, { limit: 1 });
  if (items.length) {
    // Same product name + brand: this SKU is another variant of it.
    await products.updateProduct(ctx, merchantId, items[0]._id, { variants: [variantBody] });
    const created = await ctx.repo.getVariantBySku(merchantId, sku);
    return { sku, status: "created", productId: items[0]._id, variantId: created && created._id };
  }
  const created = await products.createProduct(ctx, merchantId, { ...product, status: product.status || "published", variants: [variantBody] });
  return { sku, status: "created", productId: created._id, variantId: created.variants[0] && created.variants[0]._id };
}

/**
 * Idempotent upsert by SKU. Rows are processed in order; a bad row never stops
 * the others. Re-sending the same payload reports every row as "unchanged".
 */
async function syncCatalog(ctx, merchantId, body) {
  if (!isPlainObject(body) || !Array.isArray(body.items)) throw E.badRequest("Body must be { items: [...] }.");
  if (body.items.length === 0) throw E.badRequest("items must not be empty.");
  if (body.items.length > C.MAX_SYNC_ROWS) throw E.badRequest(`At most ${C.MAX_SYNC_ROWS} items per request.`);
  const seen = new Set();
  const results = [];
  for (let index = 0; index < body.items.length; index += 1) {
    const row = body.items[index];
    const skuHint = isPlainObject(row) && typeof row.sku === "string" ? row.sku.trim().toUpperCase() : undefined;
    try {
      if (skuHint && seen.has(skuHint)) throw E.conflict("duplicate_sku_in_request", `SKU ${skuHint} appears more than once in this request.`);
      const r = await syncRow(ctx, merchantId, row);
      seen.add(r.sku);
      results.push({ index, ...r });
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      results.push({ index, sku: skuHint, status: "error", error: { code: err.code, message: err.message } });
    }
  }
  const count = (s) => results.filter((r) => r.status === s).length;
  return { summary: { received: results.length, created: count("created"), updated: count("updated"), unchanged: count("unchanged"), errors: count("error") }, results };
}

const requestHash = (body) => crypto.createHash("sha256").update(JSON.stringify(body)).digest("hex");

module.exports = { syncCatalog, requestHash };
