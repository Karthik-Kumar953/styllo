import { test } from "node:test";
import assert from "node:assert/strict";
import { IDLE_MS, MAX_SHORTLIST, WARN_MS } from "../constants.js";
import { canCompare, createInitialState, hasShopperData, kioskReducer as r, normalizeScan } from "../kioskSession.js";

const item = (n, extra = {}) => ({ productId: `p${n}`, name: `Shirt ${n}`, image: `/img/${n}.jpg`, priceFrom: 999 + n, ...extra });
const run = (actions, start = createInitialState()) => actions.reduce(r, start);
const begun = (now = 1000) => run([{ type: "BEGIN", now }]);

test("shortlist: holds up to 8, rejects the 9th with a notice, ignores duplicates", () => {
  let s = begun();
  for (let i = 1; i <= MAX_SHORTLIST; i++) s = r(s, { type: "SHORTLIST_ADD", item: item(i) });
  assert.equal(s.shortlist.length, 8);
  const full = r(s, { type: "SHORTLIST_ADD", item: item(9) });
  assert.equal(full.shortlist.length, 8);
  assert.deepEqual(full.notice, { kind: "shortlist_full" });
  const dup = r(s, { type: "SHORTLIST_ADD", item: item(3) });
  assert.equal(dup.shortlist.length, 8);
  assert.equal(dup.notice, null);
  // removing one frees a slot again
  const freed = r(r(full, { type: "SHORTLIST_REMOVE", productId: "p1" }), { type: "SHORTLIST_ADD", item: item(9) });
  assert.equal(freed.shortlist.length, 8);
  assert.ok(freed.shortlist.some((i) => i.productId === "p9"));
});

test("shortlist: only a clean, minimal snapshot is stored", () => {
  const s = run([{ type: "BEGIN", now: 1 }, { type: "SHORTLIST_ADD", item: { ...item(1), photo: "data:image/png;base64,AAAA", email: "x@y.z", variants: [1, 2] } }]);
  assert.deepEqual(Object.keys(s.shortlist[0]).sort(), ["currency", "image", "name", "priceFrom", "productId"]);
  assert.equal(r(s, { type: "SHORTLIST_ADD", item: {} }), s, "items without an id are ignored");
});

test("compare: needs 2 to 4 shortlisted items, a 5th pick is refused", () => {
  let s = begun();
  for (let i = 1; i <= 6; i++) s = r(s, { type: "SHORTLIST_ADD", item: item(i) });
  assert.equal(canCompare(s), false);
  s = r(s, { type: "COMPARE_TOGGLE", productId: "p1" });
  assert.equal(canCompare(s), false, "one is not enough");
  s = r(s, { type: "COMPARE_TOGGLE", productId: "p2" });
  assert.equal(canCompare(s), true);
  s = r(r(s, { type: "COMPARE_TOGGLE", productId: "p3" }), { type: "COMPARE_TOGGLE", productId: "p4" });
  assert.equal(canCompare(s), true);
  const five = r(s, { type: "COMPARE_TOGGLE", productId: "p5" });
  assert.deepEqual(five.compare, ["p1", "p2", "p3", "p4"]);
  assert.deepEqual(five.notice, { kind: "compare_full" });
  assert.equal(r(s, { type: "COMPARE_TOGGLE", productId: "ghost" }).compare.length, 4, "cannot compare what is not shortlisted");
  const toggledOff = r(s, { type: "COMPARE_TOGGLE", productId: "p1" });
  assert.equal(toggledOff.compare.length, 3);
});

test("removing a shortlisted item also removes it from compare and drops any share code", () => {
  let s = run([{ type: "BEGIN", now: 1 }, { type: "SHORTLIST_ADD", item: item(1) }, { type: "SHORTLIST_ADD", item: item(2) }, { type: "COMPARE_TOGGLE", productId: "p1" }, { type: "COMPARE_TOGGLE", productId: "p2" }]);
  s = r(s, { type: "HANDOFF_SET", handoff: { path: "/kiosk/handoff/x", expiresAt: "z", itemCount: 2 } });
  s = r(s, { type: "SHORTLIST_REMOVE", productId: "p1" });
  assert.deepEqual(s.compare, ["p2"]);
  assert.equal(s.handoff, null);
});

test("idle: warning appears in the last 15 s, activity resets the clock", () => {
  let s = begun(10_000);
  s = r(s, { type: "TICK", now: 10_000 + IDLE_MS - WARN_MS - 1000 });
  assert.equal(s.idle.state, "active");
  s = r(s, { type: "TICK", now: 10_000 + IDLE_MS - WARN_MS + 1 });
  assert.equal(s.idle.state, "warning");
  assert.ok(s.idle.seconds <= 15 && s.idle.seconds >= 1);
  s = r(s, { type: "ACTIVITY", now: 10_000 + IDLE_MS - 5000 });
  assert.equal(s.idle.state, "active");
  assert.equal(s.phase, "active");
});

