/**
 * Pure helpers for the stylist screen (no React, no network, no storage) so the
 * rules that matter can be unit-tested:
 *   - the try-on CONFIRM step (advice vs action): navigate once, only on confirm;
 *   - when to fetch / attach the shopper's wardrobe;
 *   - honest AI-assist notes, error codes, request ids.
 */

/** Both spellings exist: the router uses "rate_limited", the global limiter "RATE_LIMITED". */
export function isRateLimited(code) {
  return String(code || "").toLowerCase() === "rate_limited";
}

export function isTimeout(code) {
  return String(code || "").toLowerCase() === "stylist_timeout";
}

/** Short random id so a double-click or retry of one message is recognised by the server. */
export function makeClientMessageId(rand = Math.random, now = Date.now) {
  return `m-${now().toString(36)}-${Math.floor(rand() * 36 ** 8).toString(36).padStart(8, "0")}`;
}

const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"; // 64 chars: a byte & 63 is unbiased
const ID_LENGTH = 32;

/** crypto.getRandomValues when the platform has it, else null. */
function platformRandomValues() {
  const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  return c && typeof c.getRandomValues === "function" ? (arr) => c.getRandomValues(arr) : null;
}

/**
 * Anonymous client id for conversation ownership: it is the bearer secret for anonymous conversations,
 * so it comes from crypto.getRandomValues (Math.random only when no crypto exists at all). "c-" plus 32
 * characters from [A-Za-z0-9_-] (matches the server's /^[A-Za-z0-9_-]{8,64}$/); no personal data.
 */
export function makeClientId(getRandomValues = platformRandomValues(), rand = Math.random) {
  const bytes = new Uint8Array(ID_LENGTH);
  if (typeof getRandomValues === "function") getRandomValues(bytes);
  else for (let i = 0; i < ID_LENGTH; i++) bytes[i] = Math.floor(rand() * 256);
  let s = "c-";
  for (let i = 0; i < ID_LENGTH; i++) s += ID_ALPHABET[bytes[i] & 63];
  return s;
}

/* ------------------------------ wardrobe ------------------------------- */

const WARDROBE_WORDS = /wardrobe|closet|what i own|what i have|already (?:have|own)|వార్డ్\s?రోబ్|నా బట్టల|అలమారా|अलमारी|वार्डरोब|मेरे कपड़ों/iu;

/** Does this message ask for the shopper's own clothes? */
export function wantsWardrobe(text) {
  return WARDROBE_WORDS.test(String(text || "").replace(/[\u200b-\u200d\u2060\ufeff]/g, ""));
}

/**
 * Decide what to attach as `context` for a message.
 * -> { need: 'none'|'fetch'|'signin', context }
 * Only sends wardrobe item names/colours when the shopper asked for them (words in the
 * message) or switched the visible "Use my wardrobe" control on.
 */
export function planWardrobeContext({ text, toggle, signedIn, loaded, wardrobe, error }) {
  const asked = toggle || wantsWardrobe(text);
  if (!asked) return { need: "none", context: undefined };
  if (!signedIn) return { need: "signin", context: { wardrobeStatus: "signed_out" } };
  if (error) return { need: "none", context: { wardrobeStatus: "error" } };
  if (!loaded) return { need: "fetch", context: undefined };
  return { need: "none", context: { wardrobe: trimWardrobe(wardrobe), wardrobeStatus: "loaded" } };
}

/** Only fields the stylist uses; never images. */
export function trimWardrobe(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 60).map((i) => ({
    id: String(i.id ?? ""),
    name: String(i.name ?? "").slice(0, 60),
    category: String(i.category ?? "").slice(0, 40),
    color: i.color ?? (Array.isArray(i.colors) ? i.colors[0] : undefined) ?? null,
  }));
}

/* ------------------------------ AI honesty ----------------------------- */

/** True when the reply text came from templates because smart phrasing is unavailable (not merely unused). */
export function aiUnavailable(data) {
  if (!data || typeof data !== "object") return false;
  if (data.replySource === "ai_phrased") return false;
  const ai = data.ai;
  return !!ai && ai.available === false;
}

export function conversationNotice(data) {
  return !!data?.conversation?.reason;
}

/* ------------------------- try-on confirm step ------------------------- */

export const CONFIRM_IDLE = Object.freeze({ phase: "idle", action: null, garmentIndex: 0 });

/** Pieces of a look that can be tried on (the action lists them; the primary one is first). */
export function garmentsOf(action) {
  if (!action) return [];
  const list = Array.isArray(action.garments) && action.garments.length ? action.garments : [{ productId: action.productId, variantId: action.variantId, label: action.label, demo: action.demo }];
  const primary = list.findIndex((g) => g.productId === action.productId);
  return primary > 0 ? [list[primary], ...list.filter((_, i) => i !== primary)] : list;
}

/**
 * State machine for "Try on": request -> (select) -> confirm | cancel.
 * Returns { state, navigate? }; `navigate` is present exactly once, on the first confirm.
 */
export function confirmStep(state, event) {
  switch (event.type) {
    case "request": {
      const a = event.action;
      if (!a || a.type !== "try_on" || !a.productId) return { state };
      return { state: { phase: "pending", action: a, garmentIndex: 0 } };
    }
    case "select": {
      if (state.phase !== "pending") return { state };
      const n = garmentsOf(state.action).length;
      const i = Number(event.index);
      return { state: Number.isInteger(i) && i >= 0 && i < n ? { ...state, garmentIndex: i } : state };
    }
    case "cancel":
      return { state: CONFIRM_IDLE };
    case "confirm": {
      if (state.phase !== "pending") return { state }; // double-confirm, or nothing pending: no second navigation
      const nav = buildMirrorNavigation(state.action, state.garmentIndex);
      return { state: { phase: "done", action: state.action, garmentIndex: state.garmentIndex }, navigate: nav };
    }
    case "reset":
      return { state: CONFIRM_IDLE };
    default:
      return { state };
  }
}

/** Router navigation for Mirror. Mirror still needs its own consent + Generate; nothing is generated from here. */
export function buildMirrorNavigation(action, garmentIndex = 0) {
  const g = garmentsOf(action)[garmentIndex] || garmentsOf(action)[0];
  return {
    to: "/mirror",
    state: {
      productId: g.productId,
      variantId: g.variantId || undefined,
      source: "stylist",
      returnTo: action.returnTo || "/stylist",
      outfitIndex: action.outfitIndex,
      demo: !!g.demo,
    },
  };
}

/** Which action in a response is awaiting confirmation (the chat reply for "Try the second one"). */
export function pendingTryOn(data) {
  if (!data || data.intent !== "try_on") return null;
  return (data.actions || []).find((a) => a.type === "try_on" && a.requiresConfirmation) || null;
}
