const test = require("node:test");
const assert = require("node:assert/strict");
const { firstImage } = require("../tryon");

const ID = "a".repeat(24);
const DATA = "data:image/png;base64,AAAA";

test("firstImage: merchant URLs pass through, in order", () => {
  assert.equal(firstImage({ _id: ID, images: ["https://img.example.test/a.jpg", "https://img.example.test/b.jpg"] }), "https://img.example.test/a.jpg");
  assert.equal(firstImage({ _id: ID, images: [] }), undefined);
  assert.equal(firstImage({ _id: ID }), undefined);
});

test("firstImage: an embedded image becomes this app's image route, never the bytes", () => {
  const out = firstImage({ _id: ID, images: [DATA, "https://img.example.test/b.jpg"] });
  assert.equal(out, `/api/marketplace/products/${ID}/image/0`);
  assert.equal(String(out).includes("base64"), false);
  assert.equal(firstImage({ _id: ID, images: ["", DATA] }), `/api/marketplace/products/${ID}/image/1`);
});

test("firstImage: unsupported data types and malformed ids are skipped", () => {
  assert.equal(firstImage({ _id: ID, images: ["data:text/html;base64,AAAA", "data:image/svg+xml;base64,AAAA"] }), undefined);
  assert.equal(firstImage({ _id: "../x", images: [DATA] }), undefined);
  assert.equal(firstImage({ _id: ID, images: [42, null, DATA] }), `/api/marketplace/products/${ID}/image/2`);
});
