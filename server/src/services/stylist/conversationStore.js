/**
 * In-memory conversation store: random ids, sliding TTL, hard size cap.
 * Nothing is persisted and nothing is logged. Satisfies the same interface as the Mongo store
 * (intelligence/contracts.js): save() is in-place, exclusive() serialises turns per conversation.
 */
const crypto = require("crypto");

const ID_RE = /^[a-f0-9]{32}$/;
const MAX_HISTORY = 12;

function emptyState() {
  return {
    occasion: null,
    style: null,
    budget: null,
    city: null,
    gender: null,
    time: null,
    colors: [],
    exclusions: [],
    exCats: [], // product categories the shopper ruled out ("no tie")
    selectedOutfit: null,
    history: [],
    // internal, not part of the public constraints
    pending: null, // 'style' | 'occasion' | 'anchorColor'
    askedStyle: false,
    anchor: null, // { slot, color }
    lastOutfits: [],
    shownIds: [],
    // M9 session state (all explicit, none inferred silently)
    rev: 0, // increments once per committed message
    count: null, // how many looks the shopper asked for (cap applied by the engine)
    each: false, // budget applies to each look
    wardrobeScope: false, // "use only my wardrobe"
    pins: {}, // { [lookId]: [productId] } pieces to keep when editing a look
    nextLookId: 1,
    chosen: null, // { lookId, productId, variantId } piece the shopper asked to try
    pendingIntent: null, // parsed request waiting for "which look?"
    language: null,
    // M10 additions (contracts.js). Old documents / objects without them load with these defaults via hydrateState().
    looks: {}, // { [lookId]: { versions: [...], current } }
    pendingQuestion: null,
    proposals: [],
    sessionPrefs: { colors: [], avoidColors: [], materials: [] },
  };
}

const isPlainObject = (v) => v != null && typeof v === "object" && !Array.isArray(v);

/**
 * Full state from any stored/legacy state: every field the current emptyState() has is present,
 * stored values win, and container fields with the wrong type fall back to their default.
 */
function hydrateState(state) {
  const base = emptyState();
  const src = isPlainObject(state) ? state : {};
  const out = { ...base, ...src };
  for (const k of Object.keys(base)) {
    const d = base[k];
    if (Array.isArray(d)) {
      if (!Array.isArray(out[k])) out[k] = d;
    } else if (isPlainObject(d)) {
      if (!isPlainObject(out[k])) out[k] = d;
    } else if (out[k] === undefined) out[k] = d;
  }
  out.sessionPrefs = {
    colors: Array.isArray(out.sessionPrefs.colors) ? out.sessionPrefs.colors : [],
    avoidColors: Array.isArray(out.sessionPrefs.avoidColors) ? out.sessionPrefs.avoidColors : [],
    materials: Array.isArray(out.sessionPrefs.materials) ? out.sessionPrefs.materials : [],
  };
  if (!Number.isInteger(out.rev) || out.rev < 0) out.rev = 0;
  return out;
}

function createConversationStore({ ttlMs = 30 * 60 * 1000, max = 500, now = () => Date.now() } = {}) {
  const map = new Map();
  const chains = new Map(); // conversation id -> tail promise of exclusive() runs

  function sweep() {
    const t = now();
    for (const [id, c] of map) if (t - c.updatedAt > ttlMs) map.delete(id);
  }
  function evictIfFull() {
    while (map.size >= max) {
      let oldest = null;
      for (const [id, c] of map) if (!oldest || c.updatedAt < oldest.c.updatedAt) oldest = { id, c };
      if (!oldest) break;
      map.delete(oldest.id);
    }
  }

  return {
    /** binding: { owner, scope } - who this conversation belongs to (authenticated user or anonymous client) and the shop scope. */
    create(binding = {}) {
      sweep();
      evictIfFull();
      const id = crypto.randomBytes(16).toString("hex");
      const conv = {
        id,
        state: emptyState(),
        wardrobe: [],
        owner: binding.owner || null,
        scope: binding.scope || "",
        recent: new Map(), // clientMessageId -> response (idempotent replays)
        queue: Promise.resolve(), // legacy per-conversation serialisation; exclusive() supersedes it
        rev: 0,
        createdAt: now(),
        updatedAt: now(),
      };
      map.set(id, conv);
      return conv;
    },
    /**
     * Resume only for the same owner and shop scope.
     * -> { conv } or { conv: null, reason: 'invalid'|'not_found'|'owner_mismatch'|'scope_mismatch' }
     */
    resume(id, binding = {}) {
      if (id == null || id === "") return { conv: null, reason: null };
      const c = this.get(id);
      if (!c) return { conv: null, reason: typeof id === "string" && ID_RE.test(id) ? "not_found" : "invalid" };
      if ((c.owner || null) !== (binding.owner || null)) return { conv: null, reason: "owner_mismatch" };
      if ((c.scope || "") !== (binding.scope || "")) return { conv: null, reason: "scope_mismatch" };
      return { conv: c };
    },
    get(id) {
      if (typeof id !== "string" || !ID_RE.test(id)) return null;
      const c = map.get(id);
      if (!c) return null;
      if (now() - c.updatedAt > ttlMs) {
        map.delete(id);
        return null;
      }
      c.updatedAt = now();
      return c;
    },
    reset(id) {
      const c = this.get(id);
      if (!c) return false;
      c.state = emptyState();
      c.recent = new Map();
      return true;
    },
    /** In-place store: nothing to compare-and-set, the conversation object IS the stored record. */
    save(conv, { prevRev } = {}) {
      if (!conv || typeof conv.id !== "string") throw Object.assign(new Error("invalid conversation"), { code: "invalid_conversation" });
      conv.rev = conv.state && Number.isInteger(conv.state.rev) ? conv.state.rev : Number.isInteger(prevRev) ? prevRev + 1 : conv.rev || 0;
      conv.updatedAt = now();
      if (map.has(conv.id)) map.set(conv.id, conv);
      return { ok: true };
    },
    /** Runs fn after every earlier exclusive() for the same id has settled; fn's result/rejection is returned to the caller only. */
    exclusive(id, fn) {
      const key = String(id);
      const prev = chains.get(key) || Promise.resolve();
      const run = prev.then(() => fn());
      const tail = run.then(
        () => {},
        () => {},
      );
      chains.set(key, tail);
      tail.then(() => {
        if (chains.get(key) === tail) chains.delete(key);
      });
      return run;
    },
    kind: "memory",
    delete: (id) => map.delete(id),
    size: () => map.size,
    sweep,
  };
}

function pushHistory(state, entry) {
  state.history.push(entry);
  if (state.history.length > MAX_HISTORY) state.history.splice(0, state.history.length - MAX_HISTORY);
}

module.exports = { createConversationStore, emptyState, hydrateState, pushHistory, ID_RE, MAX_HISTORY };
