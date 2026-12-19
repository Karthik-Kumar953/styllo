import { test } from "node:test";
import assert from "node:assert/strict";
import { fitWithin, sniffImageType, MAX_LONG_EDGE } from "../imageSanitize.js";

test("fitWithin caps the long edge at 1600 and keeps aspect ratio", () => {
  assert.deepEqual(fitWithin(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000), { width: 1200, height: 1600 });
  assert.equal(MAX_LONG_EDGE, 1600);
});

test("fitWithin never upscales and handles bad input", () => {
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(0, 0), { width: 0, height: 0 });
  assert.deepEqual(fitWithin(10000, 1), { width: 1600, height: 1 });
});

test("sniffImageType reads magic bytes", () => {
  const pad = (a) => Uint8Array.from([...a, ...new Array(16 - a.length).fill(0)]);
  assert.equal(sniffImageType(pad([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffImageType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])), "image/png");
  const webp = pad([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert.equal(sniffImageType(webp), "image/webp");
  assert.equal(sniffImageType(pad([0x47, 0x49, 0x46, 0x38])), null); // GIF rejected
  assert.equal(sniffImageType(pad([0x3c, 0x73, 0x76, 0x67])), null); // SVG rejected
  assert.equal(sniffImageType(new Uint8Array(3)), null);
});
