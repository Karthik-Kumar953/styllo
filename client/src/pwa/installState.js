/* Holds the deferred `beforeinstallprompt` event. The listener is attached when
 * this module is first imported (from main.jsx via registerSW.js) so an early
 * event isn't missed. The prompt is only ever shown from a user gesture. */

let deferred = null;
const listeners = new Set();

function emit() {
  for (const fn of listeners) fn();
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferred = event;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    emit();
  });
}

export function subscribeInstall(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function canPromptInstall() {
  return deferred !== null;
}

/** Must be called from a click handler. Resolves to "accepted" | "dismissed" | "unavailable". */
export async function promptInstall() {
  const event = deferred;
  if (!event) return "unavailable";
  deferred = null; // a prompt event can only be used once
  emit();
  try {
    await event.prompt();
    const choice = await event.userChoice;
    return choice?.outcome === "accepted" ? "accepted" : "dismissed";
  } catch {
    return "dismissed";
  }
}

export function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    window.navigator.standalone === true
  );
}
