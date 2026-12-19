import { test } from "node:test";
import assert from "node:assert/strict";
import { studioStore } from "../studio/studioStore.js";
import { DEFAULT_CATEGORY } from "../studio/categories.js";

test("the garment studio never carries the previous shopper's text into a new visit (D6)", () => {
  studioStore.bindSession(1);
  studioStore.setCategory("text_to_wear");
  studioStore.setOption("description", "shopper one's private description");
  studioStore.setOption("occasion", "wedding");
  assert.equal(studioStore.getState().options.description, "shopper one's private description");

  // Leaving Mirror disposes everything, so even a new visit that happens to reuse the same id starts clean.
  studioStore.dispose();
  studioStore.bindSession(1);
  const s = studioStore.getState();
  assert.equal(s.category, DEFAULT_CATEGORY);
  assert.equal(s.options.description, "");
  assert.equal(s.options.occasion, "");
  assert.deepEqual(s.extras, {});
});

test("a new Mirror session id also starts the studio from scratch", () => {
  studioStore.bindSession(10);
  studioStore.setOption("targetColor", "teal");
  studioStore.bindSession(10);
  assert.equal(studioStore.getState().options.targetColor, "teal", "same session keeps its choices");
  studioStore.bindSession(11);
  assert.equal(studioStore.getState().options.targetColor, "");
  studioStore.dispose();
});
