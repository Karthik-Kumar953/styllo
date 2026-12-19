/**
 * Pure state machine for ONE shopper's turn at the kiosk. Everything the
 * shopper does lives here (shortlist, compare picks, scans, share code, their
 * trial-room requests) and nothing else on the device holds shopper data, so
 * wiping this state is "clear the session". It has no timers or DOM access:
 * the store feeds it ACTIVITY and TICK actions with an explicit `now`.
 */
import { idleStatus } from "../mirror/idleClock.js";
import { COMPARE_MAX, COMPARE_MIN, IDLE_MS, MAX_SHORTLIST, WARN_MS } from "./constants.js";

const MAX_SCANS = 10;

export function createInitialState({ sessionId = 0, notice = null } = {}) {
  return {
    sessionId,
    phase: "attract", // attract | active
    screen: "browse", // browse | scan | shortlist | compare
    shortlist: [], // [{ productId, name, image, priceFrom, currency, variantId? }]
    compare: [], // productIds, subset of shortlist
    scans: [], // recent scanned codes (SKUs / URLs), never personal
    requests: [], // this session's trial-room requests (own ids only), refreshed by polling
    handoff: null, // { path, expiresAt, itemCount } while a share code is showing
    notice, // null | { kind } shown once
    lastActiveAt: 0,
    idle: { state: "active", seconds: Math.ceil(IDLE_MS / 1000) },
  };
}

/** Back to a brand-new, empty session on the attract screen. */
export function wipe(state, kind) {
  return createInitialState({ sessionId: state.sessionId + 1, notice: kind ? { kind } : null });
}

const clean = (item) => ({
  productId: String(item.productId),
  name: String(item.name || "Product").slice(0, 120),
  image: typeof item.image === "string" ? item.image : null,
  priceFrom: typeof item.priceFrom === "number" && Number.isFinite(item.priceFrom) ? item.priceFrom : null,
  currency: item.currency || "INR",
  ...(item.variantId ? { variantId: String(item.variantId) } : {}),
});

export const isShortlisted = (state, productId) => state.shortlist.some((i) => i.productId === productId);
export const shortlistFull = (state) => state.shortlist.length >= MAX_SHORTLIST;
export const canCompare = (state) => state.compare.length >= COMPARE_MIN && state.compare.length <= COMPARE_MAX;

export function kioskReducer(state, action) {
  switch (action.type) {
    case "BEGIN":
      if (state.phase === "active") return state;
      return { ...state, phase: "active", screen: "browse", notice: null, lastActiveAt: action.now, idle: { state: "active", seconds: Math.ceil(IDLE_MS / 1000) } };

    case "END":
      return wipe(state, "ended");

    case "ACTIVITY": {
      if (state.phase !== "active") return state;
      // A deadline that already passed cannot be revived by a late tap.
      if (idleStatus(action.now, state.lastActiveAt + (action.limitMs || IDLE_MS), WARN_MS).state === "expired") return wipe(state, "timeout");
      if (state.idle.state === "active" && state.lastActiveAt === action.now) return state;
      return { ...state, lastActiveAt: action.now, idle: { state: "active", seconds: Math.ceil(IDLE_MS / 1000) } };
    }

    case "TICK": {
      if (state.phase !== "active") return state;
      const s = idleStatus(action.now, state.lastActiveAt + (action.limitMs || IDLE_MS), WARN_MS);
      if (s.state === "expired") return wipe(state, "timeout");
      if (s.state === state.idle.state && s.seconds === state.idle.seconds) return state;
      return { ...state, idle: { state: s.state, seconds: s.seconds } };
    }

    case "GO":
      return state.screen === action.screen ? state : { ...state, screen: action.screen };

    case "SHORTLIST_ADD": {
      if (!action.item || !action.item.productId) return state;
      if (isShortlisted(state, String(action.item.productId))) return state;
      if (shortlistFull(state)) return { ...state, notice: { kind: "shortlist_full" } };
      return { ...state, shortlist: [...state.shortlist, clean(action.item)], handoff: null, notice: null };
    }

    case "SHORTLIST_REMOVE": {
      if (!isShortlisted(state, action.productId)) return state;
      return {
        ...state,
        shortlist: state.shortlist.filter((i) => i.productId !== action.productId),
        compare: state.compare.filter((id) => id !== action.productId),
        handoff: null, // a share code made before the removal no longer matches the list
        notice: null,
      };
    }

    case "SHORTLIST_VARIANT":
      return {
        ...state,
        shortlist: state.shortlist.map((i) => (i.productId === action.productId ? { ...i, variantId: action.variantId || undefined } : i)),
        handoff: null,
      };

    case "COMPARE_TOGGLE": {
      if (!isShortlisted(state, action.productId)) return state;
      if (state.compare.includes(action.productId)) return { ...state, compare: state.compare.filter((id) => id !== action.productId), notice: null };
      if (state.compare.length >= COMPARE_MAX) return { ...state, notice: { kind: "compare_full" } };
      return { ...state, compare: [...state.compare, action.productId], notice: null };
    }

    case "COMPARE_CLEAR":
      return state.compare.length ? { ...state, compare: [] } : state;

    case "SCAN_RECORD": {
      const code = String(action.code || "").slice(0, 120);
      if (!code) return state;
      return { ...state, scans: [{ code, ok: Boolean(action.ok) }, ...state.scans.filter((s) => s.code !== code)].slice(0, MAX_SCANS) };
    }

    case "REQUEST_ADD": {
      // Only requests made in THIS session are tracked, so a new shopper never sees the previous one's.
      if (!action.request || !action.request._id) return state;
      return { ...state, requests: [...state.requests.filter((q) => q._id !== action.request._id), action.request] };
    }

    case "REQUESTS_REFRESH": {
      const fresh = new Map((Array.isArray(action.requests) ? action.requests : []).map((q) => [q._id, q]));
      if (!state.requests.length) return state;
      return { ...state, requests: state.requests.map((q) => fresh.get(q._id) || q) };
    }

    case "HANDOFF_SET":
      return { ...state, handoff: action.handoff || null };

    case "HANDOFF_CLEAR":
      return state.handoff ? { ...state, handoff: null } : state;

    case "NOTICE_CLEAR":
      return state.notice ? { ...state, notice: null } : state;

    default:
      return state;
  }
}

/** Does anything shopper-specific remain? Used by tests and the exit confirmation. */
export function hasShopperData(state) {
  return Boolean(state.shortlist.length || state.compare.length || state.scans.length || state.requests.length || state.handoff);
}

/** Normalise raw scanner output before sending it for lookup. */
export function normalizeScan(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return text && text.length <= 600 ? text : null;
}
