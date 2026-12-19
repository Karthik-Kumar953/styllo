/**
 * Pure quotation math. All money is integer paise. Nothing here estimates or
 * invents a number: a line with no applicable price tier is reported as
 * unpriced and makes the quote non-comparable.
 *
 * Landed cost of a quote for an RFQ:
 *   subtotal = sum over items of qty * (unit price of the highest tier with minQty <= qty)
 *   taxable  = subtotal + shipping
 *   tax      = round(taxable * taxPercent / 100)          (taxPercent is declared by the supplier)
 *   landed   = taxable + tax
 */

/** Highest tier whose minQty <= qty, or null when qty is below every tier. Tiers need not be sorted. */
function pickTier(tiers, qty) {
  let best = null;
  for (const t of tiers || []) {
    if (t.minQty <= qty && (!best || t.minQty > best.minQty)) best = t;
  }
  return best;
}

/**
 * Price one RFQ item against one quote line.
 * issues: "no_line" (supplier did not quote it), "below_moq", "no_tier".
 */
function priceLine(item, line) {
  const base = { itemId: item._id, description: item.description, qty: item.qty, unit: item.unit, moq: null, unitPricePaise: null, tierMinQty: null, lineTotalPaise: null, issues: [] };
  if (!line) return { ...base, issues: ["no_line"] };
  const out = { ...base, moq: line.moq };
  if (item.qty < line.moq) out.issues.push("below_moq");
  const tier = pickTier(line.tiers, item.qty);
  if (!tier) {
    out.issues.push("no_tier");
    return out;
  }
  out.unitPricePaise = tier.unitPricePaise;
  out.tierMinQty = tier.minQty;
  out.lineTotalPaise = tier.unitPricePaise * item.qty;
  return out;
}

const taxOn = (taxablePaise, taxPercent) => Math.round((taxablePaise * (taxPercent || 0)) / 100);

/** Totals for a set of priced lines. Unpriced lines are excluded from the sum (and flagged by the caller). */
function totals(pricedLines, { shippingPaise = 0, taxPercent = 0 } = {}) {
  const subtotalPaise = pricedLines.reduce((s, l) => s + (l.lineTotalPaise || 0), 0);
  const taxablePaise = subtotalPaise + shippingPaise;
  const taxPaise = taxOn(taxablePaise, taxPercent);
  return { subtotalPaise, shippingPaise, taxPercent, taxPaise, landedTotalPaise: taxablePaise + taxPaise };
}

/** Price a whole quote against an RFQ. */
function priceQuote(rfq, quote, now = new Date()) {
  const byItem = new Map((quote.lines || []).map((l) => [l.itemId, l]));
  const lines = rfq.items.map((item) => priceLine(item, byItem.get(item._id)));
  const t = totals(lines, { shippingPaise: quote.shippingPaise || 0, taxPercent: quote.taxPercent || 0 });
  const issues = [];
  const unpriced = lines.filter((l) => l.lineTotalPaise === null);
  const complete = unpriced.length === 0;
  const moqOk = lines.every((l) => !l.issues.includes("below_moq"));
  if (!complete) issues.push("incomplete");
  if (!moqOk) issues.push("below_moq");
  const expired = quote.validUntil ? new Date(quote.validUntil).getTime() < now.getTime() : false;
  if (expired) issues.push("expired");
  if (quote.status === "withdrawn") issues.push("withdrawn");
  return { lines, ...t, complete, expired, eligible: issues.length === 0 && quote.status !== "rejected", issues };
}

/**
 * Compare quotes: rank the eligible ones (complete, MOQ met, not expired, not
 * withdrawn) by landed total, ties broken by lead time. Ineligible quotes are
 * still listed with their reasons but never ranked or badged.
 */
function compareQuotes(rfq, quotes, now = new Date()) {
  const rows = quotes.map((q) => ({
    quoteId: q._id,
    supplierId: q.supplierId,
    status: q.status,
    leadTimeDays: q.leadTimeDays,
    validUntil: q.validUntil,
    notes: q.notes || "",
    ...priceQuote(rfq, q, now),
  }));
  const eligible = rows.filter((r) => r.eligible).sort((a, b) => a.landedTotalPaise - b.landedTotalPaise || a.leadTimeDays - b.leadTimeDays);
  const best = eligible[0];
  eligible.forEach((r, i) => {
    r.rank = i + 1;
    r.deltaVsBestPaise = r.landedTotalPaise - best.landedTotalPaise;
    r.deltaVsBestPct = best.landedTotalPaise > 0 ? Math.round((r.deltaVsBestPaise / best.landedTotalPaise) * 1000) / 10 : 0;
  });
  const fastest = eligible.length ? Math.min(...eligible.map((r) => r.leadTimeDays)) : null;
  for (const r of rows) {
    if (!r.eligible) {
      r.rank = null;
      r.deltaVsBestPaise = null;
      r.deltaVsBestPct = null;
    }
    r.lowestCost = Boolean(r.eligible && r === best);
    r.fastest = Boolean(r.eligible && r.leadTimeDays === fastest);
  }
  rows.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9));
  return rows;
}

module.exports = { pickTier, priceLine, priceQuote, totals, taxOn, compareQuotes };
