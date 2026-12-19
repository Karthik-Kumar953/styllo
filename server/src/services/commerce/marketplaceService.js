const { E } = require("./errors");
const { isId, haversineKm, round1, availableOf } = require("./util");
const { num, rupeesToPaise, oneOf, isPlainObject } = require("./validate");

const PUBLIC_EVENT_TYPES = ["view", "try_on", "shortlist"];
const SORTS = ["nearest", "newest", "price_asc", "price_desc"];

function parseGeo(query) {
  const hasLat = query.lat !== undefined && query.lat !== "";
  const hasLng = query.lng !== undefined && query.lng !== "";
  if (!hasLat && !hasLng) return null;
  if (hasLat !== hasLng) throw E.badRequest("lat and lng must be given together.");
  return { lat: num(query.lat, { name: "lat", min: -90, max: 90 }), lng: num(query.lng, { name: "lng", min: -180, max: 180 }) };
}

const dataImageUrl = (productId, i) => `/api/marketplace/products/${productId}/image/${i}`;
/** Embedded data: images are served through the image route instead of inlined in JSON. */
const publicImages = (p) => (p.images || []).map((img, i) => (img.startsWith("data:") ? dataImageUrl(p._id, i) : img));

function storeView(s, merchant, geo) {
  const loc = s.location && Array.isArray(s.location.coordinates) ? s.location.coordinates : null;
  const lat = loc ? loc[1] : null;
  const lng = loc ? loc[0] : null;
  return {
    _id: s._id,
    merchantId: s.merchantId,
    merchantName: merchant ? merchant.name : "",
    name: s.name,
    phone: s.phone || "",
    address: s.address || {},
    lat,
    lng,
    hours: s.hours || [],
    demo: Boolean(s.demo),
    distanceKm: geo && loc ? round1(haversineKm(geo.lat, geo.lng, lat, lng)) : null,
  };
}

async function merchantMap(ctx, ids) {
  const list = await ctx.repo.getMerchantsByIds([...new Set(ids)]);
  return new Map(list.map((m) => [m._id, m]));
}

async function listStores(ctx, query, { skip, limit }) {
  const geo = parseGeo(query);
  const radiusKm = num(query.radiusKm, { name: "radiusKm", min: 0.1, max: 2000 });
  if (radiusKm !== undefined && !geo) throw E.badRequest("radiusKm needs lat and lng.");
  const stores = await ctx.repo.listStores({ active: true });
  const merchants = await merchantMap(ctx, stores.map((s) => s.merchantId));
  let rows = stores.filter((s) => merchants.get(s.merchantId)?.active !== false).map((s) => storeView(s, merchants.get(s.merchantId), geo));
  if (geo && radiusKm !== undefined) rows = rows.filter((s) => s.distanceKm !== null && s.distanceKm <= radiusKm);
  if (geo) rows.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
  return { items: rows.slice(skip, skip + limit), total: rows.length };
}

async function getStore(ctx, id, query) {
  const geo = parseGeo(query);
  const s = isId(id) ? await ctx.repo.getStore(id) : null;
  if (!s || !s.active) throw E.notFound("Store");
  const merchant = await ctx.repo.getMerchant(s.merchantId);
  if (!merchant || merchant.active === false) throw E.notFound("Store");
  return storeView(s, merchant, geo);
}

/**
 * Join published products with variants, per-store stock and stores. Returns
 * one entry per product that has at least one variant passing the filters.
 */
