import { test } from "node:test";
import assert from "node:assert/strict";
import { dominantColors, nearestColorName, rgbToHex } from "../colorExtract.js";

function fill(spec) {
  // spec: [[r,g,b,a,count],...]
  const out = [];
  for (const [r, g, b, a, n] of spec) for (let i = 0; i < n; i++) out.push(r, g, b, a);
  return new Uint8ClampedArray(out);
}

test("rgbToHex clamps and pads", () => {
  assert.equal(rgbToHex([0, 15, 255]), "#000fff");
  assert.equal(rgbToHex([300, -4, 1.6]), "#ff0002");
});

test("nearestColorName maps typical values", () => {
  assert.equal(nearestColorName([10, 10, 10]), "black");
  assert.equal(nearestColorName([250, 250, 250]), "white");
  assert.equal(nearestColorName([40, 90, 210]), "blue");
  assert.equal(nearestColorName([200, 30, 30]), "red");
});

test("dominant colour order and share", () => {
  const data = fill([[200, 30, 30, 255, 60], [30, 60, 200, 255, 30], [240, 240, 240, 255, 10]]);
  const out = dominantColors(data, { k: 3 });
  assert.equal(out.length, 3);
  assert.equal(out[0].name, "red");
  assert.ok(Math.abs(out[0].share - 0.6) < 1e-9);
  assert.equal(out[1].name, "blue");
  assert.equal(out[2].name, "white");
});

test("near-identical shades merge into one colour", () => {
  const data = fill([[200, 30, 30, 255, 40], [205, 35, 28, 255, 40], [10, 10, 10, 255, 20]]);
  const out = dominantColors(data, { k: 3 });
  assert.equal(out.length, 2);
  assert.ok(Math.abs(out[0].share - 0.8) < 1e-9);
});

test("transparent pixels are ignored; empty input returns []", () => {
  const data = fill([[255, 0, 0, 0, 100], [0, 0, 255, 255, 10]]);
  const out = dominantColors(data);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, "blue");
  assert.equal(out[0].share, 1);
  assert.deepEqual(dominantColors(new Uint8ClampedArray(0)), []);
});
