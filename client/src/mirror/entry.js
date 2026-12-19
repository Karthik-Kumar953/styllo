/**
 * How a try-on arrives at Mirror (router state from the shop, kiosk or
 * stylist, or the SDK's ?session=ts_...). Pure helpers: no DOM, no network.
 * Everything read from router state is untrusted input and re-validated here.
 */

export const SESSION_RE = /^ts_[A-Za-z0-9_-]{6,80}$/;
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Only same-app paths: "/kiosk/run" yes, "//evil.test" or "https://..." no (no open redirect). */
export function safeReturnPath(value) {
  return typeof value === "string" && value.length <= 200 && /^\/(?![/\\])[A-Za-z0-9/_\-?=&.]*$/.test(value) ? value : null;
}

const idOrNull = (v) => (typeof v === "string" && ID_RE.test(v) ? v : null);

/**
 * Read the product the shopper came from. `state` is location.state, `search` a
 * URLSearchParams-like with .get(). Returns plain, validated fields only.
 */
export function parseMirrorEntry(state, search) {
  const s = state && typeof state === "object" ? state : {};
  const rawSession = search && typeof search.get === "function" ? search.get("session") : null;
  return {
    session: typeof rawSession === "string" && SESSION_RE.test(rawSession) ? rawSession : null,
    productId: idOrNull(s.productId),
    variantId: idOrNull(s.variantId),
    returnTo: safeReturnPath(s.returnTo),
    kiosk: s.kiosk === true,
    source: typeof s.source === "string" ? s.source.slice(0, 20) : null,
  };
}

/** A stable key for "which product is this Mirror visit about", so a change is detectable. */
export function entryKey(entry) {
  return entry.session ? `s:${entry.session}` : entry.productId ? `p:${entry.productId}:${entry.variantId || ""}` : "";
}
