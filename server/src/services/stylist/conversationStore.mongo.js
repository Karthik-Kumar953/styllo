/**
 * Durable (MongoDB) conversation store. Same interface and reason codes as the in-memory store
 * (intelligence/contracts.js), so the engine runs unchanged on either:
 *
 *   create(binding) / resume(id, binding) / get(id) / save(conv, { prevRev }) / exclusive(id, fn) / delete(id) / reset(id)
 *
 * Guarantees
 *   - Ownership + scope: resume() answers owner_mismatch / scope_mismatch exactly like the memory store.
 *   - Expiry: enforced on every read (expiresAt < now => not_found, deleted best-effort) and by a TTL index.
 *     Expiry slides forward on every successful save.
 *   - Revisions: save() is an atomic compare-and-set on `rev`; a stale writer gets code "conversation_conflict".
 *   - No orphans: create() writes nothing. It returns an unsaved conversation (rev 0, persisted: false); the first
 *     successful save() inserts the document (a duplicate _id is a "conversation_conflict"). A chat that fails or is
 *     aborted before its first save leaves nothing behind, and resume() of a never-saved id is "not_found".
 *   - Concurrency: exclusive() serialises turns of one conversation inside this process; other processes
 *     are caught by the compare-and-set.
 *   - Restart recovery: state, wardrobe metadata and the last `maxRecent` client-message replies live in the document.
 *   - Privacy: conv.coords, photos, image bytes, data: URLs, provider payloads and credentials are never written.
 *   - Not connected (mongoose readyState !== 1): every method throws an Error with code "store_unavailable".
 *     The store never connects by itself.
 *
 * Nothing here logs.
 */
const crypto = require("crypto");
const { emptyState, hydrateState, ID_RE } = require("./conversationStore");

const MAX_WARDROBE = 60;
const MAX_DEPTH = 14;
const MAX_STRING = 8000; // a longer string in conversation data is not text we produced (e.g. bare base64)
const CMID_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** Keys that must never be persisted anywhere in a conversation document (matched case-insensitively). */
const FORBIDDEN_KEYS = new Set(
  [
    // precise location of the shopper
    "coords", "coordinates", "latitude", "longitude", "userlocation",
    // customer photographs / raw image data
    "photo", "photourl", "photos", "selfie", "userphoto", "userimage", "imagedata", "imagebase64", "base64", "dataurl", "frame", "snapshot", "bytes", "buffer",
    // credentials and provider payloads
    "apikey", "api_key", "token", "accesstoken", "refreshtoken", "authorization", "password", "secret", "cookie", "credentials",
    "rawresponse", "providerpayload", "providerresponse", "llmresponse", "rawllm",
  ].map((k) => k.toLowerCase()),
);

const isDataUrl = (s) => /^\s*data:/i.test(s);

/**
 * Deep copy that is safe to persist: drops data: URLs, over-long strings, binary values, functions,
 * undefined, "$"-prefixed / dotted keys and FORBIDDEN_KEYS. Arrays lose offending elements.
 */
function sanitizeForStore(value, depth = 0) {
  if (depth > MAX_DEPTH) return undefined;
  if (value == null) return value === null ? null : undefined;
  const t = typeof value;
  if (t === "string") return isDataUrl(value) || value.length > MAX_STRING ? undefined : value;
  if (t === "number") return Number.isFinite(value) ? value : undefined;
  if (t === "boolean") return value;
  if (t !== "object") return undefined; // function, symbol, bigint
  if (value instanceof Date) return value;
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return undefined;
  if (value instanceof Map) return sanitizeForStore(Object.fromEntries(value), depth);
  if (value instanceof Set) return sanitizeForStore([...value], depth);
  if (Array.isArray(value)) {
    const out = [];
    for (const v of value) {
      const c = sanitizeForStore(v, depth + 1);
      if (c !== undefined) out.push(c);
    }
    return out;
  }
  const out = {};
  for (const k of Object.keys(value)) {
    if (k.startsWith("$") || k.includes(".") || FORBIDDEN_KEYS.has(k.toLowerCase())) continue;
    const c = sanitizeForStore(value[k], depth + 1);
    if (c !== undefined) out[k] = c;
  }
  return out;
}

