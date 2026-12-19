const { DAY_MS } = require("./util");

const WINDOW_DAYS = 30;
const MIN_SALES_MOVEMENTS = 5;
const MIN_LEDGER_DAYS = 7;

/**
 * Pure reorder math. A "sale" is a stock_out movement; manual adjustments,
 * damage, returns and transfers are not sales.
 *
 * avgDailySales = units sold in the last 30 days / observed days, where
 * observed days = min(30, days since the merchant's first ledger entry).
 * suggestedQty  = max(0, ceil(avgDailySales * leadTimeDays - available)).
 *
 * With fewer than 5 sale movements, or a ledger younger than 7 days, the
 * variant is reported as "insufficient_data" and no quantity is suggested.
 */
function computeReorderSuggestions({ variants, products, inventoryRows, movements, earliestMovementAt, now, leadTimeDays = 7 }) {
  const nowMs = now.getTime();
  const since = nowMs - WINDOW_DAYS * DAY_MS;
  const productById = new Map(products.map((p) => [p._id, p]));
  const availableByVariant = new Map();
  const thresholdByVariant = new Map();
  for (const r of inventoryRows) {
    availableByVariant.set(r.variantId, (availableByVariant.get(r.variantId) || 0) + Math.max(0, r.onHand - r.reserved));
    thresholdByVariant.set(r.variantId, Math.max(thresholdByVariant.get(r.variantId) || 0, r.lowStockThreshold || 0));
  }
  const sold = new Map();
  for (const m of movements) {
    if (m.reason !== "stock_out" || m.delta >= 0 || m.createdAt.getTime() < since) continue;
    const s = sold.get(m.variantId) || { units: 0, count: 0 };
    s.units += -m.delta;
    s.count += 1;
    sold.set(m.variantId, s);
  }
  const ledgerDays = earliestMovementAt ? (nowMs - earliestMovementAt.getTime()) / DAY_MS : 0;
  const observedDays = Math.min(WINDOW_DAYS, Math.max(1, Math.ceil(ledgerDays)));

  const items = variants
    .filter((v) => availableByVariant.has(v._id) || sold.has(v._id))
    .map((v) => {
      const p = productById.get(v.productId);
      const available = availableByVariant.get(v._id) || 0;
      const s = sold.get(v._id) || { units: 0, count: 0 };
      const base = {
        variantId: v._id,
        productId: v.productId,
        sku: v.sku,
        productName: p ? p.name : "",
        size: v.size || "",
        color: v.color || "",
        available,
        lowStock: available <= (thresholdByVariant.get(v._id) ?? 3),
        unitsSold30d: s.units,
        salesMovements30d: s.count,
        leadTimeDays,
        observedDays,
      };
      if (s.count < MIN_SALES_MOVEMENTS || ledgerDays < MIN_LEDGER_DAYS) {
        return {
          ...base,
          status: "insufficient_data",
          avgDailySales: null,
          suggestedQty: null,
          reason: `Not enough recorded sales to estimate demand (needs at least ${MIN_SALES_MOVEMENTS} sales over ${MIN_LEDGER_DAYS}+ days of history).`,
        };
      }
      const avg = s.units / observedDays;
      const suggestedQty = Math.max(0, Math.ceil(avg * leadTimeDays - available));
      return {
        ...base,
        status: suggestedQty > 0 ? "reorder" : "ok",
        avgDailySales: Math.round(avg * 100) / 100,
        suggestedQty,
        reason:
          suggestedQty > 0
            ? `Averaging ${avg.toFixed(2)} sold per day; ${leadTimeDays}-day lead time needs ${Math.ceil(avg * leadTimeDays)} but ${available} available.`
            : `${available} available covers the ${leadTimeDays}-day lead time at ${avg.toFixed(2)} sold per day.`,
      };
    });
  const rank = { reorder: 0, ok: 1, insufficient_data: 2 };
  items.sort((a, b) => rank[a.status] - rank[b.status] || (b.suggestedQty || 0) - (a.suggestedQty || 0) || a.sku.localeCompare(b.sku));
  return items;
}

module.exports = { computeReorderSuggestions, WINDOW_DAYS, MIN_SALES_MOVEMENTS, MIN_LEDGER_DAYS };