test("idle wipe: timeout clears shortlist, compare, scans, requests and share code, and returns to attract", () => {
  let s = run([
    { type: "BEGIN", now: 0 },
    { type: "SHORTLIST_ADD", item: item(1) },
    { type: "SHORTLIST_ADD", item: item(2) },
    { type: "COMPARE_TOGGLE", productId: "p1" },
    { type: "COMPARE_TOGGLE", productId: "p2" },
    { type: "SCAN_RECORD", code: "SKU-123", ok: true },
    { type: "REQUEST_ADD", request: { _id: "r1", status: "pending" } },
    { type: "HANDOFF_SET", handoff: { path: "/kiosk/handoff/t", expiresAt: "x", itemCount: 2 } },
    { type: "GO", screen: "shortlist" },
  ]);
  assert.equal(hasShopperData(s), true);
  const before = s.sessionId;
  s = r(s, { type: "TICK", now: IDLE_MS + 1 });
  assert.equal(s.phase, "attract");
  assert.equal(s.screen, "browse");
  assert.equal(hasShopperData(s), false);
  assert.deepEqual(s.shortlist, []);
  assert.deepEqual(s.compare, []);
  assert.deepEqual(s.scans, []);
  assert.deepEqual(s.requests, []);
  assert.equal(s.handoff, null);
  assert.deepEqual(s.notice, { kind: "timeout" });
  assert.equal(s.sessionId, before + 1, "a new session id lets the store run its side effects once");
  // everything but sessionId/notice equals a pristine state
  const { sessionId, notice, ...rest } = s;
  const { sessionId: _a, notice: _b, ...pristine } = createInitialState();
  assert.deepEqual(rest, pristine);
});

test("idle wipe: a stale tap after the deadline cannot revive the session", () => {
  let s = run([{ type: "BEGIN", now: 0 }, { type: "SHORTLIST_ADD", item: item(1) }]);
  s = r(s, { type: "ACTIVITY", now: IDLE_MS + 5000 }); // timer was throttled; no TICK ran
  assert.equal(s.phase, "attract");
  assert.equal(s.shortlist.length, 0);
  assert.deepEqual(s.notice, { kind: "timeout" });
});

test("explicit end wipes with the 'ended' notice; ticks and taps on the attract screen do nothing", () => {
  let s = run([{ type: "BEGIN", now: 0 }, { type: "SHORTLIST_ADD", item: item(1) }, { type: "END" }]);
  assert.equal(s.phase, "attract");
  assert.deepEqual(s.notice, { kind: "ended" });
  assert.equal(r(s, { type: "TICK", now: 10 ** 9 }), s);
  assert.equal(r(s, { type: "ACTIVITY", now: 10 ** 9 }), s);
  const started = r(s, { type: "BEGIN", now: 5 });
  assert.equal(started.phase, "active");
  assert.equal(started.notice, null);
  assert.equal(started.shortlist.length, 0, "a new shopper never sees the previous shopper's items");
});

test("normalizeScan trims, strips control characters and caps length", () => {
  assert.equal(normalizeScan("  abc-123 \u0000"), "abc-123");
  assert.equal(normalizeScan(""), null);
  assert.equal(normalizeScan("x".repeat(601)), null);
  assert.equal(normalizeScan(null), null);
});

test("idle: a longer limit (shopper inside Mirror) delays the wipe", async () => {
  const { IDLE_MS_IN_MIRROR } = await import("../constants.js");
  let s = run([{ type: "BEGIN", now: 0 }, { type: "SHORTLIST_ADD", item: item(1) }]);
  s = r(s, { type: "TICK", now: IDLE_MS + 1000, limitMs: IDLE_MS_IN_MIRROR });
  assert.equal(s.phase, "active", "not wiped at 91 s while in Mirror");
  s = r(s, { type: "TICK", now: IDLE_MS_IN_MIRROR + 1, limitMs: IDLE_MS_IN_MIRROR });
  assert.equal(s.phase, "attract");
});

test("requests: only this session's requests are tracked and refreshed from polling", () => {
  let s = run([{ type: "BEGIN", now: 0 }, { type: "REQUEST_ADD", request: { _id: "r1", status: "pending", ticket: "AB23" } }]);
  s = r(s, { type: "REQUESTS_REFRESH", requests: [{ _id: "r1", status: "ready", ticket: "AB23" }, { _id: "someone-else", status: "pending" }] });
  assert.deepEqual(s.requests.map((q) => [q._id, q.status]), [["r1", "ready"]]);
});
