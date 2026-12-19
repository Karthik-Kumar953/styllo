import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeListItem, normalizeProduct, normalizeReservation, priceBounds, sortItems, totalAvailable } from "../shopModel.js";

test("normalizeListItem keeps only what the API sent", () => {
  const n = normalizeListItem({ productId: "p1", name: "Tee", priceFrom: 499, images: ["a.jpg"], demo: true, storeCount: 2, nearestStore: { storeId: "s1", name: "Main", distanceKm: 3.2 } });
  assert.equal(n.id, "p1");
  assert.equal(n.priceFrom, 499);
  assert.equal(n.image, "a.jpg");
  assert.deepEqual(n.nearest, { id: "s1", name: "Main", distanceKm: 3.2 });
  const bare = normalizeListItem({ _id: "p2", name: "X" });
  assert.equal(bare.priceFrom, null);
  assert.equal(bare.storeCount, null);
  assert.equal(bare.nearest, null);
  assert.equal(bare.demo, false);
});

test("normalizeProduct unwraps and maps per-store availability without inventing stock", () => {
  const p = normalizeProduct({
    product: { _id: "p1", name: "Tee", variants: [
      { _id: "v1", sku: "T-M", size: "M", color: "red", price: 499, availability: [{ storeId: "s1", storeName: "Main", available: 3 }, { storeId: "s2", name: "East", available: 0 }] },
      { _id: "v2", sku: "T-L", size: "L", price: 549 },
    ] },
  });
  assert.equal(p.id, "p1");
  assert.equal(p.variants[0].stores.length, 2);
  assert.equal(totalAvailable(p.variants[0]), 3);
  assert.equal(p.variants[1].stores.length, 0);
  assert.equal(totalAvailable(p.variants[1]), null); // unknown, not zero
  assert.deepEqual(priceBounds(p.variants), { min: 499, max: 549 });
});

test("sortItems: price and distance, unknown values last", () => {
  const items = [
    { id: "a", priceFrom: 300, nearest: { distanceKm: 5 } },
    { id: "b", priceFrom: null, nearest: null },
    { id: "c", priceFrom: 100, nearest: { distanceKm: 1 } },
  ];
  assert.deepEqual(sortItems(items, "price_asc").map((x) => x.id), ["c", "a", "b"]);
  assert.deepEqual(sortItems(items, "distance").map((x) => x.id), ["c", "a", "b"]);
  assert.deepEqual(sortItems(items, "").map((x) => x.id), ["a", "b", "c"]);
  assert.equal(sortItems(items, "price_desc")[0].id, "a");
});

test("normalizeReservation", () => {
  const r = normalizeReservation({ _id: "r1", status: "ready", quantity: 2, store: { _id: "s1", name: "Main" }, product: { name: "Tee" } });
  assert.equal(r.id, "r1");
  assert.equal(r.qty, 2);
  assert.equal(r.storeName, "Main");
  assert.equal(r.productName, "Tee");
});
