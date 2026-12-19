const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../analysis");
const { cleanColors } = require("../validate");
const { ciede2000, describeLab, hexToLab } = require("../colorMath");
const { sanitizeJpeg, cleanJpegBase64 } = require("../jpeg");
const { harmony, roleOf } = require("../harmony");
const { makeJpeg, b64 } = require("./harness");

let n = 0;
const id = () => (++n).toString(16).padStart(24, "0");
function mk(category, subtype, hex, extra = {}) {
  return { _id: id(), category, subtype, colors: cleanColors([hex]), pattern: "solid", occasions: [], seasons: [], wearLog: [], fabric: "unknown", createdAt: new Date("2026-01-01"), ...extra };
}

test("colour maths: CIEDE2000 matches the Sharma reference pair and families are sensible", () => {
  assert.ok(Math.abs(ciede2000([50, 2.6772, -79.7751], [50, 0, -82.7485]) - 2.0425) < 0.001);
  const fam = (hex) => describeLab(hexToLab(hex)).family;
  assert.equal(fam("#ffffff"), "white");
  assert.equal(fam("#111111"), "black");
  assert.equal(fam("#14235a"), "navy");
  assert.equal(fam("#c82328"), "red");
  assert.equal(fam("#d7c3a0"), "beige");
  assert.equal(fam("#808080"), "grey");
  assert.equal(fam("#2e7d32"), "green");
});

test("jpeg: metadata segments are stripped and bad input is rejected", () => {
  const raw = makeJpeg({ exif: true, bytes: 200 });
  assert.ok(raw.includes(Buffer.from("GPSLatitude")));
  const { buffer, width, height } = sanitizeJpeg(raw, { maxEdge: 1024, label: "image" });
  assert.equal(width, 600);
  assert.equal(height, 800);
  assert.ok(!buffer.includes(Buffer.from("GPSLatitude")));
  assert.ok(!buffer.includes(Buffer.from("SecretCam")));
  assert.ok(!buffer.includes(Buffer.from("personal text")));
  assert.ok(buffer.includes(Buffer.from("JFIF")));
  assert.equal(buffer[buffer.length - 1], 0xd9);
  assert.throws(() => sanitizeJpeg(Buffer.from("not a jpeg at all"), { maxEdge: 1024, label: "image" }), /not a JPEG/);
  assert.throws(() => sanitizeJpeg(makeJpeg({ w: 3000, h: 100 }), { maxEdge: 1024, label: "image" }), /too large in pixels/);
  assert.throws(() => cleanJpegBase64("data:image/png;base64,AAAA", { maxBytes: 1000, label: "image" }), /JPEG/);
  assert.throws(() => cleanJpegBase64(b64(makeJpeg({ bytes: 5000 })), { maxBytes: 1000, label: "image" }), /too large/);
  assert.throws(() => cleanJpegBase64("%%%not-base64", { maxBytes: 1000, label: "image" }), /base64/);
});

test("cost per wear: no ratio at zero wears, exact otherwise", () => {
  const item = mk("top", "shirt", "#14235a", { costInr: 1200 });
  assert.equal(A.costPerWear(item), null);
  item.wearLog = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  assert.equal(A.costPerWear(item), 300);
  item.wearLog = ["2026-12-01", "2026-12-02", "2026-12-03"];
  assert.equal(A.costPerWear(item), 400);
  assert.equal(A.costPerWear(mk("top", "shirt", "#14235a", { wearLog: ["2026-12-01"] })), null, "no cost entered");
  const sum = A.costSummary([item, mk("top", "shirt", "#111111")]);
  assert.equal(sum.itemsWithCost, 1);
  assert.equal(sum.itemsWithoutCost, 1);
  assert.equal(sum.totalSpendInr, 1200);
});

test("duplicates: same category + pattern + dE<5; dismissed pairs are hidden", () => {
  const a = mk("top", "shirt", "#14235a");
  const b = mk("top", "shirt", "#15245b");
  const farColour = mk("top", "shirt", "#2a3f8f");
  const otherPattern = mk("top", "shirt", "#14235a", { pattern: "striped" });
  const otherCategory = mk("bottom", "trousers", "#14235a");
  const pairs = A.findDuplicates([a, b, farColour, otherPattern, otherCategory]);
  assert.equal(pairs.length, 1);
  assert.deepEqual([pairs[0].a.id, pairs[0].b.id].sort(), [a._id, b._id].sort());
  assert.ok(pairs[0].deltaE < 5);
  assert.ok(pairs[0].reasons.some((r) => /Same category/.test(r)));
  assert.ok(pairs[0].reasons.some((r) => /Same pattern \(solid\)/.test(r)));
  assert.equal(A.findDuplicates([a, b], new Set([A.pairKey(a._id, b._id)])).length, 0);
  assert.ok(ciede2000(a.colors[0].lab, farColour.colors[0].lab) >= 5);
});

