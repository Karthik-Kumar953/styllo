import { test } from "node:test";
import assert from "node:assert/strict";
import { classifySkinTone, getUndertone, classifyDetailed, TONE_THRESHOLDS } from "../skinClassifier.js";
import { SKIN_TONE_IDS } from "../../utils/skinTones.js";

const lab = (L, a = 10, b = 15) => ({ L, a, b });

test("classifier outputs the six shared categories by L* thresholds", () => {
  assert.equal(classifySkinTone(lab(80)), "Fair");
  assert.equal(classifySkinTone(lab(70.01)), "Fair");
  assert.equal(classifySkinTone(lab(70)), "Light");
  assert.equal(classifySkinTone(lab(62.01)), "Light");
  assert.equal(classifySkinTone(lab(62)), "Medium");
  assert.equal(classifySkinTone(lab(55.01)), "Medium");
  assert.equal(classifySkinTone(lab(50, 10, 15)), "Medium"); // not olive hue
  assert.equal(classifySkinTone(lab(50, 10, 20)), "Olive");
  assert.equal(classifySkinTone(lab(50, 16, 20)), "Medium"); // too red for olive
  assert.equal(classifySkinTone(lab(40.01, 5, 25)), "Olive");
  assert.equal(classifySkinTone(lab(40)), "Deep");
  assert.equal(classifySkinTone(lab(30.01)), "Deep");
  assert.equal(classifySkinTone(lab(30)), "Dark");
  assert.equal(classifySkinTone(lab(10)), "Dark");
});

test("every output is a known shared tone id", () => {
  for (let L = 0; L <= 100; L += 2.5) {
    for (const [a, b] of [[5, 10], [10, 25], [20, 12]]) {
      assert.ok(SKIN_TONE_IDS.includes(classifySkinTone(lab(L, a, b))));
    }
  }
});

test("thresholds are exposed and ordered", () => {
  const t = TONE_THRESHOLDS;
  assert.ok(t.fairMin > t.lightMin && t.lightMin > t.mediumMin && t.mediumMin > t.oliveMin && t.oliveMin > t.deepMin);
});

test("undertone estimate", () => {
  assert.equal(getUndertone({ a: 15, b: 12 }), "Cool");
  assert.equal(getUndertone({ a: 8, b: 25 }), "Warm");
  assert.equal(getUndertone({ a: 11, b: 19 }), "Neutral");
});

test("classifyDetailed bundles tone and undertone", () => {
  const d = classifyDetailed({ L: 75, a: 8, b: 25 });
  assert.equal(d.tone, "Fair");
  assert.equal(d.undertone, "Warm");
  assert.deepEqual(d.lab, { L: 75, a: 8, b: 25 });
});