const text = (v, n) => (typeof v === "string" && !isDataUrl(v) ? v.slice(0, n) : "");

/** Wardrobe items reduced to the safe metadata fields sanitizeWardrobe() produces; everything else (images, urls, extras) is dropped. */
function sanitizeWardrobeForStore(items) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const r of items.slice(0, MAX_WARDROBE)) {
    if (!r || typeof r !== "object") continue;
    const wardrobeId = text(r.wardrobeId, 64);
    const name = text(r.name, 60);
    if (!name) continue;
    out.push({
      wardrobeId,
      name,
      category: text(r.category, 40),
      slot: text(r.slot, 20),
      family: typeof r.family === "string" ? text(r.family, 30) : null,
      color: typeof r.color === "string" ? text(r.color, 30) : null,
      styles: Array.isArray(r.styles) ? r.styles.filter((s) => typeof s === "string" && !isDataUrl(s)).slice(0, 3).map((s) => s.slice(0, 30)) : [],
      occasions: Array.isArray(r.occasions) ? r.occasions.filter((s) => typeof s === "string" && !isDataUrl(s)).slice(0, 6).map((s) => s.slice(0, 30)) : [],
      price: Number.isFinite(r.price) ? r.price : 0,
      owned: true,
      source: "wardrobe",
      gender: text(r.gender, 10) || "unisex",
    });
  }
  return out;
}

const storeError = (code, message) => Object.assign(new Error(message), { code });

