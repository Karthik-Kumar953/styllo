import { test } from "node:test";
import assert from "node:assert/strict";
import { featherMask, intersectMask, maskBounds, rasterizePolygon, shrinkPolygon } from "../mask.js";
import { blendFace, labTransferParams } from "../faceBlend.js";

const SQUARE = [[10, 10], [50, 10], [50, 50], [10, 50]];

test("rasterize fills the polygon interior only", () => {
  const m = rasterizePolygon(SQUARE, 60, 60);
  assert.equal(m[30 * 60 + 30], 1);
  assert.equal(m[5 * 60 + 5], 0);
  assert.equal(m[55 * 60 + 30], 0);
  const area = m.reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(area - 1600) <= 2);
});

test("shrinkPolygon pulls toward the centroid and biases the top edge down", () => {
  const s = shrinkPolygon(SQUARE, 0.5);
  assert.deepEqual(s[0].map(Math.round), [20, 20]);
  assert.deepEqual(s[2].map(Math.round), [40, 40]);
  const biased = shrinkPolygon(SQUARE, 1, 0.2);
  assert.ok(biased[0][1] > SQUARE[0][1]); // top moved down
  assert.equal(biased[2][1], SQUARE[2][1]); // bottom unchanged
});

test("feathering: 1 deep inside, 0 far outside, monotone ramp across the edge", () => {
  const w = 80, h = 80;
  const m = featherMask(rasterizePolygon([[20, 20], [60, 20], [60, 60], [20, 60]], w, h), w, h, 4);
  assert.ok(Math.abs(m[40 * w + 40] - 1) < 1e-6);
  assert.ok(m[2 * w + 2] < 1e-6);
  const row = Array.from({ length: 30 }, (_, i) => m[40 * w + 10 + i]); // x 10..39 crossing the left edge at 20
  for (let i = 1; i < row.length; i++) assert.ok(row[i] >= row[i - 1] - 1e-9, `non-monotone at ${i}`);
  assert.ok(row[0] < 0.02 && row[row.length - 1] > 0.98);
  const edge = m[40 * w + 20]; // at the geometric edge the alpha is about half
  assert.ok(edge > 0.25 && edge < 0.75, String(edge));
  assert.ok(m.every((v) => v >= -1e-9 && v <= 1 + 1e-9));
});

test("intersectMask removes blend where the warped original has no pixels", () => {
  const out = intersectMask(new Float32Array([1, 1, 0.5]), new Float32Array([1, 0, 1]));
  assert.deepEqual(Array.from(out), [1, 0, 0.5]);
});

test("maskBounds", () => {
  const m = rasterizePolygon(SQUARE, 60, 60);
  assert.deepEqual(maskBounds(m, 60, 60), { x: 10, y: 10, w: 40, h: 40 });
  assert.equal(maskBounds(new Float32Array(9), 3, 3), null);
});

function fill(w, h, rgb) {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) a.set([...rgb, 255], p * 4);
  return a;
}

test("blendFace leaves pixels outside the mask untouched and never mutates inputs", () => {
  const w = 40, h = 40;
  const gen = fill(w, h, [200, 150, 120]);
  const warped = fill(w, h, [180, 130, 100]);
  const before = new Uint8ClampedArray(gen);
  const mask = featherMask(rasterizePolygon([[10, 10], [30, 10], [30, 30], [10, 30]], w, h), w, h, 2);
  const res = blendFace(gen, warped, mask);
  assert.deepEqual(Array.from(gen), Array.from(before));
  assert.deepEqual(Array.from(res.pixels.slice(0, 4)), [200, 150, 120, 255]); // far corner
  assert.ok(res.changed > 0);
});

test("lighting match: a uniformly darker original is brought to the generated face's tone", () => {
  const w = 40, h = 40;
  const gen = fill(w, h, [210, 160, 130]);
  const dark = fill(w, h, [120, 90, 70]);
  const mask = new Float32Array(w * h).fill(1);
  const matched = blendFace(gen, dark, mask, { matchLighting: true });
  const raw = blendFace(gen, dark, mask, { matchLighting: false });
  const c = (20 * w + 20) * 4;
  assert.ok(Math.abs(matched.pixels[c] - 210) <= 3, `matched ${matched.pixels[c]}`);
  assert.equal(raw.pixels[c], 120);
});

test("lab transfer clamps the contrast ratio so texture isn't flattened or blown up", () => {
  const p = labTransferParams({ mean: [50, 0, 0], std: [10, 5, 5] }, { mean: [60, 0, 0], std: [100, 0.01, 5] });
  assert.equal(p[0].gain, 1.3);
  assert.equal(p[1].gain, 0.75);
  assert.equal(p[2].gain, 1);
});

test("blendFace returns null when the face region is empty", () => {
  const gen = fill(10, 10, [1, 2, 3]);
  assert.equal(blendFace(gen, gen, new Float32Array(100)), null);
});
