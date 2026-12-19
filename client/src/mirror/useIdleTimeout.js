import { useCallback, useEffect, useRef, useState } from "react";
import { IDLE_TIMEOUT_MS, idleStatus } from "./idleClock.js";

/**
 * Only user input counts; video frames and timers never do. "click" and
 * "change" are included because assistive technology often activates
 * controls without pointer events, and choosing a file fires only "change".
 */
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "click", "change"];
const TICK_MS = 1000;
const ACTIVE = { state: "active", seconds: Math.ceil(IDLE_TIMEOUT_MS / 1000) };

/**
 * Absolute-deadline idle timer (MIR-09).
 *
 * Uses wall-clock time, so time spent in a background tab counts even
 * though timers are throttled there. On visibilitychange and pageshow the
 * deadline is rechecked before anything is shown; onExpire receives
 * { immediate: true } then so the caller can clear media synchronously.
 */
export function useIdleTimeout({ enabled, onExpire, hold = false }) {
  const [status, setStatus] = useState(ACTIVE);
  const deadlineRef = useRef(0);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  const holdRef = useRef(hold);
  holdRef.current = hold;

  // While held (e.g. waiting for a preview), keep pushing the deadline out;
  // when the hold ends, the full idle period starts again.
  useEffect(() => {
    if (!enabled) return;
    deadlineRef.current = Date.now() + IDLE_TIMEOUT_MS;
    setStatus((prev) => (prev.state === "active" && prev.seconds === ACTIVE.seconds ? prev : ACTIVE));
  }, [hold, enabled]);

  const extend = useCallback(() => {
    deadlineRef.current = Date.now() + IDLE_TIMEOUT_MS;
    setStatus((prev) => (prev.state === "active" && prev.seconds === ACTIVE.seconds ? prev : ACTIVE));
  }, []);

  useEffect(() => {
    if (!enabled) {
      setStatus(ACTIVE);
      return undefined;
    }
    deadlineRef.current = Date.now() + IDLE_TIMEOUT_MS;
    setStatus(ACTIVE);
    let expired = false;

    // Returns true if the session expired.
    const check = (immediate) => {
      if (expired) return true;
      if (holdRef.current) deadlineRef.current = Date.now() + IDLE_TIMEOUT_MS;
      const next = idleStatus(Date.now(), deadlineRef.current);
      if (next.state === "expired") {
        expired = true;
        onExpireRef.current?.({ immediate });
        return true;
      }
      setStatus((prev) =>
        prev.state === next.state && prev.seconds === next.seconds ? prev : next,
      );
      return false;
    };

    const onActivity = () => {
      // An old deadline that passed while away can't be revived by a tap.
      if (check(true)) return;
      deadlineRef.current = Date.now() + IDLE_TIMEOUT_MS;
      check(false);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") check(true);
    };
    const onPageShow = () => check(true);

    const timer = setInterval(() => check(false), TICK_MS);
    for (const type of ACTIVITY_EVENTS) {
      window.addEventListener(type, onActivity, { capture: true, passive: true });
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      clearInterval(timer);
      for (const type of ACTIVITY_EVENTS) {
        window.removeEventListener(type, onActivity, { capture: true });
      }
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [enabled]);

  return { ...status, extend };
}
