/**
 * Module-level store for the shopper session (survives SPA navigation to
 * /mirror and back, never survives a page reload) plus the idle watcher.
 *
 * Wiping (idle, End, or a staff reset) happens here, once, whichever screen is
 * mounted: it revokes any live share code on the server and, if the shopper
 * is inside Mirror, hard-reloads to the kiosk start so every photo held in
 * that page's memory is destroyed with the document.
 */
import { useSyncExternalStore } from "react";
import { IDLE_MS_IN_MIRROR, KIOSK_RUN } from "./constants.js";
import { createInitialState, kioskReducer } from "./kioskSession.js";
import { kioskApi } from "./kioskApi.js";
import { runWipeEffects } from "./kioskWipe.js";
import { onActivitySignal } from "../mirror/activityBus.js";

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "click", "change"];
const TICK_MS = 1000;

let state = createInitialState();
const listeners = new Set();
let watcher = null;

export const getKioskState = () => state;
const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const inMirror = () => typeof window !== "undefined" && window.location.pathname.startsWith("/mirror");
const limitMs = () => (inMirror() ? IDLE_MS_IN_MIRROR : undefined);

export function dispatchKiosk(action) {
  const prev = state;
  state = kioskReducer(state, { now: Date.now(), limitMs: limitMs(), ...action });
  if (state === prev) return;
  listeners.forEach((l) => l());
  if (state.sessionId !== prev.sessionId) afterWipe();
  syncWatcher();
}

function afterWipe() {
  if (typeof window === "undefined") {
    kioskApi.reset().catch(() => {});
    return;
  }
  const storages = [];
  try {
    storages.push(window.localStorage, window.sessionStorage);
  } catch {
    /* storage blocked */
  }
  // Leaving Mirror by reload frees its in-memory photos and camera along with the page.
  runWipeEffects({
    pathname: window.location.pathname,
    resetServer: () => kioskApi.reset(),
    replaceLocation: (path) => window.location.replace(path),
    storages,
  });
}

function syncWatcher() {
  const wanted = state.phase === "active";
  if (wanted && !watcher) {
    const onActivity = () => dispatchKiosk({ type: "ACTIVITY" });
    const onVisible = () => {
      if (document.visibilityState === "visible") dispatchKiosk({ type: "TICK" });
    };
    const timer = setInterval(() => dispatchKiosk({ type: "TICK" }), TICK_MS);
    for (const t of ACTIVITY_EVENTS) window.addEventListener(t, onActivity, { capture: true, passive: true });
    document.addEventListener("visibilitychange", onVisible);
    // Mirror signals "still here" while it holds for a render or auto-captures: not DOM input (D2).
    const offSignal = onActivitySignal(onActivity);
    watcher = () => {
      offSignal();
      clearInterval(timer);
      for (const t of ACTIVITY_EVENTS) window.removeEventListener(t, onActivity, { capture: true });
      document.removeEventListener("visibilitychange", onVisible);
    };
  } else if (!wanted && watcher) {
    watcher();
    watcher = null;
  }
}

export function useKiosk() {
  const snapshot = useSyncExternalStore(subscribe, getKioskState, getKioskState);
  return [snapshot, dispatchKiosk];
}

/** Test/teardown helper. */
export function resetKioskStoreForTests() {
  if (watcher) watcher();
  watcher = null;
  state = createInitialState();
}
