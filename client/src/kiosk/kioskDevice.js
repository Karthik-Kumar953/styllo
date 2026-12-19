/**
 * The kiosk device credential: a store-scoped kiosk token, kept in
 * sessionStorage under its own key (never the staff sign-in key). It carries no
 * customer data and staff can revoke it; it also dies when the tab closes.
 */
const KEY = "styllo.kiosk.device";
const listeners = new Set();

function storage() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

let cacheRaw = null;
let cacheVal = null;

/** Stable snapshot: the same object is returned until the stored value changes (needed by useSyncExternalStore). */
export function getDevice() {
  try {
    const raw = storage()?.getItem(KEY) || null;
    if (raw !== cacheRaw) {
      cacheRaw = raw;
      let d = null;
      try {
        d = raw ? JSON.parse(raw) : null;
      } catch {
        d = null;
      }
      cacheVal = d && typeof d.token === "string" && d.storeId ? d : null;
    }
    if (cacheVal && cacheVal.expiresAt && new Date(cacheVal.expiresAt).getTime() <= Date.now()) {
      storage()?.removeItem(KEY);
      cacheRaw = null;
      cacheVal = null;
    }
    return cacheVal;
  } catch {
    return null;
  }
}

export function saveDevice({ token, kioskId, storeId, storeName, expiresAt }) {
  try {
    storage()?.setItem(KEY, JSON.stringify({ token, kioskId, storeId, storeName, expiresAt }));
  } catch {
    /* storage unavailable: the kiosk would need re-pairing after a reload */
  }
  listeners.forEach((l) => l());
}

export function clearDevice() {
  try {
    storage()?.removeItem(KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

/** Called when the device credential changes (paired, revoked, expired). */
export function onDeviceChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
