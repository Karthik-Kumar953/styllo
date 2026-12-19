import { test } from "node:test";
import assert from "node:assert/strict";
import { buildOptions, countSentPhotos, isDefaultStudio, pairLabel, studioKeySuffix, validateStudio } from "../categories.js";
import { studioStore } from "../studioStore.js";

const photo = (id) => ({ id, version: 1, blob: { size: 1 } });
const studio = (over = {}) => ({
  sessionId: 1,
  category: "shirt",
  options: { occasion: "", targetColor: "", description: "", dropReference: "" },
  extras: {},
  inputMaxEdge: 500,
  ...over,
  options: { occasion: "", targetColor: "", description: "", dropReference: "", ...(over.options || {}) },
});

test("default shirt selection is the untouched flow: no suffix, ready, two photos", () => {
  const s = studio();
  assert.equal(isDefaultStudio(s), true);
  assert.equal(studioKeySuffix(s), "");
  assert.equal(validateStudio(s).ready, true);
  assert.equal(countSentPhotos(s), 2);
  assert.equal(pairLabel("shirt"), "Shirt");
  assert.deepEqual(buildOptions(s), {});
});

test("key suffix separates category, options and extra photos", () => {
  const keys = new Set([
    studioKeySuffix(studio({ category: "tshirt" })),
    studioKeySuffix(studio({ options: { occasion: "office" } })),
    studioKeySuffix(studio({ options: { occasion: "party" } })),
    studioKeySuffix(studio({ category: "color_variation", options: { targetColor: "red" } })),
    studioKeySuffix(studio({ category: "color_variation", options: { targetColor: "blue" } })),
    studioKeySuffix(studio({ category: "full_outfit", extras: { bottom: photo("b1") } })),
    studioKeySuffix(studio({ category: "full_outfit", extras: { bottom: photo("b2") } })),
  ]);
  assert.equal(keys.size, 7);
  for (const k of keys) assert.match(`aaaa@1|bbbb@1|v1#1${k}`, /^[\w@|#:.-]{8,200}$/);
});

test("saree: border and pallu required; five photos need a choice of which to leave out", () => {
  let s = studio({ category: "saree" });
  assert.equal(validateStudio(s).ready, false);
  s = studio({ category: "saree", extras: { border: photo("a"), pallu: photo("b") } });
  assert.equal(validateStudio(s).ready, true);
  assert.equal(countSentPhotos(s), 4);

  s = studio({ category: "saree", extras: { border: photo("a"), pallu: photo("b"), blouse: photo("c") } });
  let v = validateStudio(s);
  assert.equal(v.ready, false);
  assert.equal(v.needsDrop, true);
  assert.deepEqual(v.dropChoices, ["garment", "border", "pallu", "blouse"]);
  s = studio({ category: "saree", extras: s.extras, options: { dropReference: "blouse" } });
  v = validateStudio(s);
  assert.equal(v.ready, true);
  assert.equal(countSentPhotos(s), 4);
  assert.equal(buildOptions(s).dropReference, "blouse");
  assert.equal(buildOptions(studio({ category: "saree", extras: { border: photo("a"), pallu: photo("b") }, options: { dropReference: "blouse" } })).dropReference, undefined);
});

test("colour variation and text to wear need their text; text to wear sends one photo", () => {
  assert.equal(validateStudio(studio({ category: "color_variation" })).ready, false);
  assert.equal(validateStudio(studio({ category: "color_variation", options: { targetColor: "x<y>" } })).ready, false);
  assert.equal(validateStudio(studio({ category: "color_variation", options: { targetColor: "deep green" } })).ready, true);
  const t = studio({ category: "text_to_wear", options: { description: "navy linen blazer" } });
  assert.equal(validateStudio(t).ready, true);
  assert.equal(countSentPhotos(t), 1);
  assert.deepEqual(buildOptions(t), { description: "navy linen blazer" });
  assert.match(pairLabel("text_to_wear"), /not sent/);
});

test("store: extras follow the category and the session, and are versioned", () => {
  studioStore.bindSession(10);
  studioStore.setCategory("saree");
  studioStore.setExtra("border", { id: "x", blob: {}, width: 1, height: 1 });
  studioStore.setExtra("border", { id: "y", blob: {}, width: 1, height: 1 });
  assert.equal(studioStore.getState().extras.border.version, 2);
  studioStore.setCategory("shirt");
  assert.deepEqual(studioStore.getState().extras, {}, "extras that don't belong to the new category are dropped");

  studioStore.setCategory("full_outfit");
  studioStore.setExtra("bottom", { id: "z", blob: {}, width: 1, height: 1 });
  studioStore.setOption("occasion", "office");
  studioStore.clearExtras();
  assert.equal(studioStore.getState().category, "full_outfit");
  assert.deepEqual(studioStore.getState().extras, {});

  studioStore.setCategory("shirt");
  assert.equal(studioStore.getState().options.occasion, "", "back to Shirt is the plain flow again");
  assert.equal(isDefaultStudio(studioStore.getState()), true);

  studioStore.setCategory("saree");
  studioStore.bindSession(10);
  assert.equal(studioStore.getState().category, "saree", "same session keeps its choice");
  studioStore.bindSession(11);
  assert.equal(studioStore.getState().category, "shirt", "a new session starts from the default");
});
