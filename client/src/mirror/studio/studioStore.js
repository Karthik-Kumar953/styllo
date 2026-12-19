/**
 * In-memory selection for the garment studio (category, options, extra
 * photos). A tiny external store, because the request is built in
 * generationApi.js, outside the React tree that edits it.
 *
 * Extra photos are held as blobs in this tab only, are bound to one Mirror
 * session, and are dropped when the session changes, the page is hidden for
 * good, or the generate panel goes away.
 */
import { DEFAULT_CATEGORY, extraRoles } from "./categories.js";

const INITIAL_OPTIONS = { occasion: "", targetColor: "", description: "", dropReference: "" };

function initial() {
  return { sessionId: null, category: DEFAULT_CATEGORY, options: { ...INITIAL_OPTIONS }, extras: {}, inputMaxEdge: 500 };
}

let state = initial();
const listeners = new Set();

function set(next) {
  state = next;
  for (const l of listeners) l();
}

export const studioStore = {
  getState: () => state,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** A new Mirror session starts from the default shirt flow with no extra photos. */
  bindSession(sessionId) {
    if (state.sessionId === sessionId) return;
    set({ ...initial(), sessionId, inputMaxEdge: state.inputMaxEdge });
  },
  setInputMaxEdge(value) {
    if (Number.isFinite(value) && value > 0 && value !== state.inputMaxEdge) set({ ...state, inputMaxEdge: value });
  },
  setCategory(category) {
    if (category === state.category) return;
    const allowed = new Set(extraRoles(category).map((x) => x.role));
    const extras = Object.fromEntries(Object.entries(state.extras).filter(([role]) => allowed.has(role)));
    set({ ...state, category, extras, options: { ...state.options, dropReference: "", ...(category === DEFAULT_CATEGORY ? { occasion: "" } : {}) } });
  },
  setOption(name, value) {
    set({ ...state, options: { ...state.options, [name]: value } });
  },
  setExtra(role, photo) {
    const previous = state.extras[role];
    const version = previous ? previous.version + 1 : 1;
    set({ ...state, extras: { ...state.extras, [role]: { ...photo, version } }, options: { ...state.options, dropReference: "" } });
  },
  removeExtra(role) {
    if (!state.extras[role]) return;
    const { [role]: _gone, ...rest } = state.extras;
    set({ ...state, extras: rest, options: { ...state.options, dropReference: "" } });
  },
  /** Drop the extra photos only; the category and text choices stay. */
  clearExtras() {
    if (Object.keys(state.extras).length) set({ ...state, extras: {} });
  },
  /** Leaving Mirror: forget the session binding, category and every text field. */
  dispose() {
    set({ ...initial(), inputMaxEdge: state.inputMaxEdge });
  },
  reset() {
    set({ ...initial(), sessionId: state.sessionId, inputMaxEdge: state.inputMaxEdge });
  },
};

if (typeof window !== "undefined") {
  // Leaving for good (not a back-forward cache stash) drops the extra photos.
  window.addEventListener("pagehide", (e) => {
    if (!e.persisted) studioStore.clearExtras();
  });
}
