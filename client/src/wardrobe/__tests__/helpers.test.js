import test from "node:test";
import assert from "node:assert/strict";
import { suggestPattern, crossings } from "../patternHeuristic.js";
import { suggestCategory } from "../classify.js";
import { dominantHex, cropRgba, rgbToHex } from "../colorTools.js";
import { rgbToLab, ciede2000 } from "../../mirror/fidelity/color.js";
import {
  fitWithin, todayIso, addDays, mondayOf, weekDates, inr, costPerWearText, toggleIn,
  emptyForm, formFromItem, validateForm, buildItemPayload, groupByCategory, exportFileName,
} from "../wardrobeMath.js";

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [r, g, b] = fn(x, y);
    const i = (y * w + x) * 4;
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  }
  return d;
}
let seed = 7;
const noise = (amp) => { seed = (seed * 16807) % 2147483647; return ((seed / 2147483647) - 0.5) * amp; };
const navy = [20, 35, 90];
const white = [250, 250, 250];

test("pattern heuristic: solid, stripes and checks are suggested; noise and gradients are not", () => {
  const solid = image(48, 48, () => navy.map((v) => v + noise(4)));
  assert.equal(suggestPattern(solid, 48, 48).pattern, "solid");
  const hStripes = image(48, 48, (x, y) => (Math.floor(y / 4) % 2 ? white : navy));
  const hs = suggestPattern(hStripes, 48, 48);
  assert.equal(hs.pattern, "striped");
  assert.match(hs.reason, /horizontal/);
  const vStripes = image(48, 48, (x) => (Math.floor(x / 4) % 2 ? white : navy));
  assert.equal(suggestPattern(vStripes, 48, 48).pattern, "striped");
  // gingham: horizontal and vertical bands that darken where they overlap
  const mid = [135, 142, 170];
  const checks = image(48, 48, (x, y) => {
    const a = Math.floor(x / 6) % 2 === 0;
    const b = Math.floor(y / 6) % 2 === 0;
    return a && b ? navy : a || b ? mid : white;
  });
  const c = suggestPattern(checks, 48, 48);
  assert.equal(c.pattern, "checked");
  assert.equal(c.confidence, "low", "checks are never high confidence");
  const gradient = image(48, 48, (x) => [40 + x * 3, 40 + x * 3, 90]);
  assert.equal(suggestPattern(gradient, 48, 48), null, "shading is not a pattern");
  const speckle = image(48, 48, () => [Math.abs(noise(255)) * 2, Math.abs(noise(255)) * 2, Math.abs(noise(255)) * 2]);
  assert.equal(suggestPattern(speckle, 48, 48), null, "random texture is left for the user");
  assert.equal(suggestPattern(new Uint8ClampedArray(4), 1, 1), null);
  assert.ok(crossings([0, 10, 0, 10, 0, 10, 0, 10]) >= 6);
  assert.ok(crossings([1, 2, 3, 4, 5, 6]) <= 1, "a ramp crosses at most once");
});

test("category suggestion: only a confident, large shirt/top box; everything else is asked", () => {
  const box = { x: 10, y: 10, w: 400, h: 500, score: 0.82, classId: 0 };
  const s = suggestCategory([box], 800, 800);
  assert.equal(s.category, "top");
  assert.equal(s.subtype, "shirt");
  assert.match(s.reason, /82%/);
  assert.equal(suggestCategory([{ ...box, classId: 1 }], 800, 800).subtype, "");
  assert.equal(suggestCategory([{ ...box, score: 0.55 }], 800, 800), null, "not confident");
  assert.equal(suggestCategory([{ ...box, w: 40, h: 40 }], 800, 800), null, "too small to be the garment");
  assert.equal(suggestCategory([], 800, 800), null);
  assert.equal(suggestCategory(null, 800, 800), null);
  assert.equal(suggestCategory([box, { ...box, score: 0.9, classId: 1 }], 800, 800).confidence, 0.9);
});

