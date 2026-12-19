import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyCandidates, protectedRegions, selectPair } from "../selectPair.js";
import { clampEdit, deriveCrops, manualDefaultCrops, sourceToView, validateCrops, viewToSource } from "../deriveCrops.js";

const W = 1280;
const H = 720;

/**
 * Landmarks chosen so the protected torso is exactly x=130–480, y=200–650
 * (shoulders 163.87–446.13, shoulderY 233.87, hips at y 616.13, margin 12%).
 */
function person({ mirrored = false, vis = 0.95 } = {}) {
  const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.05 }));
  const put = (i, px, py, v = vis) => {
    lm[i] = { x: (mirrored ? W - px : px) / W, y: py / H, visibility: v };
  };
  put(0, 305, 140); // nose
  put(1, 290, 120); put(2, 282, 120); put(3, 274, 121);
  put(4, 320, 120); put(5, 328, 120); put(6, 336, 121);
  put(7, 262, 130); put(8, 348, 130); // ears
  put(11, 446.13, 233.87); put(12, 163.87, 233.87); // shoulders
  put(23, 410, 616.13); put(24, 200, 616.13); // hips
  return lm;
}
const mirrorBox = (b) => ({ ...b, x: W - (b.x + b.w) });
const box = (x0, y0, x1, y1, score = 0.8, classId = 0) => ({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, score, classId });

const WORN = box(145, 215, 475, 625, 0.95, 1);
const SEPARATE = box(735, 150, 1160, 620, 0.62, 0);
const near = (a, b, tol = 0.6) => Math.abs(a - b) <= tol;

test("protected torso matches the worked example", () => {
  const r = protectedRegions(person(), W, H);
  assert.ok(near(r.torso.x, 130) && near(r.torso.x + r.torso.w, 480), JSON.stringify(r.torso));
  assert.ok(near(r.torso.y, 200) && near(r.torso.y + r.torso.h, 650), JSON.stringify(r.torso));
  assert.ok(r.head.y < 120 && r.head.y + r.head.h <= 233.87 + 1, "head sits above the shoulders");
});

test("chooses the separate shirt over a higher-scoring worn top, on both sides", () => {
  const d = selectPair({ poses: [person()], boxes: [WORN, SEPARATE], width: W, height: H });
  assert.equal(d.status, "accept");
  assert.deepEqual([d.garment.x, d.garment.y, d.garment.w, d.garment.h], [735, 150, 425, 470]);
  assert.equal(d.candidates.find((c) => c.x === 145).kind, "worn");

  // Mirror everything: x' = width − original right edge.
  const m = selectPair({ poses: [person({ mirrored: true })], boxes: [mirrorBox(WORN), mirrorBox(SEPARATE)], width: W, height: H });
  assert.equal(m.status, "accept");
  assert.deepEqual([m.garment.x, m.garment.w], [120, 425]);
  assert.equal(m.garment.side, "left");
});

test("worn-only, covering, invalid, low-confidence and missing inputs are rejected with reasons", () => {
  const p = [person()];
  const pick = (boxes, poses = p) => selectPair({ poses, boxes, width: W, height: H }).code;
  assert.equal(pick([box(250, 300, 360, 450, 0.9, 1)]), "WORN_ONLY", "small top fully inside the torso");
  assert.equal(pick([WORN]), "WORN_ONLY");
  assert.equal(pick([box(50, 0, 1000, 700, 0.9)]), "TOP_OVER_BODY", "huge box covering head and torso");
  assert.equal(pick([box(400, 200, 700, 600, 0.9)]), "TOP_OVER_BODY", "shirt held over the torso edge");
  assert.equal(pick([{ x: NaN, y: 0, w: 10, h: 10, score: 0.9, classId: 0 }, box(800, 100, 800, 500)]), "NO_SEPARATE_TOP", "invalid and zero-area");
  assert.equal(pick([{ ...SEPARATE, score: 0.4 }]), "NO_SEPARATE_TOP", "low confidence");
  assert.equal(pick([{ ...SEPARATE, classId: 24 }]), "NO_SEPARATE_TOP", "a bag is not a top");
  assert.equal(pick([SEPARATE], []), "NO_PERSON");
  assert.equal(pick([SEPARATE], [person(), person({ mirrored: true })]), "MULTIPLE_PEOPLE");
  assert.equal(pick([SEPARATE], [person({ vis: 0.55 })]), "TORSO_UNCLEAR");
  assert.equal(selectPair({ poses: null, boxes: null, width: W, height: H }).code, "MODEL_UNAVAILABLE");
});

test("duplicates merge, two distinct tops ask for one, edges and size give recapture hints", () => {
  const p = [person()];
  const pick = (boxes) => selectPair({ poses: p, boxes, width: W, height: H });
  const dup = pick([SEPARATE, { ...SEPARATE, x: 740, y: 155, score: 0.7, classId: 1 }]);
  assert.equal(dup.status, "accept");
  assert.equal(dup.garment.score, 0.7, "keeps the better of two labels on one item");
  assert.equal(pick([box(640, 150, 840, 550), box(960, 150, 1180, 550)]).code, "MULTIPLE_TOPS");
  assert.equal(pick([box(1000, 150, 1290, 600)]).code, "MOVE_BACK", "crosses the right edge");
  assert.equal(pick([box(800, 200, 950, 330)]).code, "LOW_DETAIL", "too small to keep detail");
});

