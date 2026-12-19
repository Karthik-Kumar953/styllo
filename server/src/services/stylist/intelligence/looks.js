/**
 * Versioned look registry (M10.1).
 *
 * state.looks = { [lookId]: { versions: [{ v, items, total, rev, reason }], current } }
 *   - a look keeps its id for life; every real change to its items creates a NEW version (v = highest + 1)
 *   - `current` is a pointer to the version being shown; "show the previous version" only moves the pointer
 *   - each version records its `parent` (the version that was current when it was made), so "previous" follows the
 *     branch the shopper is on; documents stored before `parent` existed fall back to numeric order
 *   - items are immutable snapshots of the engine's internal item objects (productId, variantId, price...)
 *   - state.lastOutfits stays the DISPLAY ORDER of the current versions (the engine's own list)
 *   - caps: LIMITS.maxVersionsPerLook per look, LIMITS.maxLooksInRegistry looks (oldest, not on screen, evicted)
 *
 * Nothing here talks to the catalogue: a look is re-rendered from what was stored, never regenerated.
 * Plain functions over a state object so they are unit-testable and reusable as graph nodes later.
 */
const { LIMITS } = require("./contracts");
const composer = require("../composer");

const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const itemKey = (i) => (i && (i.productId || i.wardrobeId || i.name)) || "";
/** Pieces that cost money: not owned, not an unpriced suggestion. */
const isBuy = (i) => !!i && !(i.source === "wardrobe" || i.owned || i.source === "suggestion");

/** Identity of a set of items (slot, product, variant, price): equal signature means "nothing changed". */
function signature(items) {
  return (items || [])
    .map((i) => `${i.slot || ""}:${itemKey(i)}:${i.variantId || ""}:${isBuy(i) ? i.price ?? "" : "own"}`)
    .sort()
    .join("|");
}

function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const k of Object.keys(o)) deepFreeze(o[k]);
  }
  return o;
}

/** Immutable copy of items for the registry. */
function snapshotItems(items) {
  return deepFreeze(structuredClone((items || []).map((i) => ({ ...i }))));
}

function totalOf(items) {
  const buy = (items || []).filter(isBuy);
  return buy.length ? buy.reduce((n, i) => n + (Number(i.price) || 0), 0) : null;
}

/** Fill the M10 containers on an old or partial state (never throws). */
function ensureRegistry(state) {
  if (!isObj(state.looks)) state.looks = {};
  for (const [id, look] of Object.entries(state.looks)) {
    if (!isObj(look) || !Array.isArray(look.versions) || !look.versions.length) delete state.looks[id];
    else if (!look.versions.some((v) => v.v === look.current)) look.current = look.versions[look.versions.length - 1].v;
  }
  if (!Array.isArray(state.lastOutfits)) state.lastOutfits = [];
  return state.looks;
}

const maxVersion = (look) => look.versions.reduce((m, v) => Math.max(m, v.v), 0);
const versionOf = (look, v) => look.versions.find((x) => x.v === v) || null;
const currentOf = (look) => (look ? versionOf(look, look.current) : null);

/**
 * The version the current one was made from, else null. Each version records its `parent` (the version that was
 * current when it was created), so after "go back to v1, then change it" the previous version of the new v3 is v1,
 * not the abandoned branch v2. A version stored before parents existed (parent undefined) or whose parent has been
 * trimmed away falls back to the highest stored version number below the current one.
 */
function previousOf(look) {
  const cur = currentOf(look);
  if (!cur) return null;
  if (cur.parent === null) return null; // the first version of a look
  if (Number.isInteger(cur.parent)) {
    const parent = versionOf(look, cur.parent);
    if (parent) return parent;
  }
  const older = look.versions.filter((v) => v.v < cur.v).sort((a, b) => b.v - a.v);
  return older[0] || null;
}

/** The highest stored version (the newest one, whichever branch it is on). */
const latestOf = (look) => look.versions.reduce((m, v) => (!m || v.v > m.v ? v : m), null);

/** Record a new version of one look (always appends; caller decides that something changed). */
function recordVersion(state, lookId, items, { rev = 0, reason = "edit" } = {}) {
  ensureRegistry(state);
  const look = state.looks[lookId] || (state.looks[lookId] = { versions: [], current: 0 });
  const v = maxVersion(look) + 1;
  // The new version continues from the one being shown (which may be an older one the shopper stepped back to).
  const parent = look.versions.length && versionOf(look, look.current) ? look.current : null;
  look.versions.push({ v, items: snapshotItems(items), total: totalOf(items), rev, reason: String(reason).slice(0, 40), parent });
  look.current = v;
  while (look.versions.length > LIMITS.maxVersionsPerLook) {
    const drop = look.versions.filter((x) => x.v !== look.current).sort((a, b) => a.v - b.v)[0];
    if (!drop) break;
    look.versions.splice(look.versions.indexOf(drop), 1);
  }
  return v;
}

