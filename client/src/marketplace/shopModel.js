/**
 * Defensive normalisers for marketplace API payloads. They only rename and
 * unwrap; they never invent prices, stock or availability.
 */
export const idOf = (x) => x?._id ?? x?.id ?? x?.productId ?? null;

export function distanceOf(x) {
  const d = x?.distanceKm ?? x?.distance_km ?? x?.distance;
  return typeof d === "number" && Number.isFinite(d) ? d : null;
}

export function normalizeListItem(item) {
  const nearest = item.nearestStore ?? null;
  return {
    id: item.productId ?? idOf(item),
    name: item.name ?? "Product",
    category: item.category ?? "",
    brand: item.brand ?? "",
    colors: Array.isArray(item.colors) ? item.colors : [],
    priceFrom: typeof item.priceFrom === "number" ? item.priceFrom : null,
    currency: item.currency ?? "INR",
    image: Array.isArray(item.images) ? item.images[0] ?? null : item.image ?? null,
    demo: Boolean(item.demo),
    storeCount: typeof item.storeCount === "number" ? item.storeCount : null,
    nearest: nearest
      ? { id: nearest.storeId ?? idOf(nearest), name: nearest.name ?? nearest.storeName ?? "", distanceKm: distanceOf(nearest) }
      : null,
  };
}

function normalizeStoreAvailability(s) {
  return {
    storeId: s.storeId ?? idOf(s),
    storeName: s.storeName ?? s.name ?? "Store",
    available: typeof s.available === "number" ? s.available : null,
    distanceKm: distanceOf(s),
    city: s.city ?? "",
  };
}

/** @returns normalised product detail; variants carry per-store availability. */
export function normalizeProduct(data) {
  const p = data?.product ?? data ?? {};
  const topStores = Array.isArray(data?.stores) ? data.stores.map(normalizeStoreAvailability) : [];
  const variants = (Array.isArray(p.variants) ? p.variants : Array.isArray(data?.variants) ? data.variants : []).map((v) => {
    const per = v.availability ?? v.stores ?? v.perStore ?? v.storeAvailability;
    return {
      id: idOf(v) ?? v.variantId ?? v.sku,
      sku: v.sku ?? "",
      size: v.size ?? "",
      color: v.color ?? "",
      price: typeof v.price === "number" ? v.price : null,
      currency: v.currency ?? p.currency ?? "INR",
      stores: Array.isArray(per) ? per.map(normalizeStoreAvailability) : [],
    };
  });
  return {
    id: p.productId ?? idOf(p),
    name: p.name ?? "Product",
    brand: p.brand ?? "",
    category: p.category ?? "",
    colors: Array.isArray(p.colors) ? p.colors : [],
    pattern: p.pattern ?? "",
    fabric: p.fabric ?? "",
    description: p.description ?? "",
    tags: Array.isArray(p.tags) ? p.tags : [],
    images: Array.isArray(p.images) ? p.images : [],
    demo: Boolean(p.demo),
    variants,
    stores: topStores,
  };
}

export function priceBounds(variants) {
  const prices = variants.map((v) => v.price).filter((x) => typeof x === "number");
  return prices.length ? { min: Math.min(...prices), max: Math.max(...prices) } : null;
}

/** Total units available for a variant across stores, or null when unknown. */
export function totalAvailable(variant) {
  const known = variant.stores.filter((s) => s.available !== null);
  if (!known.length) return null;
  return known.reduce((n, s) => n + s.available, 0);
}

/** Sort listing items. "distance" uses nearest-store distance; unknowns go last. */
export function sortItems(items, sort) {
  const list = [...items];
  const num = (v, fallback) => (v === null || v === undefined ? fallback : v);
  if (sort === "price_asc") list.sort((a, b) => num(a.priceFrom, Infinity) - num(b.priceFrom, Infinity));
  else if (sort === "price_desc") list.sort((a, b) => num(b.priceFrom, -Infinity) - num(a.priceFrom, -Infinity));
  else if (sort === "distance") list.sort((a, b) => num(a.nearest?.distanceKm, Infinity) - num(b.nearest?.distanceKm, Infinity));
  return list;
}

/** Reservation payload from the API, tolerant of naming. */
export function normalizeReservation(r) {
  return {
    id: idOf(r),
    status: r.status ?? "held",
    qty: r.qty ?? r.quantity ?? null,
    productId: r.productId ?? r.product?._id ?? null,
    productName: r.productName ?? r.product?.name ?? "",
    sku: r.sku ?? "",
    size: r.size ?? "",
    color: r.color ?? "",
    storeId: r.storeId ?? r.store?._id ?? null,
    storeName: r.storeName ?? r.store?.name ?? "",
    storeAddress: r.storeAddress ?? r.store?.address ?? "",
    expiresAt: r.expiresAt ?? null,
    createdAt: r.createdAt ?? null,
  };
}
