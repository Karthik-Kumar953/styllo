import { test } from "node:test";
import assert from "node:assert/strict";
import { DEVICE_KEY, clearShopperStorage, needsHardReload, runWipeEffects } from "../kioskWipe.js";
import { KIOSK_RUN } from "../constants.js";
import { createInitialState, hasShopperData, kioskReducer } from "../kioskSession.js";
import { ACTIVITY_EVENT, onActivitySignal, signalActivity } from "../../mirror/activityBus.js";
import { releaseMediaStream } from "../../mirror/useCameraStream.js";
import { createInitialState as mirrorInitial, isCameraWanted, mirrorReducer } from "../../mirror/mirrorReducer.js";

function fakeStorage(entries) {
  const map = new Map(Object.entries(entries));
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    keys: () => [...map.keys()],
  };
}

test("wipe leaves no personal data in local or session storage, only the device credential", () => {
  const local = fakeStorage({ "styllo.wishlist": '["p1"]', "styllo.compare": '["p2"]', "styllo.auth.token": "staff-jwt", "styllo.install.dismissedAt": "1", other_app_key: "x" });
  const session = fakeStorage({ [DEVICE_KEY]: '{"token":"k1.x"}', "styllo.shop.location": '{"lat":1,"lng":2}', "styllo.kiosk.handoff.v1": '{"items":[1]}', "styllo.mirror.anything": "photo?" });
  const removed = clearShopperStorage([local, session]);
  assert.deepEqual(local.keys().sort(), ["other_app_key", "styllo.install.dismissedAt"], "unrelated and harmless keys stay");
  assert.deepEqual(session.keys(), [DEVICE_KEY], "the kiosk device credential stays; everything else is gone");
  assert.equal(removed.length, 6);
  assert.deepEqual(clearShopperStorage([null, undefined, { length: 1, key() { throw new Error("blocked"); } }]), [], "blocked storage never throws");
});

test("wipe also removes the staff admin token (styllo_admin_token) from local and session storage", () => {
  const local = fakeStorage({ styllo_admin_token: "admin-secret", other_app_key: "x" });
  const session = fakeStorage({ styllo_admin_token: "admin-secret", [DEVICE_KEY]: "{}" });
  const removed = clearShopperStorage([local, session]);
  assert.deepEqual(local.keys(), ["other_app_key"]);
  assert.deepEqual(session.keys(), [DEVICE_KEY]);
  assert.equal(removed.filter((k) => k === "styllo_admin_token").length, 2);
});

test("wipe inside Mirror replaces the page (no history entry) and tells the server; on the kiosk it does not reload", () => {
  const log = [];
  const base = { resetServer: () => { log.push("reset"); return Promise.reject(new Error("offline")); }, replaceLocation: (p) => log.push(`replace:${p}`), storages: [] };
  const inMirror = runWipeEffects({ ...base, pathname: "/mirror" });
  assert.equal(inMirror.reloaded, true);
  assert.deepEqual(log, ["reset", `replace:${KIOSK_RUN}`], "hard replace, never a push, even when the server call fails");
  log.length = 0;
  const onKiosk = runWipeEffects({ ...base, pathname: "/kiosk/run" });
  assert.equal(onKiosk.reloaded, false);
  assert.deepEqual(log, ["reset"]);
  assert.equal(needsHardReload("/mirror?session=ts_x"), true);
  assert.equal(needsHardReload("/kiosk"), false);
});

test("an idle timeout inside Mirror ends in a wiped, empty session", () => {
  let s = kioskReducer(createInitialState(), { type: "BEGIN", now: 0 });
  s = kioskReducer(s, { type: "SHORTLIST_ADD", item: { productId: "p1", name: "Shirt" } });
  assert.equal(hasShopperData(s), true);
  const wiped = kioskReducer(s, { type: "TICK", now: 150_001, limitMs: 150_000 });
  assert.equal(wiped.phase, "attract");
  assert.equal(hasShopperData(wiped), false);
  assert.equal(wiped.sessionId, s.sessionId + 1);
});

test("Mirror's activity signal keeps the kiosk alive during a render (D2)", () => {
  // The kiosk would expire at 150 s inside Mirror; the signal is what a held render sends.
  let s = kioskReducer(createInitialState(), { type: "BEGIN", now: 0 });
  for (const at of [60_000, 120_000, 180_000, 240_000]) {
    s = kioskReducer(s, { type: "ACTIVITY", now: at, limitMs: 150_000 });
    assert.equal(s.phase, "active", `still active at ${at}`);
  }
  s = kioskReducer(s, { type: "TICK", now: 240_000 + 150_001, limitMs: 150_000 });
  assert.equal(s.phase, "attract", "without further signals it still expires");

  const received = [];
  const handlers = new Set();
  const target = { addEventListener: (t, h) => t === ACTIVITY_EVENT && handlers.add(h), removeEventListener: (t, h) => handlers.delete(h), dispatchEvent: (e) => { handlers.forEach((h) => h(e)); return true; } };
  const off = onActivitySignal(() => received.push("a"), target);
  signalActivity(target);
  signalActivity(target);
  off();
  signalActivity(target);
  assert.equal(received.length, 2);
  assert.doesNotThrow(() => signalActivity(null));
  assert.doesNotThrow(() => signalActivity({ dispatchEvent() { throw new Error("x"); } }));
});

test("reset stops the camera: every track is stopped and the video detached; Mirror ends with no camera wanted", () => {
  const stopped = [];
  const track = (n) => ({ onended: () => {}, stop: () => stopped.push(n) });
  const stream = { getTracks: () => [track("a"), track("b")] };
  const video = { paused: false, srcObject: stream, pause() { this.paused = true; } };
  releaseMediaStream(stream, video);
  assert.deepEqual(stopped, ["a", "b"]);
  assert.equal(video.srcObject, null);
  assert.equal(video.paused, true);
  assert.doesNotThrow(() => releaseMediaStream(null, null));

  let m = mirrorReducer(mirrorInitial(), { type: "START_CAMERA" });
  assert.equal(isCameraWanted(m), true);
  m = mirrorReducer(m, { type: "END" });
  assert.equal(isCameraWanted(m), false, "ending the session means the camera is no longer wanted");
});

test("photo disposal: ending a Mirror session leaves no photo, draft, look or product photo in state", () => {
  const blob = { size: 1 };
  let m = mirrorInitial();
  m = { ...m, person: { id: "p", blob }, garment: { id: "g", blob }, draft: { id: "d", blob }, looks: [{ id: "l", blob }], garmentSource: { kind: "product" }, consent: true };
  for (const type of ["END", "EXPIRE"]) {
    const gone = mirrorReducer(m, { type });
    assert.equal(gone.person, null);
    assert.equal(gone.garment, null);
    assert.equal(gone.draft, null);
    assert.deepEqual(gone.looks, []);
    assert.equal(gone.garmentSource, null);
    assert.equal(gone.consent, false);
    assert.equal(JSON.stringify(gone).includes('"blob"'), false);
  }
});
