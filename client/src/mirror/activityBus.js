/**
 * A tiny activity signal from Mirror to whatever shell is hosting it (today:
 * the store kiosk's idle timer). Mirror holds its own 2-minute timer open while
 * a render is in flight and when auto-capture takes a photo; those are not DOM
 * input events, so the kiosk would otherwise wipe the shopper mid-render.
 * No payload, no data: only "the shopper is still here".
 */
export const ACTIVITY_EVENT = "styllo:activity";

export function signalActivity(target = typeof window !== "undefined" ? window : null) {
  try {
    target?.dispatchEvent(new Event(ACTIVITY_EVENT));
  } catch {
    /* nothing is listening, or events are unavailable: harmless */
  }
}

/** Subscribe; returns the unsubscribe function. */
export function onActivitySignal(handler, target = typeof window !== "undefined" ? window : null) {
  if (!target) return () => {};
  target.addEventListener(ACTIVITY_EVENT, handler);
  return () => target.removeEventListener(ACTIVITY_EVENT, handler);
}
