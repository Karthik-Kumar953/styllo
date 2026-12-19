const { getDefaultContext } = require("./context");
const { loadCatalog, publicImages } = require("./marketplaceService");

/**
 * Catalog lookup for the stylist.
 *
 *   searchProducts({ q, category, color, maxPrice, minPrice, size, lat, lng, limit })
 *     -> Promise<[{ productId, variantId, name, category, color, price, storeId,
 *                   storeName, available, image, demo }]>
 *
 * Units: price, minPrice and maxPrice are in RUPEES here (the stylist works
 * with budgets in rupees). The REST APIs store and return paise. Only in-stock
 * variants of published products are returned, one row per variant at its
 * nearest store with stock (or the best-stocked store when no lat/lng is given).
 * Rejects when the commerce store is unavailable; callers should fall back.
 *
 * Opt-in extras for the stylist (default output is unchanged for other callers):
 *   distinctProducts: true  one row per PRODUCT (its best in-stock variant: nearest
 *                           store, then cheapest) instead of one per variant, so a
 *                           cap on `limit` cannot hide whole products behind the
 *                           variants of cheaper ones; `limit` may go up to 200.
 *   includeStoreMeta: true  adds storeCity and merchantId to every row; with preferCity
 *                           (a city name) in-city stores win over nearer out-of-city ones.
 *   merchantId / storeId    restrict to one merchant / one store.
 */
async function searchProducts(params = {}, { ctx } = {}) {
  const c = ctx || getDefaultContext();
  if (c.repo.kind === "mongo") {
    const mongoose = require("mongoose");
    if (mongoose.connection.readyState !== 1) throw new Error("commerce_unavailable: database is not connected");
  }
  await c.repo.ready();
  if (c.seeding) await c.seeding;

  const { q, category, color, size } = params;
  const toPaise = (rupees) => (Number.isFinite(Number(rupees)) && rupees !== null && rupees !== "" && rupees !== undefined ? Math.round(Number(rupees) * 100) : undefined);
  const distinct = params.distinctProducts === true;
  const limit = Math.min(distinct ? 200 : 50, Math.max(1, Number.parseInt(params.limit, 10) || 10));
  const hasGeo = Number.isFinite(Number(params.lat)) && Number.isFinite(Number(params.lng)) && params.lat !== null && params.lng !== null && params.lat !== "" && params.lng !== "";
  const geo = hasGeo ? { lat: Number(params.lat), lng: Number(params.lng) } : null;

  const entries = await loadCatalog(c, {
    q: q ? String(q).slice(0, 80) : undefined,
    category: category ? String(category).slice(0, 40) : undefined,
    color: color ? String(color).slice(0, 30) : undefined,
    size: size ? String(size).slice(0, 20) : undefined,
    minPrice: toPaise(params.minPrice),
    maxPrice: toPaise(params.maxPrice),
    geo,
    inStock: true,
    storeId: typeof params.storeId === "string" && params.storeId ? params.storeId : undefined,
  });
  const merchantScope = typeof params.merchantId === "string" && params.merchantId ? params.merchantId : null;

  let cityByStore = null;
  if (params.includeStoreMeta === true) {
    cityByStore = new Map();
    try {
      const ids = new Set();
      for (const { variants } of entries) for (const { stores } of variants) for (const s of stores) ids.add(s.storeId);
      const list = await c.repo.listStores({ ids: [...ids], active: true });
      for (const st of list) cityByStore.set(st._id, (st.address && st.address.city) || "");
    } catch {
      /* city is optional metadata */
    }
  }

  const preferCity = cityByStore && typeof params.preferCity === "string" ? params.preferCity.trim().toLowerCase() : "";
  const out = [];
  for (const { product: p, variants } of entries) {
    if (merchantScope && p.merchantId !== merchantScope) continue;
    const image = publicImages(p)[0] || null;
    for (const { variant: v, stores } of variants) {
      const cityMiss = (s) => (preferCity && cityByStore ? (String(cityByStore.get(s.storeId) || "").toLowerCase() === preferCity ? 0 : 1) : 0);
      const best = stores
        .filter((s) => s.available > 0)
        .sort((a, b) => cityMiss(a) - cityMiss(b) || (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || b.available - a.available || a.storeName.localeCompare(b.storeName))[0];
      if (!best) continue;
      out.push({
        productId: p._id,
        variantId: v._id,
        name: p.name,
        category: p.category || "",
        color: v.color || (p.colors && p.colors[0]) || "",
        price: v.price / 100,
        storeId: best.storeId,
        storeName: best.storeName,
        available: best.available,
        image,
        demo: Boolean(p.demo),
        ...(cityByStore ? { storeCity: cityByStore.get(best.storeId) || "", merchantId: p.merchantId } : {}),
        _c: cityMiss(best),
        _d: best.distanceKm,
      });
    }
  }
  out.sort((a, b) => a._c - b._c || (a._d ?? Infinity) - (b._d ?? Infinity) || a.price - b.price || String(a.productId).localeCompare(String(b.productId)) || String(a.variantId).localeCompare(String(b.variantId)));
  let rows = out;
  if (distinct) {
    const seen = new Set();
    rows = out.filter((r) => (seen.has(r.productId) ? false : (seen.add(r.productId), true)));
  }
  return rows.slice(0, limit).map(({ _d, _c, ...row }) => row);
}

module.exports = { searchProducts };