/** Drop the registry's oldest looks that are not on screen once the cap is exceeded. */
function evict(state) {
  const ids = Object.keys(state.looks);
  if (ids.length <= LIMITS.maxLooksInRegistry) return;
  const shown = new Set(state.lastOutfits.map((o) => o.id));
  const lastRev = (id) => state.looks[id].versions.reduce((m, v) => Math.max(m, v.rev || 0), 0);
  const victims = ids.filter((id) => !shown.has(id)).sort((a, b) => lastRev(a) - lastRev(b));
  while (Object.keys(state.looks).length > LIMITS.maxLooksInRegistry && victims.length) delete state.looks[victims.shift()];
}

/**
 * Bring the registry in line with the board the engine is about to commit.
 * Unchanged looks keep their version; changed items append a version; new ids start at v1.
 * -> [{ id, version, created, changed }]
 */
function syncFromBoard(state, { rev = 0, reasons = {}, defaultReason = "new" } = {}) {
  ensureRegistry(state);
  const out = [];
  for (const o of state.lastOutfits) {
    if (!o || !o.id) continue;
    const look = state.looks[o.id];
    const cur = currentOf(look);
    if (!look || !cur) {
      const v = recordVersion(state, o.id, o.items, { rev, reason: reasons[o.id] || defaultReason });
      out.push({ id: o.id, version: v, created: true, changed: false });
    } else if (signature(o.items) !== signature(cur.items)) {
      // The pointer may sit on an older version the shopper stepped back to; a new edit branches from there.
      const v = recordVersion(state, o.id, o.items, { rev, reason: reasons[o.id] || "edit" });
      out.push({ id: o.id, version: v, created: false, changed: true });
    }
  }
  evict(state);
  return out;
}

/** A fresh, mutable engine outfit built from a stored version (never from the catalogue). */
function restoreOutfit(state, lookId, v) {
  const look = state.looks && state.looks[lookId];
  if (!look) return null;
  const ver = v == null ? currentOf(look) : versionOf(look, v);
  if (!ver) return null;
  const items = structuredClone(ver.items.map((i) => ({ ...i })));
  const o = composer.finalize(items, 0);
  o.id = lookId;
  return o;
}

/** Move the pointer; the caller replaces state.lastOutfits[i] with restoreOutfit(). */
function setCurrent(state, lookId, v) {
  const look = state.looks[lookId];
  if (!look || !versionOf(look, v)) return false;
  look.current = v;
  return true;
}

const nameOf = (i) => String(i.name || i.productId || "").slice(0, 120);

/** Comparison DTO between two stored versions of one look. */
function compareVersions(state, lookId, fromV, toV) {
  const look = state.looks[lookId];
  const a = look && versionOf(look, fromV);
  const b = look && versionOf(look, toV);
  if (!a || !b) return null;
  const an = a.items.map(nameOf);
  const bn = b.items.map(nameOf);
  const count = (list) => list.reduce((m, n) => m.set(n, (m.get(n) || 0) + 1), new Map());
  const ac = count(an);
  const bc = count(bn);
  const added = bn.filter((n) => (bc.get(n) || 0) > (ac.get(n) || 0)).filter((n, i, l) => l.indexOf(n) === i);
  const removed = an.filter((n) => (ac.get(n) || 0) > (bc.get(n) || 0)).filter((n, i, l) => l.indexOf(n) === i);
  return {
    lookId,
    from: { version: a.v, total: a.total, items: an },
    to: { version: b.v, total: b.total, items: bn },
    added,
    removed,
    priceDelta: (b.total || 0) - (a.total || 0),
  };
}

/** Public decoration for one displayed look: { version, versions } (versions = highest version number so far). */
function lookMeta(state, lookId) {
  const look = state.looks && state.looks[lookId];
  if (!look) return { version: 1, versions: 1 };
  return { version: look.current, versions: maxVersion(look) };
}

/** Index in state.lastOutfits of the look edited most recently (a look with more than one version), or -1. */
function lastEditedIndex(state) {
  let best = -1;
  let bestRev = -1;
  state.lastOutfits.forEach((o, i) => {
    const look = state.looks[o.id];
    if (!look || look.versions.length < 2) return;
    const rev = look.versions.reduce((m, v) => Math.max(m, v.rev || 0), 0);
    if (rev > bestRev) {
      bestRev = rev;
      best = i;
    }
  });
  return best;
}

module.exports = {
  signature,
  snapshotItems,
  totalOf,
  isBuy,
  itemKey,
  ensureRegistry,
  recordVersion,
  syncFromBoard,
  restoreOutfit,
  setCurrent,
  compareVersions,
  lookMeta,
  lastEditedIndex,
  previousOf,
  latestOf,
  currentOf,
  versionOf,
  maxVersion,
  evict,
};