test("combinations: counts are exact and every combo lists real ids", () => {
  const t1 = mk("top", "shirt", "#ffffff");
  const t2 = mk("top", "t-shirt", "#14235a");
  const b1 = mk("bottom", "trousers", "#111111");
  const b2 = mk("bottom", "jeans", "#d7c3a0");
  const f1 = mk("footwear", "sneakers", "#ffffff");
  const items = [t1, t2, b1, b2, f1];
  const r = A.combinations(items);
  assert.equal(r.topBottomCombos, 4);
  assert.equal(r.withFootwearCombos, 4);
  assert.equal(r.combos.length, 4);
  const ids = new Set(items.map((i) => i._id));
  for (const c of r.combos) {
    assert.ok(ids.has(c.topId) && ids.has(c.bottomId));
    c.footwearIds.forEach((f) => assert.ok(ids.has(f)));
  }
  // no footwear at all: pairs only
  assert.equal(A.combinations([t1, t2, b1, b2]).withFootwearCombos, 0);
  // colour clash and occasion mismatch remove pairs
  const yellow = mk("top", "shirt", "#ffeb3b");
  const red = mk("bottom", "chinos", "#c82328");
  assert.equal(A.combinations([yellow, red]).topBottomCombos, 0);
  const formal = mk("top", "shirt", "#ffffff", { occasions: ["formal"] });
  const gym = mk("bottom", "shorts", "#111111", { occasions: ["sports"] });
  assert.equal(A.combinations([formal, gym]).topBottomCombos, 0);
  const set = mk("ethnic", "saree", "#c82328");
  assert.equal(roleOf(set), "set");
  assert.equal(A.combinations([set, f1]).topBottomCombos, 1);
});

test("combinations: two patterns together do not count unless both are neutral", () => {
  const striped = mk("top", "shirt", "#c82328", { pattern: "striped" });
  const checked = mk("bottom", "trousers", "#2e7d32", { pattern: "checked" });
  assert.equal(A.combinations([striped, checked]).topBottomCombos, 0);
  assert.equal(harmony(striped, checked).clash, true);
  const blackStripe = mk("top", "shirt", "#111111", { pattern: "striped" });
  const greyCheck = mk("bottom", "trousers", "#808080", { pattern: "checked" });
  assert.equal(A.combinations([blackStripe, greyCheck]).topBottomCombos, 1);
});

test("essentials: only absent items are reported", () => {
  const none = A.missingEssentials([]);
  assert.equal(none.missing.length, A.ESSENTIALS.length);
  const have = A.missingEssentials([mk("top", "shirt", "#ffffff"), mk("outerwear", "jacket", "#111111"), mk("footwear", "sneakers", "#ffffff")]);
  const miss = have.missing.map((m) => m.id);
  assert.ok(!miss.includes("white-top"));
  assert.ok(!miss.includes("layer"));
  assert.ok(!miss.includes("everyday-footwear"));
  assert.ok(miss.includes("dark-bottom"));
  assert.ok(miss.includes("smart-footwear"));
});

test("compatibility: matches reference only wardrobe ids; clashes are not offered", () => {
  const bottoms = [mk("bottom", "chinos", "#d7c3a0"), mk("bottom", "jeans", "#111111"), mk("bottom", "trousers", "#c82328")];
  const shoes = [mk("footwear", "loafers", "#6b4423")];
  const items = [...bottoms, ...shoes];
  const subject = { category: "top", subtype: "shirt", colors: cleanColors(["#ffeb3b"]), pattern: "solid", occasions: [], seasons: [] };
  const r = A.compatibility(items, subject);
  const ids = new Set(items.map((i) => i._id));
  const flat = [...Object.values(r.matches).flat(), ...r.avoid];
  assert.ok(flat.length > 0);
  for (const m of flat) assert.ok(ids.has(m.id), "only actual wardrobe ids");
  assert.ok(r.matches.bottom.every((m) => m.id !== bottoms[2]._id), "yellow with red clashes");
  assert.ok(r.avoid.some((m) => m.id === bottoms[2]._id));
  assert.ok(r.matches.bottom[0].reasons.length > 0);
  for (const l of r.looks) l.itemIds.forEach((x) => assert.ok(ids.has(x)));
  // empty wardrobe: nothing invented
  const empty = A.compatibility([], subject);
  assert.deepEqual(empty.matches, {});
  assert.deepEqual(empty.looks, []);
  assert.ok(empty.missingRoles.includes("bottom"));
});

