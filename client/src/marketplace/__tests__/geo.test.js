import { test } from "node:test";
import assert from "node:assert/strict";
import { CITIES, formatDistance, haversineKm, isValidLatLng } from "../geo.js";
import { MAX_COMPARE, clearCompare, getCompare, getWishlist, toggleCompare, toggleWishlist } from "../wishlist.js";

test("formatDistance", () => {
  assert.equal(formatDistance(0.85), "850 m");
  assert.equal(formatDistance(0.004), "10 m");
  assert.equal(formatDistance(3.44), "3.4 km");
  assert.equal(formatDistance(34.6), "35 km");
  assert.equal(formatDistance(null), "");
  assert.equal(formatDistance(NaN), "");
  assert.equal(formatDistance(-1), "");
});

test("haversine: Hyderabad to Bengaluru is about 500 km, zero to self", () => {
  const h = CITIES.find((c) => c.name === "Hyderabad");
  const b = CITIES.find((c) => c.name === "Bengaluru");
  const d = haversineKm(h, b);
  assert.ok(d > 480 && d < 520, String(d));
  assert.equal(haversineKm(h, h), 0);
});

test("isValidLatLng", () => {
  assert.ok(isValidLatLng(17.4, 78.5));
  assert.ok(!isValidLatLng(91, 0));
  assert.ok(!isValidLatLng(NaN, 0));
});

function memStore() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
}

test("wishlist toggles; compare caps at 4", () => {
  const s = memStore();
  assert.deepEqual(toggleWishlist("a", s), ["a"]);
  assert.deepEqual(toggleWishlist("a", s), []);
  toggleWishlist("b", s);
  assert.deepEqual(getWishlist(s), ["b"]);
  for (const id of ["1", "2", "3", "4"]) toggleCompare(id, s);
  assert.equal(getCompare(s).length, MAX_COMPARE);
  const r = toggleCompare("5", s);
  assert.equal(r.full, true);
  assert.equal(getCompare(s).length, MAX_COMPARE);
  assert.deepEqual(toggleCompare("1", s).ids, ["2", "3", "4"]);
  clearCompare(s);
  assert.deepEqual(getCompare(s), []);
});
