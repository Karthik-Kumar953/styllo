/** Kiosk limits. Server-side twins live in server/src/services/kiosk/constants.js. */
export const KIOSK_BASE = "/kiosk";
export const KIOSK_RUN = "/kiosk/run";
export const MAX_SHORTLIST = 8;
export const COMPARE_MIN = 2;
export const COMPARE_MAX = 4;
export const HANDOFF_TTL_SECONDS = 600;
/** Shopper session clears after this much inactivity, with a warning for the last WARN_MS. */
export const IDLE_MS = 90_000;
export const WARN_MS = 15_000;
export const POLL_MS = 10_000;
/** While the shopper is inside /mirror (which has its own 2-minute idle timer) the kiosk waits a little longer. */
export const IDLE_MS_IN_MIRROR = 150_000;
