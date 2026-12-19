import { test } from "node:test";
import assert from "node:assert/strict";
import { BROWSER_LOCK_NOTICE, describeExitError, describeSignInError, isPinShape } from "../staffExit.js";
import { checkNewPin } from "../../merchant/kiosk/pinForm.js";

test("PIN shape: 6 to 10 digits only", () => {
  for (const ok of ["482915", "1234567890"]) assert.equal(isPinShape(ok), true);
  for (const bad of ["12345", "12345678901", "12a456", "12 456", "", null, 482915]) assert.equal(isPinShape(bad), false, String(bad));
});

test("exit errors map to messages that tell staff what to do next", () => {
  assert.equal(describeExitError({ status: 401, code: "exit_pin_invalid", details: { attemptsLeft: 3 } }).message, "That PIN is not right. 3 tries left.");
  assert.equal(describeExitError({ status: 401, code: "exit_pin_invalid", details: { attemptsLeft: 1 } }).message, "That PIN is not right. 1 try left.");
  assert.equal(describeExitError({ status: 423, code: "exit_pin_locked" }).kind, "locked");
  assert.match(describeExitError({ status: 423, code: "exit_pin_locked" }).message, /owner can unlock/);
  assert.equal(describeExitError({ status: 409, code: "exit_pin_not_set" }).kind, "unset");
  assert.equal(describeExitError({ status: 429 }).kind, "limited");
  assert.equal(describeExitError({ status: 401, code: "invalid_kiosk_token" }).kind, "ended");
  assert.equal(describeExitError({ status: 0, code: "network_error" }).kind, "network");
  assert.equal(describeExitError(null).kind, "other");
  assert.match(describeSignInError({ status: 401 }), /not right/);
  assert.match(describeSignInError({ status: 404 }), /doesn't manage/);
});

test("owner PIN form: refuses short, easy and mismatched PINs before sending", () => {
  assert.match(checkNewPin("123", "123"), /6 to 10 digits/);
  assert.match(checkNewPin("111111", "111111"), /too easy/);
  assert.match(checkNewPin("123456", "123456"), /too easy/);
  assert.match(checkNewPin("482915", "482916"), /don't match/);
  assert.equal(checkNewPin("482915", "482915"), null);
});

test("the lock-down limits are stated plainly", () => {
  assert.match(BROWSER_LOCK_NOTICE, /browser-level lock only/);
  assert.match(BROWSER_LOCK_NOTICE, /closing the tab/);
  assert.match(BROWSER_LOCK_NOTICE, /restarting the device/);
});
