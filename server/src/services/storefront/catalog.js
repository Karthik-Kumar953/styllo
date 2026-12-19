const { E } = require("../commerce/errors");
const { oneOf, rupeesToPaise } = require("../commerce/validate");
const { isId, availableOf } = require("../commerce/util");
const { publicImages } = require("../commerce/marketplaceService");

const SORTS = ["newest", "price_asc", "price_desc", "name"];

/**
 * Online stock for a set of variants of ONE merchant. The storefront sells
 * from the merchant's active stores; a unit counts only if a single store can
 * ship the whole line, so `available` is the best single store's free units.
 * Returns Map(variantId -> [{ storeId, available }] best first).
 */
async function stockByVariant(ctx, merchantId, variantIds) {
  const map = new Map(variantIds.map((id) => [id, []]));
  if (!variantIds.length) return map;
  const stores = await ctx.repo.listStores({ merchantId, active: true });
  const ok = new Set(stores.map((s) => s._id));
  const rows = await ctx.repo.listInventory({ merchantId, variantIds });
  for (const r of rows) {
    if (!ok.has(r.storeId) || !map.has(r.variantId)) continue;
    const a = availableOf(r);
    if (a > 0) map.get(r.variantId).push({ storeId: r.storeId, available: a });
  }
  for (const list of map.values()) list.sort((a, b) => b.available - a.available || a.storeId.localeCompare(b.storeId));
  return map;
}
const bestAvailable = (stock) => (stock && stock.length ? stock[0].available : 0);

/** Published products of this tenant only, joined with variants and online stock. */
async function loadTenantCatalog(ctx, config, { q, category, productIds, limit = 1000 } = {}) {
  const { items: products } = await ctx.repo.findProducts(
    { merchantId: config.merchantId, status: "published", q: q || undefined, category: category || undefined, ids: productIds },
    { limit },
  );
  const mine = products.filter((p) => p.merchantId === config.merchantId); // belt and braces for tenant isolation
  if (!mine.length) return [];
  const variants = (await ctx.repo.listVariants({ productIds: mine.map((p) => p._id) })).filter((v) => v.merchantId === config.merchantId);
  const stock = await stockByVariant(ctx, config.merchantId, variants.map((v) => v._id));
  const byProduct = new Map();
  for (const v of variants) {
    if (!byProduct.has(v.productId)) byProduct.set(v.productId, []);
    byProduct.get(v.productId).push({ variant: v, stock: stock.get(v._id) || [], available: bestAvailable(stock.get(v._id)) });
  }
  return mine.map((product) => ({ product, variants: byProduct.get(product._id) || [] })).filter((e) => e.variants.length);
}

function listItem({ product: p, variants }) {
  const prices = variants.map((v) => v.variant.price);
  const sizes = [...new Set(variants.map((v) => v.variant.size).filter(Boolean))];
  const colors = [...new Set([...(p.colors || []), ...variants.map((v) => v.variant.color).filter(Boolean)])];
  const inStock = variants.some((v) => v.available > 0);
  return {
    productId: p._id,
    name: p.name,
    brand: p.brand || "",
    category: p.category || "",
    colors,
    sizes,
    priceFromPaise: Math.min(...prices),
    priceFrom: Math.min(...prices) / 100,
    currency: "INR",
    images: publicImages(p),
    inStock,
    demo: Boolean(p.demo),
    updatedAt: p.updatedAt,
  };
}

async function listProducts(ctx, config, query, { skip, limit }) {
  const minPrice = rupeesToPaise(query.minPrice, { name: "minPrice", min: 0 });
  const maxPrice = rupeesToPaise(query.maxPrice, { name: "maxPrice", min: 0 });
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) throw E.badRequest("minPrice cannot exceed maxPrice.");
  const sort = oneOf(query.sort, SORTS, { name: "sort" }) || "newest";
  const color = query.color ? String(query.color).slice(0, 30).toLowerCase() : null;
  const size = query.size ? String(query.size).slice(0, 20).toLowerCase() : null;
  const entries = await loadTenantCatalog(ctx, config, {
    q: query.q ? String(query.q).slice(0, 80) : undefined,
    category: query.category ? String(query.category).slice(0, 40) : undefined,
  });
  const all = await loadFacetSource(ctx, config);
  const filtered = [];
  for (const e of entries) {
    const vs = e.variants.filter(({ variant: v, available }) => {
      if (size && (v.size || "").toLowerCase() !== size) return false;
      if (color && !(v.color ? v.color.toLowerCase().includes(color) : (e.product.colors || []).some((c) => c.includes(color)))) return false;
      if (minPrice !== undefined && v.price < minPrice) return false;
      if (maxPrice !== undefined && v.price > maxPrice) return false;
      if ((query.inStock === "1" || query.inStock === "true") && !(available > 0)) return false;
      return true;
    });
    if (vs.length) filtered.push(listItem({ product: e.product, variants: vs }));
  }
  if (sort === "price_asc") filtered.sort((a, b) => a.priceFromPaise - b.priceFromPaise);
  else if (sort === "price_desc") filtered.sort((a, b) => b.priceFromPaise - a.priceFromPaise);
  else if (sort === "name") filtered.sort((a, b) => a.name.localeCompare(b.name));
  return { items: filtered.slice(skip, skip + limit).map(({ updatedAt, ...rest }) => rest), total: filtered.length, facets: all };
}

/** Filter choices drawn from the tenant's whole published catalog. */
async function loadFacetSource(ctx, config) {
  const entries = await loadTenantCatalog(ctx, config);
  const categories = new Set();
  const colors = new Set();
  const sizes = new Set();
  let min = Infinity;
  let max = 0;
  for (const { product: p, variants } of entries) {
    if (p.category) categories.add(p.category);
    for (const c of p.colors || []) colors.add(c);
    for (const { variant: v } of variants) {
      if (v.size) sizes.add(v.size);
      if (v.color) colors.add(v.color);
      min = Math.min(min, v.price);
      max = Math.max(max, v.price);
    }
  }
  return { categories: [...categories].sort(), colors: [...colors].sort(), sizes: [...sizes], minPricePaise: Number.isFinite(min) ? min : 0, maxPricePaise: max };
}

async function getProduct(ctx, config, id) {
  const p = isId(id) ? await ctx.repo.getProduct(id) : null;
  // A product of another tenant is indistinguishable from a missing one.
  if (!p || p.status !== "published" || p.merchantId !== config.merchantId) throw E.notFound("Product");
  const [entry] = await loadTenantCatalog(ctx, config, { productIds: [p._id] });
  if (!entry) throw E.notFound("Product");
  return {
    productId: p._id,
    name: p.name,
    brand: p.brand || "",
    category: p.category || "",
    colors: p.colors || [],
    pattern: p.pattern || "",
    fabric: p.fabric || "",
    description: p.description || "",
    tags: p.tags || [],
    images: publicImages(p),
    demo: Boolean(p.demo),
    currency: "INR",
    variants: entry.variants.map(({ variant: v, available }) => ({
      variantId: v._id,
      sku: v.sku,
      size: v.size || "",
      color: v.color || "",
      pricePaise: v.price,
      price: v.price / 100,
      available: Math.min(available, 10),
      inStock: available > 0,
    })),
  };
}

module.exports = { stockByVariant, bestAvailable, loadTenantCatalog, listProducts, getProduct, loadFacetSource };
