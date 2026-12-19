import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sniffImageType,
  readImageDimensions,
  fitWithin,
  containRect,
  MAX_OUTPUT_EDGE,
} from "../imageHeaders.js";

const bytes = (...parts) => Uint8Array.from(parts.flat());
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
const u32be = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16be = (n) => [(n >>> 8) & 255, n & 255];

function png(width, height) {
  return bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], u32be(13), ascii("IHDR"), u32be(width), u32be(height), [8, 2, 0, 0, 0]);
}

function jpeg(width, height) {
  // SOI, an APP1 segment to skip, then SOF0 with the dimensions.
  const app1 = [0xff, 0xe1, ...u16be(8), ...ascii("Exif"), 0, 0];
  const sof0 = [0xff, 0xc0, ...u16be(17), 8, ...u16be(height), ...u16be(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return bytes([0xff, 0xd8], app1, sof0, [0xff, 0xd9]);
}

function webpVp8x(width, height) {
  const w = width - 1;
  const h = height - 1;
  return bytes(ascii("RIFF"), [0, 0, 0, 0], ascii("WEBP"), ascii("VP8X"), [10, 0, 0, 0], [0, 0, 0, 0], [w & 255, (w >> 8) & 255, (w >> 16) & 255], [h & 255, (h >> 8) & 255, (h >> 16) & 255]);
}

function webpVp8l(width, height) {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  return bytes(ascii("RIFF"), [0, 0, 0, 0], ascii("WEBP"), ascii("VP8L"), [5, 0, 0, 0], [0x2f], [bits & 255, (bits >>> 8) & 255, (bits >>> 16) & 255, (bits >>> 24) & 255], [0, 0, 0, 0, 0]);
}

test("recognises JPEG, PNG and WebP by signature", () => {
  assert.equal(sniffImageType(jpeg(10, 10)), "image/jpeg");
  assert.equal(sniffImageType(png(10, 10)), "image/png");
  assert.equal(sniffImageType(webpVp8x(10, 10)), "image/webp");
});

test("rejects renamed or unknown files", () => {
  assert.equal(sniffImageType(bytes(ascii("GIF89a"), [0, 0, 0, 0, 0, 0])), null);
  assert.equal(sniffImageType(bytes(ascii("this is a text file"))), null);
  assert.equal(sniffImageType(bytes(ascii("RIFF"), [0, 0, 0, 0], ascii("WAVEfmt "))), null);
  assert.equal(sniffImageType(new Uint8Array(0)), null);
  assert.equal(sniffImageType(null), null);
});

test("reads dimensions from headers without decoding", () => {
  assert.deepEqual(readImageDimensions(png(4032, 3024), "image/png"), { width: 4032, height: 3024 });
  assert.deepEqual(readImageDimensions(jpeg(1280, 720), "image/jpeg"), { width: 1280, height: 720 });
  assert.deepEqual(readImageDimensions(webpVp8x(6000, 4000), "image/webp"), { width: 6000, height: 4000 });
  assert.deepEqual(readImageDimensions(webpVp8l(800, 600), "image/webp"), { width: 800, height: 600 });
});

test("reports zero dimensions so callers can reject them", () => {
  assert.deepEqual(readImageDimensions(png(0, 100), "image/png"), { width: 0, height: 100 });
});

test("returns null when dimensions aren't in the bytes provided", () => {
  assert.equal(readImageDimensions(bytes([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 0, 0, 0, 0]), "image/jpeg"), null);
  assert.equal(readImageDimensions(png(10, 10).slice(0, 20), "image/png"), null);
});

test("fitWithin caps the long edge and never upscales", () => {
  assert.deepEqual(fitWithin(4000, 3000), { width: MAX_OUTPUT_EDGE, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000), { width: 1200, height: MAX_OUTPUT_EDGE });
  assert.deepEqual(fitWithin(1280, 720), { width: 1280, height: 720 });
  assert.deepEqual(fitWithin(0, 720), { width: 0, height: 0 });
  assert.deepEqual(fitWithin(10000, 1), { width: 1600, height: 1 }, "keeps at least one pixel");
});

test("containRect fits without cropping", () => {
  assert.deepEqual(containRect(1000, 600, 1280, 720), { width: 1000, height: 562 });
  assert.deepEqual(containRect(400, 900, 1280, 720), { width: 400, height: 225 });
  assert.deepEqual(containRect(0, 600, 1280, 720), { width: 0, height: 0 });
});
