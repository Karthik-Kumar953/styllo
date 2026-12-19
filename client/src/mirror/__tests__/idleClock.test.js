import { test } from "node:test";
import assert from "node:assert/strict";
import { idleStatus, IDLE_TIMEOUT_MS, IDLE_WARNING_MS } from "../idleClock.js";

test("active until the last 15 seconds, then warning, then expired", () => {
  const deadline = 1_000_000 + IDLE_TIMEOUT_MS;
  assert.deepEqual(idleStatus(1_000_000, deadline), { state: "active", seconds: 120 });
  assert.equal(idleStatus(deadline - IDLE_WARNING_MS - 1, deadline).state, "active");
  assert.deepEqual(idleStatus(deadline - IDLE_WARNING_MS, deadline), { state: "warning", seconds: 15 });
  assert.deepEqual(idleStatus(deadline - 1, deadline), { state: "warning", seconds: 1 });
  assert.deepEqual(idleStatus(deadline, deadline), { state: "expired", seconds: 0 });
});

test("background time counts: a late check after the deadline is expired", () => {
  const deadline = 5_000;
  // e.g. the tab was hidden for ten minutes and timers were throttled
  assert.equal(idleStatus(5_000 + 600_000, deadline).state, "expired");
});