test("dominant colour: reuses the LAB k-means and ignores a white background", () => {
  const w = 40;
  const h = 40;
  const img = image(w, h, (x, y) => (x < 6 || x >= 34 || y < 6 || y >= 34 ? [255, 255, 255] : navy));
  const r = dominantHex(img, w, h);
  assert.ok(ciede2000(rgbToLab(...navy), r.lab) < 6, `got ${r.hex}`);
  assert.match(r.hex, /^#[0-9a-f]{6}$/);
  // a box restricts the search to the garment even when most of the frame is another colour
  const two = image(40, 40, (x) => (x < 20 ? [200, 30, 40] : [30, 140, 70]));
  const right = dominantHex(two, 40, 40, { box: { x: 20, y: 0, w: 20, h: 40 } });
  assert.ok(ciede2000(rgbToLab(30, 140, 70), right.lab) < 6);
  assert.equal(cropRgba(two, 40, 40, { x: 0, y: 0, w: 2, h: 2 }), null);
  assert.equal(cropRgba(two, 40, 40, { x: 30, y: 30, w: 50, h: 50 }).w, 10, "box is clamped to the image");
  assert.equal(rgbToHex([255, 0, 128]), "#ff0080");
  assert.equal(dominantHex(new Uint8ClampedArray(0), 0, 0), null);
});

test("maths: photo fitting, dates, rupee formatting and cost-per-wear wording", () => {
  assert.deepEqual(fitWithin(4000, 3000, 800), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(300, 200, 800), { width: 300, height: 200 }, "never upscales");
  assert.equal(todayIso(new Date(2026, 11, 5, 23, 30)), "2026-12-05", "local day");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(mondayOf("2026-12-19"), "2026-12-14");
  assert.equal(mondayOf("2026-12-14"), "2026-12-14");
  assert.equal(mondayOf("2026-12-20"), "2026-12-14", "Sunday belongs to the week before");
  assert.deepEqual(weekDates("2026-12-14").slice(-1), ["2026-12-20"]);
  assert.equal(inr(1500), "₹1,500");
  assert.equal(inr(99.5), "₹99.50");
  assert.equal(inr(NaN), "—");
  assert.equal(costPerWearText({ costInr: null, wears: 3 }), "No cost entered");
  assert.equal(costPerWearText({ costInr: 1200, wears: 0, costPerWear: null }), "Log a wear to see cost per wear");
  assert.equal(costPerWearText({ costInr: 1200, wears: 4, costPerWear: 300 }), "₹300 per wear · 4 wears");
  assert.equal(costPerWearText({ costInr: 1200, wears: 1, costPerWear: 1200 }), "₹1,200 per wear · 1 wear");
  assert.deepEqual(toggleIn(["a"], "b"), ["a", "b"]);
  assert.deepEqual(toggleIn(["a", "b"], "a"), ["b"]);
  assert.match(exportFileName(new Date(2026, 0, 2)), /styllo-wardrobe-2026-01-02\.json/);
});

test("item form: validation, payload shape and round trip", () => {
  const f = emptyForm();
  assert.equal(validateForm(f).category, "Choose a category.");
  f.category = "top";
  f.costInr = "-3";
  assert.ok(validateForm(f).costInr);
  f.costInr = "";
  assert.deepEqual(validateForm(f), {});
  f.colors = ["navy"];
  assert.ok(validateForm(f).colors);
  f.colors = ["#14235a"];
  f.name = "  My shirt ";
  f.pattern = "striped";
  f.patternSource = "suggested";
  f.fabric = " ";
  f.costInr = "1500";
  const p = buildItemPayload(f, { image: "AAA", thumb: "BBB" });
  assert.equal(p.name, "My shirt");
  assert.equal(p.fabric, "unknown", "fabric is only what the user typed");
  assert.equal(p.costInr, 1500);
  assert.equal(p.patternSource, "suggested");
  assert.equal(p.image, "AAA");
  assert.equal(buildItemPayload(f).image, undefined, "no photo, no image keys");
  assert.equal(buildItemPayload({ ...f, pattern: "unknown" }).patternSource, "unknown");
  assert.equal(buildItemPayload({ ...f, costInr: "" }).costInr, null);
  const back = formFromItem({ name: "N", category: "top", subtype: "shirt", colors: [{ hex: "#14235a" }], pattern: "solid", fabric: "unknown", costInr: 10, occasions: ["work"], seasons: [], favorite: true });
  assert.equal(back.fabric, "");
  assert.equal(back.costInr, "10");
  assert.deepEqual(back.colors, ["#14235a"]);
  assert.deepEqual(groupByCategory([{ category: "top", id: 1 }, { category: "bottom", id: 2 }, { category: "top", id: 3 }]).top.map((i) => i.id), [1, 3]);
});
