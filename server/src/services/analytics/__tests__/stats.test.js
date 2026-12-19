const test = require("node:test");
const assert = require("node:assert/strict");
const {
  percentile, latencySummary, conversion, trailingAverage, dailySeries, distinctByDay, countByDay, lastDays, dayKey, MIN_EVENTS,
} = require("../stats");

test("percentile uses nearest rank and ignores non-numbers", () => {
  const v = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  assert.equal(percentile(v, 50), 50);
  assert.equal(percentile(v, 95), 100);
  assert.equal(percentile(v, 10), 10);
  assert.equal(percentile([...v].reverse(), 90), 90); // order independent
  assert.equal(percentile([7], 95), 7);
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([5, null, undefined, "x", NaN, 15], 50), 5);
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(hundred, 95), 95);
  assert.equal(percentile(hundred, 50), 50);
});

test("latencySummary reports sample size and flags small samples", () => {
  const empty = latencySummary([]);
  assert.deepEqual([empty.sampleSize, empty.p50Ms, empty.p95Ms, empty.reliable], [0, null, null, false]);
  const few = latencySummary([1000, 2000, 3000]);
  assert.equal(few.sampleSize, 3);
  assert.equal(few.p50Ms, 2000);
  assert.equal(few.p95Ms, 3000);
  assert.equal(few.reliable, false);
  const many = latencySummary(Array.from({ length: 40 }, (_, i) => (i + 1) * 100));
  assert.equal(many.sampleSize, 40);
  assert.equal(many.reliable, true);
  assert.equal(many.p95Ms, 3800);
  assert.equal(latencySummary([-5, "a", 100]).sampleSize, 1);
});

test("conversion shows counts always and a ratio only from 10 events", () => {
  assert.equal(MIN_EVENTS, 10);
  const low = conversion(3, 9);
  assert.deepEqual(low, { numerator: 3, denominator: 9, ratio: null, status: "insufficient", minEvents: 10 });
  const ok = conversion(5, 10);
  assert.equal(ok.status, "ok");
  assert.equal(ok.ratio, 0.5);
  assert.equal(conversion(0, 0).status, "insufficient");
  assert.equal(conversion(0, 25).ratio, 0);
});

test("trailing averages need a full window", () => {
  assert.deepEqual(trailingAverage([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(trailingAverage([2, 2], 7), [null, null]);
});

test("dailySeries zero-fills quiet days and computes 7 and 30 day averages", () => {
  const now = new Date("2026-06-15T12:00:00Z");
  const perDay = new Map();
  for (let i = 0; i < 40; i++) perDay.set(dayKey(new Date(now.getTime() - i * 86400000)), 3);
  const s = dailySeries(perDay, now, 10);
  assert.equal(s.length, 10);
  assert.equal(s[9].date, "2026-06-15");
  assert.equal(s[0].date, "2026-06-06");
  assert.ok(s.every((p) => p.count === 3 && p.ma7 === 3 && p.ma30 === 3));
  const sparse = dailySeries(new Map([["2026-06-15", 14]]), now, 3);
  assert.equal(sparse[2].count, 14);
  assert.equal(sparse[1].count, 0);
  assert.equal(sparse[2].ma7, 2);
  assert.equal(sparse[2].ma30, 0.47);
});

test("distinctByDay counts each user once per day and skips anonymous rows", () => {
  const rows = [
    { at: "2026-06-14T01:00:00Z", id: "a" },
    { at: "2026-06-14T23:00:00Z", id: "a" },
    { at: "2026-06-14T10:00:00Z", id: "b" },
    { at: "2026-06-15T10:00:00Z", id: "a" },
    { at: "2026-06-15T10:00:00Z", id: undefined },
  ];
  const m = distinctByDay(rows, (r) => r.at, (r) => r.id);
  assert.equal(m.get("2026-06-14").size, 2);
  assert.equal(m.get("2026-06-15").size, 1);
  assert.equal(countByDay(rows, (r) => r.at).get("2026-06-15"), 2);
  assert.deepEqual(lastDays(new Date("2026-03-01T00:30:00Z"), 3), ["2026-02-27", "2026-02-28", "2026-03-01"]);
});
