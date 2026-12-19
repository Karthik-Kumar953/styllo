import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SKIN_TONES, SKIN_TONE_IDS, normalizeSkinTone, getToneSwatch, normalizeUndertone,
  normalizeGender, detectionQualityBand,
} from "../skinTones.js";
import { normalizeStyleScore } from "../styleScore.js";
import { getCaptureMode, markLiveCapture } from "../captureSource.js";

test("six tone categories, each with a distinct swatch", () => {
  assert.deepEqual(SKIN_TONE_IDS, ["Fair", "Light", "Medium", "Olive", "Deep", "Dark"]);
  assert.equal(new Set(SKIN_TONES.map((t) => t.hex)).size, 6);
});

test("normalizeSkinTone accepts legacy 4-tone values, case and suffixes", () => {
  for (const id of ["Fair", "Medium", "Olive", "Deep"]) assert.equal(normalizeSkinTone(id), id);
  assert.equal(normalizeSkinTone("  dark "), "Dark");
  assert.equal(normalizeSkinTone("Olive Skin Tone"), "Olive");
  assert.equal(normalizeSkinTone("tan"), "Olive");
  assert.equal(normalizeSkinTone("Self-described"), null);
  assert.equal(normalizeSkinTone(undefined), null);
  assert.equal(normalizeSkinTone(42), null);
});

test("getToneSwatch maps all six and falls back to neutral grey", () => {
  for (const t of SKIN_TONES) assert.equal(getToneSwatch(t.id), t.hex);
  assert.equal(getToneSwatch("nonsense"), "#8a8a93");
});

test("undertone and gender normalization", () => {
  assert.equal(normalizeUndertone("warm"), "Warm");
  assert.equal(normalizeUndertone("x"), null);
  assert.equal(normalizeGender("male"), "Male");
  assert.equal(normalizeGender("Woman"), "Female");
  assert.equal(normalizeGender("nonbinary"), "Non-binary");
  assert.equal(normalizeGender(null), "Unspecified");
  assert.equal(normalizeGender(""), "Unspecified");
});

test("detection quality bands", () => {
  assert.equal(detectionQualityBand(0.9), "high");
  assert.equal(detectionQualityBand(0.75), "high");
  assert.equal(detectionQualityBand(0.6), "medium");
  assert.equal(detectionQualityBand(0.2), "low");
  assert.equal(detectionQualityBand(undefined), null);
  assert.equal(detectionQualityBand(NaN), null);
});

test("style score is never invented", () => {
  assert.equal(normalizeStyleScore(undefined), null);
  assert.equal(normalizeStyleScore(null), null);
  assert.equal(normalizeStyleScore(""), null);
  assert.equal(normalizeStyleScore("abc"), null);
  assert.equal(normalizeStyleScore(true), null);
  assert.equal(normalizeStyleScore(87.4), 87);
  assert.equal(normalizeStyleScore("92"), 92);
  assert.equal(normalizeStyleScore(250), 100);
  assert.equal(normalizeStyleScore(0), 0);
});

test("capture mode distinguishes live capture from uploads", () => {
  const upload = {};
  const live = markLiveCapture({});
  assert.equal(getCaptureMode(upload), "photo");
  assert.equal(getCaptureMode(live), "live-capture");
  assert.equal(getCaptureMode(null), "photo");
});
