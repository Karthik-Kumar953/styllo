/**
 * Read /api/merchant/analytics defensively. Only numbers the server actually
 * sent are shown; anything absent stays `null` ("No data yet"), never 0.
 */
const ALIASES = {
  views: ["views", "productViews", "product_views", "view"],
  tryOns: ["tryOns", "try_ons", "trials", "tryons", "trial", "try_on"],
  reservations: ["reservations", "reservationCount", "reserved"],
  collected: ["collected", "collections", "pickedUp"],
};

function num(v) {
  if (typeof v === "number" && Number.isFinite(v) && v >= 0) return v;
  if (v && typeof v === "object") {
    for (const k of ["count", "total", "value"]) if (typeof v[k] === "number" && Number.isFinite(v[k])) return v[k];
  }
  return null;
}

function pick(sources, names) {
  for (const src of sources) {
    if (!src || typeof src !== "object") continue;
    for (const n of names) {
      const v = num(src[n]);
      if (v !== null) return v;
    }
  }
  return null;
}

export function readAnalytics(data) {
  const d = data?.analytics ?? data ?? {};
  const sources = [d, d.totals, d.summary, d.counts].filter(Boolean);
  const cards = [
    { key: "views", label: "Product views", value: pick(sources, ALIASES.views) },
    { key: "tryOns", label: "Mirror try-ons", value: pick(sources, ALIASES.tryOns) },
    { key: "reservations", label: "Reservations", value: pick(sources, ALIASES.reservations) },
    { key: "collected", label: "Collected", value: pick(sources, ALIASES.collected) },
  ];
  const rows = d.byProduct ?? d.topProducts ?? d.products ?? [];
  const topProducts = Array.isArray(rows)
    ? rows.map((r) => ({
        id: r.productId ?? r._id ?? r.id,
        name: r.name ?? r.productName ?? "Product",
        views: pick([r], ALIASES.views),
        tryOns: pick([r], ALIASES.tryOns),
        reservations: pick([r], ALIASES.reservations),
        collected: pick([r], ALIASES.collected),
      }))
    : [];
  const hasAnyData = cards.some((c) => c.value !== null && c.value > 0) || topProducts.length > 0;
  return { cards, topProducts, hasAnyData };
}
