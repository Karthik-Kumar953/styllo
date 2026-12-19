const { E } = require("../commerce/errors");
const { isId, availableOf } = require("../commerce/util");

const variantView = (v, availableByVariant) => ({
  id: v._id,
  productId: v.productId,
  sku: v.sku,
  size: v.size || "",
  color: v.color || "",
  price: v.price / 100,
  pricePaise: v.price,
  currency: "INR",
  available: availableByVariant ? availableByVariant.get(v._id) || 0 : undefined,
});

/** Public product shape: no embedded image bytes, no internal fields. */
function productView(p, variants, availableByVariant) {
  return {
    id: p._id,
    name: p.name,
    brand: p.brand || "",
    category: p.category || "",
    colors: p.colors || [],
    pattern: p.pattern || "",
    fabric: p.fabric || "",
    description: p.description || "",
    tags: p.tags || [],
    images: (p.images || []).filter((i) => !String(i).startsWith("data:")),
    status: p.status,
    variants: variants.map((v) => variantView(v, availableByVariant)),
    updatedAt: p.updatedAt,
  };
}

async function availability(ctx, merchantId, variantIds) {
  const map = new Map();
  if (!variantIds.length) return map;
  const rows = await ctx.repo.listInventory({ merchantId, variantIds });
  for (const r of rows) map.set(r.variantId, (map.get(r.variantId) || 0) + availableOf(r));
  return map;
}

/** status: 'published' for browser keys; secret keys may ask for draft or all. */
async function listProducts(ctx, merchantId, { q, category, status = "published", skip, limit }) {
  const { items, total } = await ctx.repo.findProducts(
    { merchantId, status: status === "all" ? undefined : status, category: category || undefined, q: q ? String(q).slice(0, 80) : undefined },
    { skip, limit },
  );
  const variants = await ctx.repo.listVariants({ merchantId, productIds: items.map((p) => p._id) });
  const avail = await availability(ctx, merchantId, variants.map((v) => v._id));
  const byProduct = new Map();
  for (const v of variants) (byProduct.get(v.productId) || byProduct.set(v.productId, []).get(v.productId)).push(v);
  return { items: items.map((p) => productView(p, byProduct.get(p._id) || [], avail)), total };
}

async function getProduct(ctx, merchantId, id, { status = "published" } = {}) {
  if (!isId(id)) throw E.notFound("Product");
  const p = await ctx.repo.getProduct(id);
  if (!p || p.merchantId !== String(merchantId) || (status !== "all" && p.status !== status)) throw E.notFound("Product");
  const variants = await ctx.repo.listVariants({ merchantId, productId: p._id });
  return productView(p, variants, await availability(ctx, merchantId, variants.map((v) => v._id)));
}

async function visibleProductIds(ctx, merchantId, variants, status) {
  if (status === "all") return null;
  const ids = [...new Set(variants.map((v) => v.productId))];
  if (!ids.length) return new Set();
  const { items } = await ctx.repo.findProducts({ merchantId, status, ids }, { limit: ids.length });
  return new Set(items.map((p) => p._id));
}

async function listVariants(ctx, merchantId, { sku, productId, status = "published", skip, limit }) {
  let all;
  if (sku) {
    const v = await ctx.repo.getVariantBySku(merchantId, String(sku).trim().toUpperCase());
    all = v ? [v] : [];
  } else {
    if (productId !== undefined && !isId(productId)) throw E.notFound("Product");
    all = await ctx.repo.listVariants({ merchantId, productId: productId || undefined });
  }
  const visible = await visibleProductIds(ctx, merchantId, all, status);
  if (visible) all = all.filter((v) => visible.has(v.productId));
  const page = all.slice(skip, skip + limit);
  const avail = await availability(ctx, merchantId, page.map((v) => v._id));
  return { items: page.map((v) => variantView(v, avail)), total: all.length };
}

async function getVariant(ctx, merchantId, id, { status = "published" } = {}) {
  if (!isId(id)) throw E.notFound("Variant");
  const v = await ctx.repo.getVariant(id);
  if (!v || v.merchantId !== String(merchantId)) throw E.notFound("Variant");
  const visible = await visibleProductIds(ctx, merchantId, [v], status);
  if (visible && !visible.has(v.productId)) throw E.notFound("Variant");
  return variantView(v, await availability(ctx, merchantId, [v._id]));
}

module.exports = { productView, variantView, listProducts, getProduct, listVariants, getVariant };
