const test = require("node:test");
const assert = require("node:assert/strict");
const { pickTier, priceLine, priceQuote, compareQuotes, totals, taxOn } = require("../quoteMath");

const NOW = new Date("2026-01-10T00:00:00Z");
const rfq = {
  items: [
    { _id: "i1", description: "Shirt", qty: 120, unit: "pcs" },
    { _id: "i2", description: "Trouser", qty: 40, unit: "pcs" },
  ],
};
const q = (over) => ({
  _id: "q",
  supplierId: "s",
  status: "submitted",
  leadTimeDays: 20,
  validUntil: new Date("2026-02-01T00:00:00Z"),
  shippingPaise: 0,
  taxPercent: 0,
  lines: [
    { itemId: "i1", moq: 50, tiers: [{ minQty: 100, unitPricePaise: 9000 }, { minQty: 50, unitPricePaise: 10000 }] },
    { itemId: "i2", moq: 10, tiers: [{ minQty: 10, unitPricePaise: 20000 }] },
  ],
  ...over,
});

test("pickTier: highest tier reached, unsorted input, below every tier", () => {
  const tiers = [{ minQty: 100, unitPricePaise: 9000 }, { minQty: 1, unitPricePaise: 12000 }, { minQty: 50, unitPricePaise: 10000 }];
  assert.equal(pickTier(tiers, 1).unitPricePaise, 12000);
  assert.equal(pickTier(tiers, 49).unitPricePaise, 12000);
  assert.equal(pickTier(tiers, 50).unitPricePaise, 10000);
  assert.equal(pickTier(tiers, 99).unitPricePaise, 10000);
  assert.equal(pickTier(tiers, 100).unitPricePaise, 9000);
  assert.equal(pickTier(tiers, 5000).unitPricePaise, 9000);
  assert.equal(pickTier([{ minQty: 10, unitPricePaise: 1 }], 9), null);
  assert.equal(pickTier([], 5), null);
});

test("landed cost = subtotal + shipping + tax on both, in integer paise", () => {
  // 120 x 90.00 + 40 x 200.00 = 10 800 + 8 000 = 18 800.00 ; + 500.00 shipping = 19 300.00 ; 5% = 965.00
  const r = priceQuote(rfq, q({ shippingPaise: 50000, taxPercent: 5 }), NOW);
  assert.equal(r.subtotalPaise, 1880000);
  assert.equal(r.taxPaise, 96500);
  assert.equal(r.landedTotalPaise, 1880000 + 50000 + 96500);
  assert.equal(r.complete, true);
  assert.equal(r.eligible, true);
  assert.deepEqual(r.lines.map((l) => [l.tierMinQty, l.unitPricePaise]), [[100, 9000], [10, 20000]]);
  assert.equal(taxOn(1000, 12.5), 125);
  assert.deepEqual(totals([{ lineTotalPaise: 100 }, { lineTotalPaise: null }], { shippingPaise: 50, taxPercent: 0 }).landedTotalPaise, 150);
});

test("a missing line, a missing tier and a below-MOQ line are flagged, not invented", () => {
  const missing = priceQuote(rfq, q({ lines: [q().lines[0]] }), NOW);
  assert.equal(missing.complete, false);
  assert.equal(missing.eligible, false);
  assert.deepEqual(missing.lines[1].issues, ["no_line"]);
  assert.equal(missing.lines[1].unitPricePaise, null);

  const noTier = priceLine({ _id: "x", qty: 5, unit: "pcs", description: "d" }, { moq: 1, tiers: [{ minQty: 10, unitPricePaise: 100 }] });
  assert.ok(noTier.issues.includes("no_tier"));
  assert.equal(noTier.lineTotalPaise, null);

  const lowMoq = priceQuote(rfq, q({ lines: [{ itemId: "i1", moq: 500, tiers: [{ minQty: 1, unitPricePaise: 100 }] }, q().lines[1]] }), NOW);
  assert.ok(lowMoq.issues.includes("below_moq"));
  assert.equal(lowMoq.eligible, false);
  assert.equal(lowMoq.lines[0].lineTotalPaise, 12000, "price is still shown, only the ranking is blocked");
});

test("compareQuotes ranks eligible quotes by landed total, ties by lead time, and never ranks ineligible ones", () => {
  const cheapSlow = q({ _id: "a", supplierId: "A", leadTimeDays: 30, shippingPaise: 0 });
  const dearFast = q({ _id: "b", supplierId: "B", leadTimeDays: 5, shippingPaise: 100000 });
  const tieFast = q({ _id: "c", supplierId: "C", leadTimeDays: 10, shippingPaise: 0 });
  const expired = q({ _id: "d", supplierId: "D", validUntil: new Date("2026-01-01T00:00:00Z"), lines: [{ itemId: "i1", moq: 1, tiers: [{ minQty: 1, unitPricePaise: 1 }] }, { itemId: "i2", moq: 1, tiers: [{ minQty: 1, unitPricePaise: 1 }] }] });
  const withdrawn = q({ _id: "e", supplierId: "E", status: "withdrawn" });
  const rows = compareQuotes(rfq, [cheapSlow, dearFast, tieFast, expired, withdrawn], NOW);
  assert.deepEqual(rows.slice(0, 3).map((r) => [r.quoteId, r.rank]), [["c", 1], ["a", 2], ["b", 3]]);
  assert.equal(rows[0].lowestCost, true);
  assert.equal(rows[0].deltaVsBestPaise, 0);
  assert.equal(rows[1].deltaVsBestPaise, 0, "a tie in cost has no delta");
  assert.equal(rows[2].deltaVsBestPaise, 100000);
  assert.equal(rows[2].deltaVsBestPct, Math.round((100000 / 1880000) * 1000) / 10);
  assert.equal(rows.find((r) => r.quoteId === "b").fastest, true);
  const ineligible = rows.filter((r) => r.rank === null);
  assert.deepEqual(ineligible.map((r) => r.quoteId).sort(), ["d", "e"]);
  assert.ok(ineligible.every((r) => !r.lowestCost && !r.fastest));
  assert.ok(rows.find((r) => r.quoteId === "d").issues.includes("expired"), "even a tiny price is not ranked once expired");
  assert.deepEqual(compareQuotes(rfq, [], NOW), []);
});