async function loadCatalog(ctx, filters = {}) {
  const { q, category, color, size, minPrice, maxPrice, storeId, geo, inStock, productIds, limit = 2000 } = filters;
  const { items: products } = await ctx.repo.findProducts(
    { status: "published", q: q || undefined, category: category || undefined, ids: productIds },
    { limit },
  );
  if (!products.length) return [];
  const variants = await ctx.repo.listVariants({ productIds: products.map((p) => p._id) });
  const rows = await ctx.repo.listInventory({ variantIds: variants.map((v) => v._id) });
  const stores = await ctx.repo.listStores({ ids: [...new Set(rows.map((r) => r.storeId))], active: true });
  const storeById = new Map(stores.map((s) => [s._id, s]));
  const merchants = await merchantMap(ctx, products.map((p) => p.merchantId));

  const rowsByVariant = new Map();
  for (const r of rows) (rowsByVariant.get(r.variantId) || rowsByVariant.set(r.variantId, []).get(r.variantId)).push(r);
  const variantsByProduct = new Map();
  for (const v of variants) (variantsByProduct.get(v.productId) || variantsByProduct.set(v.productId, []).get(v.productId)).push(v);

  const colorQ = color ? String(color).toLowerCase() : null;
  const sizeQ = size ? String(size).toLowerCase() : null;
  const entries = [];
  for (const p of products) {
    const merchant = merchants.get(p.merchantId);
    if (!merchant || merchant.active === false) continue;
    const matched = [];
    for (const v of variantsByProduct.get(p._id) || []) {
      if (sizeQ && (v.size || "").toLowerCase() !== sizeQ) continue;
      if (colorQ && !(v.color ? v.color.includes(colorQ) : (p.colors || []).some((c) => c.includes(colorQ)))) continue;
      if (minPrice !== undefined && v.price < minPrice) continue;
      if (maxPrice !== undefined && v.price > maxPrice) continue;
      const stock = [];
      for (const r of rowsByVariant.get(v._id) || []) {
        const s = storeById.get(r.storeId);
        if (!s) continue;
        if (storeId && s._id !== storeId) continue;
        const loc = s.location && s.location.coordinates;
        stock.push({
          storeId: s._id,
          storeName: s.name,
          available: availableOf(r),
          distanceKm: geo && loc ? round1(haversineKm(geo.lat, geo.lng, loc[1], loc[0])) : null,
        });
      }
      matched.push({ variant: v, stores: stock });
    }
    if (!matched.length) continue;
    const anyStock = matched.some((m) => m.stores.some((s) => s.available > 0));
    if ((inStock || storeId) && !anyStock) continue;
    entries.push({ product: p, merchant, variants: matched });
  }
  return entries;
}

const byDistanceThenName = (a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || a.storeName.localeCompare(b.storeName);

function listItem(entry) {
  const { product: p, merchant, variants } = entry;
  const stockStores = new Map();
  for (const m of variants) {
    for (const s of m.stores) {
      if (s.available <= 0) continue;
      const cur = stockStores.get(s.storeId) || { ...s, available: 0 };
      cur.available += s.available;
      stockStores.set(s.storeId, cur);
    }
  }
  const nearest = [...stockStores.values()].sort(byDistanceThenName)[0];
  return {
    productId: p._id,
    name: p.name,
    brand: p.brand || "",
    category: p.category || "",
    colors: p.colors || [],
    priceFrom: Math.min(...variants.map((m) => m.variant.price)) / 100,
    currency: "INR",
    images: publicImages(p),
    demo: Boolean(p.demo),
    merchantName: merchant.name,
    storeCount: stockStores.size,
    inStock: stockStores.size > 0,
    nearestStore: nearest ? { storeId: nearest.storeId, name: nearest.storeName, distanceKm: nearest.distanceKm, available: nearest.available } : null,
    _sortDistance: nearest ? nearest.distanceKm : null,
  };
}

async function searchProducts(ctx, query, { skip, limit }) {
  const geo = parseGeo(query);
  const minPrice = rupeesToPaise(query.minPrice, { name: "minPrice", min: 0 });
  const maxPrice = rupeesToPaise(query.maxPrice, { name: "maxPrice", min: 0 });
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) throw E.badRequest("minPrice cannot exceed maxPrice.");
  if (query.storeId !== undefined && !isId(query.storeId)) throw E.badRequest("storeId is invalid.");
  const sort = oneOf(query.sort, SORTS, { name: "sort" }) || (geo ? "nearest" : "newest");
  if (sort === "nearest" && !geo) throw E.badRequest("sort=nearest needs lat and lng.");
  const entries = await loadCatalog(ctx, {
    q: query.q ? String(query.q).slice(0, 80) : undefined,
    category: query.category ? String(query.category).slice(0, 40) : undefined,
    color: query.color ? String(query.color).slice(0, 30) : undefined,
    size: query.size ? String(query.size).slice(0, 20) : undefined,
    minPrice,
    maxPrice,
    storeId: query.storeId,
    geo,
    inStock: query.inStock === "1" || query.inStock === "true",
  });
  let items = entries.map(listItem);
  if (sort === "nearest") items.sort((a, b) => (a._sortDistance ?? Infinity) - (b._sortDistance ?? Infinity) || a.priceFrom - b.priceFrom);
  else if (sort === "price_asc") items.sort((a, b) => a.priceFrom - b.priceFrom);
  else if (sort === "price_desc") items.sort((a, b) => b.priceFrom - a.priceFrom);
  // "newest": repo order (most recently updated first) is preserved.
  const total = items.length;
  items = items.slice(skip, skip + limit).map(({ _sortDistance, ...rest }) => rest);
  return { items, total };
}

