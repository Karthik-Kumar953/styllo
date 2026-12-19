import { getDevice } from "../kiosk/kioskDevice.js";

const TRYON_SESSION_RE = /^ts_[A-Za-z0-9_-]{6,80}$/;

/**
 * Merchant attribution for AI-credit metering (server/src/services/mirror/meter.js): at most ONE of
 * the SDK try-on session (?session=ts_...) or this kiosk device's store-scoped token. Neither carries
 * customer data. Consumer visits send nothing and are never charged to a merchant.
 */
export function attributionHeaders(search = typeof window !== "undefined" ? window.location.search : "", device = getDevice()) {
  try {
    const session = new URLSearchParams(search).get("session");
    if (session && TRYON_SESSION_RE.test(session)) return { "X-Styllo-Tryon-Session": session };
  } catch {
    /* ignore malformed query */
  }
  if (device && typeof device.token === "string" && device.token) return { "X-Styllo-Kiosk-Token": device.token };
  return {};
}
