import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeHours, serializeHours, validateHours } from "../hours.js";

test("normalizeHours accepts arrays and objects, fills all 7 days", () => {
  const fromArray = normalizeHours([{ day: "Monday", open: "09:00", close: "18:00" }]);
  assert.equal(fromArray.length, 7);
  assert.equal(fromArray[0].open, "09:00");
  assert.equal(fromArray[1].closed, true);
  const fromObj = normalizeHours({ tue: { open: "11:00", close: "19:00" }, wed: null });
  assert.equal(fromObj[1].open, "11:00");
  assert.equal(fromObj[2].closed, true);
});

test("validateHours", () => {
  const rows = normalizeHours(undefined);
  assert.deepEqual(validateHours(rows), {});
  rows[0] = { day: "mon", open: "20:00", close: "10:00", closed: false };
  rows[1] = { day: "tue", open: "9am", close: "10:00", closed: false };
  const e = validateHours(rows);
  assert.ok(e.mon && e.tue);
});

test("serializeHours keeps the original shape", () => {
  const rows = normalizeHours(undefined);
  assert.ok(Array.isArray(serializeHours(rows, [])));
  const o = serializeHours(rows, { mon: {} });
  assert.deepEqual(Object.keys(o).length, 7);
  assert.deepEqual(o.sun, { closed: true });
});