test("packing: item limit, days and laundry are respected", () => {
  const items = [];
  for (let i = 0; i < 8; i++) items.push(mk("top", "shirt", ["#ffffff", "#14235a", "#d7c3a0", "#111111", "#808080", "#2e7d32", "#c82328", "#d7c3a0"][i]));
  for (const hex of ["#111111", "#d7c3a0", "#14235a"]) items.push(mk("bottom", "trousers", hex));
  items.push(mk("footwear", "sneakers", "#ffffff"), mk("footwear", "loafers", "#6b4423"));
  items.push(mk("outerwear", "jacket", "#111111"), mk("outerwear", "cardigan", "#808080"));
  const ids = new Set(items.map((i) => i._id));
  for (const [days, maxItems, laundry] of [[7, 5, false], [7, 12, true], [3, 4, false], [10, 3, false], [14, 40, true], [1, 1, false]]) {
    const r = A.packingPlan(items, { days, maxItems, laundry, tempC: 8 });
    assert.ok(r.itemIds.length <= maxItems, `limit ${maxItems} for ${days}d (got ${r.itemIds.length})`);
    r.itemIds.forEach((x) => assert.ok(ids.has(x)));
    r.outfits.forEach((o) => o.itemIds.forEach((x) => assert.ok(r.itemIds.includes(x), "outfits use packed items only")));
    assert.equal(r.outfitsNeeded, laundry ? Math.ceil(days / 2) : days);
    assert.ok(r.outfitsPlanned <= r.outfitsNeeded);
  }
  const tight = A.packingPlan(items, { days: 7, maxItems: 5, laundry: false });
  assert.ok(tight.warnings.some((w) => /item limit/i.test(w)));
  const wash = A.packingPlan(items, { days: 7, maxItems: 12, laundry: true });
  const noWash = A.packingPlan(items, { days: 7, maxItems: 12, laundry: false });
  assert.ok(wash.outfitsNeeded < noWash.outfitsNeeded);
  assert.ok(wash.assumptions.some((a) => /wash once/.test(a)));
  const cold = A.packingPlan(items, { days: 4, maxItems: 12, tempC: 3 });
  assert.ok(cold.items.some((i) => i.category === "outerwear"), "cold trips pack a layer");
  const lacking = A.packingPlan(items.filter((i) => i.category !== "footwear"), { days: 4, maxItems: 12 });
  assert.ok(lacking.shortfalls.some((s) => s.role === "footwear"));
});

test("capsule: respects the item limit and builds outfits from chosen ids", () => {
  const items = [mk("top", "shirt", "#ffffff"), mk("top", "t-shirt", "#14235a"), mk("top", "polo", "#c82328"), mk("bottom", "jeans", "#111111"), mk("bottom", "chinos", "#d7c3a0"), mk("footwear", "sneakers", "#ffffff"), mk("outerwear", "jacket", "#111111")];
  const r = A.capsule(items, { maxItems: 4 });
  assert.ok(r.itemIds.length <= 4);
  assert.ok(r.outfits.topBottomCombos >= 1);
  const ids = new Set(items.map((i) => i._id));
  r.itemIds.forEach((x) => assert.ok(ids.has(x)));
  assert.deepEqual(A.capsule([], { maxItems: 5 }).itemIds, []);
});

test("weather tips come only from user-entered conditions", () => {
  const items = [mk("outerwear", "jacket", "#111111", { seasons: ["winter"] }), mk("footwear", "sneakers", "#ffffff"), mk("top", "t-shirt", "#ffffff", { fabric: "cotton" })];
  assert.deepEqual(A.weatherTips(items, {}).tips, []);
  const cold = A.weatherTips(items, { tempC: 5, conditions: ["rain"] });
  assert.ok(cold.tips.length >= 2);
  assert.equal(cold.source, "user-entered");
  assert.ok(cold.tips.some((t) => t.itemIds.includes(items[0]._id)));
  const ids = new Set(items.map((i) => i._id));
  cold.tips.forEach((t) => t.itemIds.forEach((x) => assert.ok(ids.has(x))));
});

test("sustainability: facts only (wears, never worn, underused)", () => {
  const now = new Date("2026-12-19T00:00:00Z");
  const old = (extra) => mk("top", "shirt", "#14235a", { createdAt: new Date("2026-01-01"), ...extra });
  const worn = old({ wearLog: ["2026-12-10", "2026-12-12"] });
  const stale = old({ wearLog: ["2026-02-01"] });
  const never = old();
  const fresh = old({ createdAt: new Date("2026-12-10") });
  const s = A.sustainability([worn, stale, never, fresh], now);
  assert.equal(s.totalWears, 3);
  assert.equal(s.itemsNeverWorn, 2);
  assert.deepEqual(s.underused.map((u) => u.id).sort(), [stale._id, never._id].sort());
  assert.equal(s.mostWorn[0].id, worn._id);
});
