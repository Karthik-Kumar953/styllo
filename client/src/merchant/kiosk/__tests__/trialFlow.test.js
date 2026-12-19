import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIVE_STATUSES, FILTERS, TRIAL_STATUSES, newPendingIds, nextTrialActions, waitingMinutes } from "../trialFlow.js";

test("staff actions follow the allowed lifecycle", () => {
  assert.deepEqual(nextTrialActions("pending").map((a) => a.status), ["ready", "unavailable", "cancelled"]);
  assert.deepEqual(nextTrialActions("ready").map((a) => a.status), ["collected", "unavailable", "cancelled"]);
  for (const s of ["collected", "unavailable", "cancelled", "bogus"]) assert.deepEqual(nextTrialActions(s), []);
  assert.deepEqual([...TRIAL_STATUSES].sort(), ["cancelled", "collected", "pending", "ready", "unavailable"]);
  assert.deepEqual(ACTIVE_STATUSES, ["pending", "ready"]);
  assert.ok(FILTERS.every((f) => !f.statuses || f.statuses.split(",").every((s) => TRIAL_STATUSES.includes(s))));
});

test("waitingMinutes is never negative and tolerates bad dates", () => {
  const now = Date.parse("2026-01-01T10:10:00Z");
  assert.equal(waitingMinutes("2026-01-01T10:00:00Z", now), 10);
  assert.equal(waitingMinutes("2026-01-01T10:20:00Z", now), 0);
  assert.equal(waitingMinutes("not a date", now), null);
});

test("newPendingIds only reports unseen pending requests", () => {
  const items = [{ _id: "a", status: "pending" }, { _id: "b", status: "ready" }, { _id: "c", status: "pending" }];
  assert.deepEqual(newPendingIds(items, new Set(["a"])), ["c"]);
});
