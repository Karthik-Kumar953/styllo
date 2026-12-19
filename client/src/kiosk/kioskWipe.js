/**
 * What "wipe the shopper" does outside the in-memory kiosk state, kept pure
 * (everything it touches is passed in) so it can be tested with fakes.
 *
 *  1. The server forgets any unredeemed share code (best effort).
 *  2. Browser storage holds nothing personal after a wipe: every styllo.* key
 *     in local and session storage goes, except the kiosk device credential
 *     (store-scoped, no customer data) and harmless UI flags.
 *  3. Inside Mirror, the page is replaced (not pushed) by a hard navigation to
 *     the kiosk start. The document, and so every photo in its memory and the
 *     camera stream, is destroyed. `replace` keeps the previous shopper's
 *     Mirror screen out of the session history's current entry.
 */
import { KIOSK_RUN } from "./constants.js";

export const DEVICE_KEY = "styllo.kiosk.device";
const KEEP_PREFIXES = ["styllo.install."]; // PWA "install" dismissal: not about a person
// Keys outside the styllo.* namespace that must still go: the staff admin token (AdminPanel / analyticsApi use this exact key).
export const EXTRA_WIPE_KEYS = ["styllo_admin_token"];

/** Remove shopper-related keys; returns the keys it removed. */
export function clearShopperStorage(storages, { keep = [DEVICE_KEY] } = {}) {
  const removed = [];
  for (const storage of storages || []) {
    if (!storage) continue;
    try {
      const keys = [];
      for (let i = 0; i < storage.length; i += 1) keys.push(storage.key(i));
      for (const key of keys) {
        if (typeof key !== "string" || !(key.startsWith("styllo.") || EXTRA_WIPE_KEYS.includes(key))) continue;
        if (keep.includes(key) || KEEP_PREFIXES.some((p) => key.startsWith(p))) continue;
        storage.removeItem(key);
        removed.push(key);
      }
    } catch {
      /* storage unavailable: nothing to clear */
    }
  }
  return removed;
}

/** True when the current page is not part of the kiosk shell (e.g. inside Mirror). */
export const needsHardReload = (pathname) => typeof pathname === "string" && !pathname.startsWith("/kiosk");

/** Everything outside the reducer that a wipe does. Returns what it did, for tests. */
export function runWipeEffects({ pathname, resetServer, replaceLocation, storages }) {
  try {
    const p = resetServer && resetServer();
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    /* best effort */
  }
  const removed = clearShopperStorage(storages);
  const reloaded = needsHardReload(pathname);
  if (reloaded && replaceLocation) replaceLocation(KIOSK_RUN);
  return { removed, reloaded };
}
