import test from "node:test";
import assert from "node:assert/strict";
import { attributionHeaders } from "../attribution.js";

// Mirror credit attribution: at most one header, never customer data, consumers send nothing.
test("consumer visit sends no attribution header", () => {
  assert.deepEqual(attributionHeaders("", null), {});
});

test("SDK try-on session id is sent, and wins over a kiosk token", () => {
  assert.deepEqual(attributionHeaders("?session=ts_abcdef123", { token: "k1.x" }), { "X-Styllo-Tryon-Session": "ts_abcdef123" });
});

test("malformed session ids are ignored", () => {
  assert.deepEqual(attributionHeaders("?session=../../etc", null), {});
  assert.deepEqual(attributionHeaders("?session=ts_", null), {});
});

test("kiosk device token is sent when there is no session", () => {
  assert.deepEqual(attributionHeaders("?embed=1", { token: "k1.abc", storeId: "s1" }), { "X-Styllo-Kiosk-Token": "k1.abc" });
});
