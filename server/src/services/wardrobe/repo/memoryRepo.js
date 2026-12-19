const { newId, clone } = require("../../commerce/util");
const { LIMITS } = require("../constants");

const KINDS = ["items", "collections", "outfits"];

/** Strip heavy fields from an item copy: fields = "meta" | "thumb" | "full". */
function project(kind, doc, fields) {
  if (kind !== "items" || fields === "full") return doc;
  delete doc.image;
  if (fields === "meta") delete doc.thumb;
  return doc;
}

/**
 * In-memory wardrobe repository (used with COMMERCE_STORE=memory and in
 * tests). Every method takes the owning userId and only ever touches that
 * user's documents, so isolation does not depend on the caller.
 */
function createMemoryWardrobeRepo({ now = () => new Date() } = {}) {
  const T = { items: new Map(), collections: new Map(), outfits: new Map() };
  const plans = new Map(); // `${userId}|${week}`
  const meta = new Map(); // userId
  let seq = 0;
  const order = new Map();

  const mine = (kind, userId, id) => {
    const d = T[kind].get(String(id));
    return d && d.userId === String(userId) ? d : null;
  };
  const check = (kind) => {
    if (!KINDS.includes(kind)) throw new Error(`Unknown wardrobe collection ${kind}`);
  };

  const repo = {
    kind: "memory",
    async ready() {},

    async insert(kind, userId, doc) {
      check(kind);
      const t = now();
      const d = { ...clone(doc), _id: newId(), userId: String(userId), createdAt: t, updatedAt: t };
      T[kind].set(d._id, d);
      order.set(d._id, ++seq);
      return clone(d);
    },
    async get(kind, userId, id, { fields = "full" } = {}) {
      check(kind);
      const d = mine(kind, userId, id);
      return d ? project(kind, clone(d), fields) : null;
    },
    async list(kind, userId, { fields = "meta" } = {}) {
      check(kind);
      return [...T[kind].values()]
        .filter((d) => d.userId === String(userId))
        .sort((a, b) => order.get(a._id) - order.get(b._id))
        .map((d) => project(kind, clone(d), fields));
    },
    async count(kind, userId) {
      check(kind);
      let n = 0;
      for (const d of T[kind].values()) if (d.userId === String(userId)) n += 1;
      return n;
    },
    async update(kind, userId, id, patch) {
      check(kind);
      const d = mine(kind, userId, id);
      if (!d) return null;
      Object.assign(d, clone(patch), { updatedAt: now() });
      delete d.userId; // never reassignable
      d.userId = String(userId);
      return clone(d);
    },
    async remove(kind, userId, id) {
      check(kind);
      return mine(kind, userId, id) ? T[kind].delete(String(id)) : false;
    },

    /** Add a wear date to each owned item (set semantics). Returns the ids that exist. */
    async addWear(userId, itemIds, date) {
      const touched = [];
      for (const id of itemIds) {
        const d = mine("items", userId, id);
        if (!d) continue;
        if (!d.wearLog.includes(date) && d.wearLog.length < LIMITS.wearLog) d.wearLog.push(date);
        d.wearLog.sort();
        d.updatedAt = now();
        touched.push(String(id));
      }
      return touched;
    },
    async removeWear(userId, itemIds, date) {
      for (const id of itemIds) {
        const d = mine("items", userId, id);
        if (d) d.wearLog = d.wearLog.filter((x) => x !== date);
      }
    },
    async addOutfitWorn(userId, outfitId, date) {
      const d = mine("outfits", userId, outfitId);
      if (!d) return null;
      if (!d.wornDates.includes(date)) d.wornDates.push(date);
      d.wornDates.sort();
      d.updatedAt = now();
      return clone(d);
    },
    async removeOutfitWorn(userId, outfitId, date) {
      const d = mine("outfits", userId, outfitId);
      if (!d) return null;
      d.wornDates = d.wornDates.filter((x) => x !== date);
      return clone(d);
    },
    /** Remove an item id from every collection of this user. */
    async pullItem(userId, itemId) {
      for (const c of T.collections.values()) if (c.userId === String(userId)) c.itemIds = c.itemIds.filter((x) => x !== String(itemId));
    },

    async getPlan(userId, week) {
      const p = plans.get(`${userId}|${week}`);
      return p ? clone(p) : null;
    },
    async putPlan(userId, week, days) {
      const key = `${userId}|${week}`;
      const prev = plans.get(key);
      const p = { _id: prev ? prev._id : newId(), userId: String(userId), week, days: clone(days), createdAt: prev ? prev.createdAt : now(), updatedAt: now() };
      plans.set(key, p);
      return clone(p);
    },
    async listPlans(userId) {
      return [...plans.values()].filter((p) => p.userId === String(userId)).sort((a, b) => a.week.localeCompare(b.week)).map(clone);
    },

    async getDismissed(userId) {
      const m = meta.get(String(userId));
      return m ? [...m.dismissedDuplicates] : [];
    },
    async addDismissed(userId, key) {
      const m = meta.get(String(userId)) || { dismissedDuplicates: [] };
      if (!m.dismissedDuplicates.includes(key)) m.dismissedDuplicates.push(key);
      meta.set(String(userId), m);
    },

    /** Delete everything this user has stored. Returns what was removed. */
    async purgeUser(userId) {
      const uid = String(userId);
      const out = { items: 0, collections: 0, outfits: 0, plans: 0 };
      for (const kind of KINDS) {
        for (const [id, d] of T[kind]) {
          if (d.userId === uid) {
            T[kind].delete(id);
            out[kind] += 1;
          }
        }
      }
      for (const [k, p] of plans) {
        if (p.userId === uid) {
          plans.delete(k);
          out.plans += 1;
        }
      }
      meta.delete(uid);
      return out;
    },
  };
  return repo;
}

module.exports = { createMemoryWardrobeRepo };