test("source mismatch is rejected", () => {
  const d = selectPair({ poses: [person()], boxes: [SEPARATE], width: W, height: H, sourceId: "s2", observationSourceId: "s1" });
  assert.equal(d.code, "SOURCE_MISMATCH");
});

test("crops respect a separation line between body and shirt", () => {
  const d = selectPair({ poses: [person()], boxes: [WORN, SEPARATE], width: W, height: H });
  const c = deriveCrops(d, W, H);
  assert.equal(c.status, "accept");
  assert.ok(near(c.separation, 607.5, 1), `separation ${c.separation}`);
  assert.ok(c.person.x + c.person.w <= c.separation + 1, "portrait stays left of the line");
  assert.ok(c.garment.x >= c.separation - 1, "shirt crop stays right of the line");
  // ~8% padding around the shirt where there is room.
  assert.equal(c.garment.x, 701);
  assert.equal(c.garment.y, 112);
  assert.ok(near(c.garment.x + c.garment.w, 1194, 1));
  // Portrait keeps the whole head and both shoulders.
  assert.equal(c.person.y, 0);
  assert.ok(c.person.x <= 130 && c.person.x + c.person.w >= 480);

  // Mirrored scene gives the mirrored crops.
  const m = deriveCrops(selectPair({ poses: [person({ mirrored: true })], boxes: [mirrorBox(SEPARATE)], width: W, height: H }), W, H);
  assert.equal(m.status, "accept");
  assert.equal(m.garmentSide, "left");
  assert.ok(near(m.garment.x, W - 1194, 1));
});

test("a shirt touching the body is a crop conflict", () => {
  const d = selectPair({ poses: [person()], boxes: [box(470, 150, 900, 620)], width: W, height: H });
  assert.equal(d.status, "accept", "detected as separate…");
  assert.equal(deriveCrops(d, W, H).code, "CROP_CONFLICT", "…but there's no gap to split");
});

test("validateCrops checks size, bounds, overlap and protected regions", () => {
  const regions = protectedRegions(person(), W, H);
  assert.equal(validateCrops({ person: { x: 0, y: 0, w: 600, h: 700 }, garment: { x: 700, y: 100, w: 450, h: 520 } }, regions, W, H).ok, true);
  assert.deepEqual(validateCrops({ person: { x: 0, y: 0, w: 100, h: 700 }, garment: { x: 700, y: 100, w: 450, h: 520 } }, null, W, H).problems, ["person_too_small"]);
  assert.ok(validateCrops({ person: { x: 0, y: 0, w: 600, h: 700 }, garment: { x: 300, y: 100, w: 450, h: 520 } }, regions, W, H).problems.includes("garment_on_body"));
  assert.ok(validateCrops({ person: { x: 0, y: 0, w: 600, h: 700 }, garment: { x: 900, y: 100, w: 450, h: 520 } }, null, W, H).problems.includes("garment_outside"));
});

test("contained, mirrored preview maps through the right edge and back", () => {
  const v = sourceToView(SEPARATE, W, H, 400, 400, true);
  assert.ok(near(v.x, 37.5, 1e-9) && near(v.y, 87.5 + 150 * 0.3125, 1e-9) && near(v.w, 425 * 0.3125, 1e-9));
  const back = viewToSource(v, W, H, 400, 400, true);
  for (const k of ["x", "y", "w", "h"]) assert.ok(near(back[k], SEPARATE[k], 1e-6), k);
  // Portrait (tall) source in a landscape box: horizontal letterboxing.
  const tall = sourceToView({ x: 0, y: 0, w: 720, h: 1280 }, 720, 1280, 800, 400, false);
  assert.ok(near(tall.x, (800 - 720 * (400 / 1280)) / 2, 1e-9) && near(tall.h, 400, 1e-9));
  const rt = viewToSource(sourceToView({ x: 10, y: 20, w: 300, h: 400 }, 720, 1280, 800, 400, true), 720, 1280, 800, 400, true);
  for (const [k, v2] of Object.entries({ x: 10, y: 20, w: 300, h: 400 })) assert.ok(near(rt[k], v2, 1e-9), k);
});

test("clampEdit and manual defaults", () => {
  assert.deepEqual(clampEdit({ x: -50, y: 700, w: 2000, h: 10 }, W, H), { x: 0, y: 680, w: 1280, h: 40 });
  const m = manualDefaultCrops(W, H, "right");
  assert.ok(m.person.x > W / 2 && m.garment.x < W / 2);
  assert.equal(validateCrops(m, null, W, H).ok, true);
});

test("classifyCandidates reports overlap metrics", () => {
  const regions = protectedRegions(person(), W, H);
  const [worn] = classifyCandidates([WORN], regions, W, H);
  assert.equal(worn.kind, "worn");
  assert.ok(worn.inTorso > 0.99);
});
