import test from "node:test";
import assert from "node:assert/strict";
import { createControllerChangeHandler } from "../controllerReload.js";

function make({ hadController, requested = false }) {
  let reloads = 0;
  let flag = requested;
  const handler = createControllerChangeHandler({
    hadController,
    isUpdateRequested: () => flag,
    reload: () => { reloads += 1; },
  });
  return { handler, reloads: () => reloads, request: () => { flag = true; } };
}

test("first install (no controller at registration) does not reload", () => {
  const t = make({ hadController: false });
  assert.equal(t.handler(), false);
  assert.equal(t.reloads(), 0);
});

test("update taking over a controlled page reloads once", () => {
  const t = make({ hadController: true });
  assert.equal(t.handler(), true);
  assert.equal(t.handler(), false);
  assert.equal(t.reloads(), 1);
});

test("an update requested via applyUpdate reloads even after a first install", () => {
  const t = make({ hadController: false });
  assert.equal(t.handler(), false); // clients.claim() on first install
  t.request();
  assert.equal(t.handler(), true);
  assert.equal(t.handler(), false);
  assert.equal(t.reloads(), 1);
});