function createMongoConversationStore({ Model, ttlMs = 30 * 60 * 1000, now = () => Date.now(), maxRecent = 20, connection } = {}) {
  const M = Model || require("../../models/StylistConversation");
  const conn = connection || M.db;
  const t = () => +now(); // `now` may return a Date or epoch ms
  const chains = new Map(); // conversation id -> tail promise of exclusive() runs

  function assertReady() {
    if (!conn || conn.readyState !== 1) throw storeError("store_unavailable", "conversation store unavailable");
  }

  const expiryFrom = (ms) => new Date(ms + ttlMs);

  function toConv(doc) {
    const state = hydrateState(doc.state);
    state.rev = Number.isInteger(doc.rev) ? doc.rev : state.rev;
    const recent = new Map();
    for (const r of Array.isArray(doc.recent) ? doc.recent : []) if (r && typeof r.cmid === "string") recent.set(r.cmid, r.data);
    return {
      id: String(doc._id),
      state,
      wardrobe: Array.isArray(doc.wardrobe) ? doc.wardrobe : [],
      owner: doc.owner || null,
      scope: doc.scope || "",
      recent,
      rev: state.rev,
      createdAt: +doc.createdAt,
      updatedAt: +doc.updatedAt,
      persisted: true,
    };
  }

  async function load(id) {
    if (typeof id !== "string" || !ID_RE.test(id)) return null;
    const doc = await M.findById(id).lean();
    if (!doc) return null;
    if (+doc.expiresAt < t()) {
      M.deleteOne({ _id: id, expiresAt: doc.expiresAt }).catch(() => {}); // best effort; the TTL index is the backstop
      return null;
    }
    return doc;
  }

  const store = {
    kind: "mongo",

    /** Waits for the model's indexes (TTL, owner). Optional; the TTL index is also built lazily by mongoose autoIndex. */
    async ready() {
      assertReady();
      await M.init();
    },

    async create(binding = {}) {
      assertReady();
      const id = crypto.randomBytes(16).toString("hex");
      const at = t();
      const state = emptyState();
      // Nothing is written until the first successful save(): see the header.
      return { id, state, wardrobe: [], owner: binding.owner || null, scope: binding.scope || "", recent: new Map(), rev: state.rev, createdAt: at, updatedAt: at, persisted: false };
    },

    async resume(id, binding = {}) {
      assertReady();
      if (id == null || id === "") return { conv: null, reason: null };
      const c = await store.get(id);
      if (!c) return { conv: null, reason: typeof id === "string" && ID_RE.test(id) ? "not_found" : "invalid" };
      if ((c.owner || null) !== (binding.owner || null)) return { conv: null, reason: "owner_mismatch" };
      if ((c.scope || "") !== (binding.scope || "")) return { conv: null, reason: "scope_mismatch" };
      return { conv: c };
    },

    async get(id) {
      assertReady();
      const doc = await load(id);
      return doc ? toConv(doc) : null;
    },

    /**
     * Compare-and-set on rev: writes only if the stored rev is still prevRev, then rev = prevRev + 1
     * (state.rev is kept equal). Throws code "conversation_conflict" when another writer got there first.
     */
    async save(conv, { prevRev } = {}) {
      assertReady();
      if (!conv || typeof conv.id !== "string" || !ID_RE.test(conv.id)) throw storeError("invalid_conversation", "invalid conversation");
      const base = Number.isInteger(prevRev) ? prevRev : conv.rev;
      if (!Number.isInteger(base) || base < 0) throw storeError("invalid_rev", "prevRev must be a non-negative integer");
      const rev = base + 1;
      const at = t();
      const state = sanitizeForStore(conv.state) || emptyState();
      state.rev = rev;
      const recent = [];
      const entries = conv.recent instanceof Map ? [...conv.recent.entries()] : [];
      for (const [cmid, data] of entries.slice(-maxRecent)) {
        if (typeof cmid !== "string" || !CMID_RE.test(cmid)) continue;
        const clean = sanitizeForStore(data);
        if (clean !== undefined) recent.push({ cmid, data: clean });
      }
      if (conv.persisted === false) {
        // First save of a conversation create() handed out: insert it (the _id is unique, so a second writer conflicts).
        try {
          await M.create({
            _id: conv.id,
            owner: conv.owner || null,
            scope: conv.scope || "",
            rev,
            state,
            wardrobe: sanitizeWardrobeForStore(conv.wardrobe),
            recent,
            expiresAt: expiryFrom(at),
            createdAt: new Date(Number.isFinite(conv.createdAt) ? conv.createdAt : at),
            updatedAt: new Date(at),
          });
        } catch (err) {
          if (err && (err.code === 11000 || err.code === 11001)) throw storeError("conversation_conflict", "conversation was changed by another request");
          throw err;
        }
        conv.persisted = true;
      } else {
        const res = await M.updateOne(
          { _id: conv.id, rev: base, owner: conv.owner || null, scope: conv.scope || "" },
          { $set: { rev, state, wardrobe: sanitizeWardrobeForStore(conv.wardrobe), recent, expiresAt: expiryFrom(at), updatedAt: new Date(at) } },
        );
        if (!res || res.matchedCount !== 1) throw storeError("conversation_conflict", "conversation was changed by another request");
      }
      conv.rev = rev;
      if (conv.state && typeof conv.state === "object") conv.state.rev = rev;
      conv.updatedAt = at;
      return { ok: true };
    },

    /** In-process serialisation of turns for one conversation; cross-process races are caught by save()'s CAS. */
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

    async delete(id) {
      assertReady();
      if (typeof id !== "string" || !ID_RE.test(id)) return false;
      const r = await M.deleteOne({ _id: id });
      return r.deletedCount > 0;
    },

    /** Empties the state and the remembered replies (keeps owner, scope, wardrobe). */
    async reset(id) {
      assertReady();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const doc = await load(id);
        if (!doc) return false;
        const rev = (Number.isInteger(doc.rev) ? doc.rev : 0) + 1;
        const state = emptyState();
        state.rev = rev;
        const at = t();
        const res = await M.updateOne({ _id: id, rev: doc.rev }, { $set: { rev, state, recent: [], expiresAt: expiryFrom(at), updatedAt: new Date(at) } });
        if (res && res.matchedCount === 1) return true;
      }
      throw storeError("conversation_conflict", "conversation was changed by another request");
    },

    async size() {
      assertReady();
      return M.countDocuments({ expiresAt: { $gte: new Date(t()) } });
    },

    /** Deletes expired documents now (the TTL monitor does this about once a minute anyway). */
    async sweep() {
      assertReady();
      const r = await M.deleteMany({ expiresAt: { $lt: new Date(t()) } });
      return r.deletedCount;
    },
  };
  return store;
}

module.exports = { createMongoConversationStore, sanitizeForStore, sanitizeWardrobeForStore };
