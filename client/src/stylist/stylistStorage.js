/**
 * Browser storage for the stylist conversation. Pure (the storage is a parameter) so it can be
 * tested with a fake; nothing here touches the network or React.
 *
 * What is stored, and nothing else:
 *   - CONVERSATION_KEY: { id, savedAt }. Never messages, photos, outfits or personal data. It is a pointer
 *     the server can resolve (only for the same owner) after a refresh. Expires after 30 minutes.
 *   - CLIENT_KEY: the random anonymous client id (no personal data). The server binds an anonymous
 *     conversation to it, so without it a refresh could never resume the conversation.
 * Both live in sessionStorage under styllo.* so the kiosk wipe removes them.
 */
export const CONVERSATION_KEY = "styllo.stylist.conversation";
export const CLIENT_KEY = "styllo.stylist.client";
export const CONVERSATION_TTL_MS = 30 * 60 * 1000;

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** sessionStorage, or null when unavailable (private mode, blocked, no DOM). */
export function defaultStorage() {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch {
    return null;
  }
}

export const isValidConversationId = (id) => typeof id === "string" && ID_RE.test(id);

/** Remember which conversation to resume. Returns true when written. */
export function saveStoredConversation(id, { now = Date.now(), storage = defaultStorage() } = {}) {
  if (!isValidConversationId(id) || !storage) return false;
  try {
    storage.setItem(CONVERSATION_KEY, JSON.stringify({ id, savedAt: now }));
    return true;
  } catch {
    return false; // quota / private mode: the conversation just won't survive a refresh
  }
}

/** Remove the entry. Returns true when the call did not throw. */
export function removeStoredConversation({ storage = defaultStorage() } = {}) {
  if (!storage) return false;
  try {
    storage.removeItem(CONVERSATION_KEY);
    return true;
  } catch {
    return false;
  }
}

/** The raw stored id, ignoring age (used so Clear / sign-out can still ask the server to forget it). */
export function peekStoredConversationId({ storage = defaultStorage() } = {}) {
  const entry = parseEntry(readRaw(storage));
  return entry ? entry.id : null;
}

/** A valid, unexpired entry, or null. Expired or malformed entries are removed on the way. */
export function loadStoredConversation({ now = Date.now(), storage = defaultStorage() } = {}) {
  if (!storage) return null;
  const raw = readRaw(storage);
  if (raw == null) return null;
  const entry = parseEntry(raw);
  if (!entry || !(now - entry.savedAt <= CONVERSATION_TTL_MS) || entry.savedAt - now > 60_000) {
    removeStoredConversation({ storage });
    return null;
  }
  return entry;
}

function readRaw(storage) {
  if (!storage) return null;
  try {
    return storage.getItem(CONVERSATION_KEY);
  } catch {
    return null;
  }
}

function parseEntry(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    if (!isValidConversationId(v.id) || typeof v.savedAt !== "number" || !Number.isFinite(v.savedAt)) return null;
    return { id: v.id, savedAt: v.savedAt };
  } catch {
    return null;
  }
}

/** Stable anonymous client id for this tab session; created once and kept so a refresh can resume. */
export function loadOrCreateClientId(makeId, { storage = defaultStorage() } = {}) {
  try {
    const existing = storage?.getItem(CLIENT_KEY);
    if (isValidConversationId(existing)) return existing;
  } catch {
    /* fall through to a fresh id */
  }
  const fresh = makeId();
  try {
    storage?.setItem(CLIENT_KEY, fresh);
  } catch {
    /* unavailable: in-memory only */
  }
  return fresh;
}

/**
 * Clear / sign-out: remove the stored entry and ask the server to delete every conversation id we know
 * (the live one and the stored one), best effort. `deleteFn` is called synchronously for each id, so on
 * sign-out the request is built before the auth token is dropped. Never throws; resolves when done.
 */
export function forgetStoredConversation({ conversationId, deleteFn, storage = defaultStorage() } = {}) {
  try {
    const ids = [...new Set([conversationId, peekStoredConversationId({ storage })].filter((id) => typeof id === "string" && id))];
    removeStoredConversation({ storage });
    const pending = typeof deleteFn === "function" ? ids.map((id) => {
          try {
            return Promise.resolve(deleteFn(id)).catch(() => undefined);
          } catch {
            return Promise.resolve();
          }
        }) : [];
    return Promise.all(pending).then(() => ids);
  } catch {
    return Promise.resolve([]);
  }
}

/**
 * Lazy, rotatable anonymous client id. Nothing is read or written until get() is called (so merely loading
 * the app writes nothing). The id is re-read from storage every time, so a storage wipe (kiosk) really ends
 * it; it is held in memory only when storage cannot be written.
 *   - peek(): the current id or null, never creates one (used by GET / DELETE).
 *   - rotate(): forget the id so the next get() makes a fresh one; conversations still held by the old id
 *     on the server become unreachable from this device.
 */
export function createClientIdStore({ makeId, storage: fixedStorage } = {}) {
  let memory = null; // only used when storage is unavailable / not writable
  const store = () => (fixedStorage !== undefined ? fixedStorage : defaultStorage());
  const readStored = () => {
    try {
      const v = store()?.getItem(CLIENT_KEY);
      return isValidConversationId(v) ? v : null;
    } catch {
      return null;
    }
  };
  return {
    peek() {
      return readStored() || memory;
    },
    get() {
      const existing = readStored();
      if (existing) return existing;
      if (memory) return memory;
      const fresh = makeId();
      try {
        store().setItem(CLIENT_KEY, fresh);
      } catch {
        memory = fresh; // unavailable: in-memory only for this page load
      }
      return fresh;
    },
    rotate() {
      memory = null;
      try {
        store()?.removeItem(CLIENT_KEY);
      } catch {
        /* nothing stored */
      }
    },
  };
}