async function getProductDetail(ctx, id, query) {
  const geo = parseGeo(query);
  const p = isId(id) ? await ctx.repo.getProduct(id) : null;
  if (!p || p.status !== "published") throw E.notFound("Product");
  const entries = await loadCatalog(ctx, { productIds: [p._id], geo });
  if (!entries.length) {
    const merchant = await ctx.repo.getMerchant(p.merchantId);
    return { ...baseProduct(p, merchant), variants: [] };
  }
  const { merchant, variants } = entries[0];
  return {
    ...baseProduct(p, merchant),
    variants: variants.map(({ variant: v, stores }) => ({
      _id: v._id,
      sku: v.sku,
      size: v.size || "",
      color: v.color || "",
      price: v.price / 100,
      pricePaise: v.price,
      currency: "INR",
      stores: [...stores].sort(byDistanceThenName),
      availability: [...stores].sort(byDistanceThenName).map((s) => ({ storeId: s.storeId, storeName: s.storeName, available: s.available, distanceKm: s.distanceKm })),
    })),
  };
}

function baseProduct(p, merchant) {
  return {
    _id: p._id,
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
    merchantId: p.merchantId,
    merchantName: merchant ? merchant.name : "",
  };
}

async function getProductImage(ctx, id, index) {
  const p = isId(id) ? await ctx.repo.getProduct(id) : null;
  const img = p && p.status === "published" ? (p.images || [])[Number(index)] : undefined;
  const m = img && /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(img);
  if (!m) throw E.notFound("Image");
  return { mime: m[1], bytes: Buffer.from(m[2], "base64") };
}

async function recordPublicEvent(ctx, user, body) {
  if (!isPlainObject(body)) throw E.badRequest("Request body must be a JSON object.");
  const type = oneOf(body.type, PUBLIC_EVENT_TYPES, { name: "type", required: true });
  if (!isId(body.productId)) throw E.badRequest("productId is required.");
  const p = await ctx.repo.getProduct(body.productId);
  if (!p || p.status !== "published") throw E.notFound("Product");
  let storeId;
  if (body.storeId !== undefined) {
    if (!isId(body.storeId)) throw E.badRequest("storeId is invalid.");
    const s = await ctx.repo.getStore(body.storeId);
    if (!s || s.merchantId !== p.merchantId) throw E.notFound("Store");
    storeId = s._id;
  }
  await ctx.repo.insertEvent({ type, merchantId: p.merchantId, productId: p._id, storeId, userId: user ? String(user._id) : undefined, createdAt: ctx.now() });
  return { recorded: true };
}

module.exports = { listStores, getStore, searchProducts, getProductDetail, getProductImage, recordPublicEvent, loadCatalog, parseGeo, publicImages, storeView };
