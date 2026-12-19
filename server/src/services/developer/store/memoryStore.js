const { newId, clone } = require("../../commerce/util");

/** In-memory developer store. Same contract as mongoStore; used with COMMERCE_STORE=memory and in tests. */
function createMemoryStore({ now = () => new Date() } = {}) {
  const T = { keys: new Map(), endpoints: new Map(), deliveries: new Map(), sessions: new Map(), usage: new Map(), idem: new Map() };
  let seq = 0;
  const order = new Map();
  const stamp = (doc) => {
    const t = now();
    const out = { ...doc, _id: doc._id || newId(), createdAt: doc.createdAt || t, updatedAt: t };
    order.set(out._id, ++seq);
    return out;
  };
  const ord = (d) => order.get(d._id) || 0;
  const get = (map, id) => (map.has(String(id)) ? clone(map.get(String(id))) : null);
  const dup = (field) => Object.assign(new Error(`Duplicate ${field}`), { code: "duplicate", field });
  const patchOf = (map, id, merchantId, patch) => {
    const d = map.get(String(id));
    if (!d || (merchantId !== undefined && d.merchantId !== String(merchantId))) return null;
    Object.assign(d, patch, { updatedAt: now() });
    return clone(d);
  };

  return {
    kind: "memory",

    // keys
    async insertKey(doc) {
      for (const k of T.keys.values()) if (k.keyHash === doc.keyHash) throw dup("keyHash");
      const k = stamp(doc);
      T.keys.set(k._id, k);
      return clone(k);
    },
    async getKey(id) {
      return get(T.keys, id);
    },
    async getKeyByHash(hash) {
      for (const k of T.keys.values()) if (k.keyHash === hash) return clone(k);
      return null;
    },
    async listKeys(merchantId) {
      return [...T.keys.values()].filter((k) => k.merchantId === String(merchantId)).sort((a, b) => ord(b) - ord(a)).map(clone);
    },
    async updateKey(id, merchantId, patch) {
      return patchOf(T.keys, id, merchantId, patch);
    },
    async touchKey(id, at) {
      const k = T.keys.get(String(id));
      if (k) k.lastUsedAt = at;
    },

    // webhook endpoints
    async insertEndpoint(doc) {
      const e = stamp(doc);
      T.endpoints.set(e._id, e);
      return clone(e);
    },
    async getEndpoint(id) {
      return get(T.endpoints, id);
    },
    async listEndpoints(merchantId) {
      return [...T.endpoints.values()].filter((e) => e.merchantId === String(merchantId)).sort((a, b) => ord(a) - ord(b)).map(clone);
    },
    async updateEndpoint(id, merchantId, patch) {
      return patchOf(T.endpoints, id, merchantId, patch);
    },
    async deleteEndpoint(id, merchantId) {
      const e = T.endpoints.get(String(id));
      if (!e || e.merchantId !== String(merchantId)) return false;
      T.endpoints.delete(e._id);
      return true;
    },

    // deliveries
    async insertDelivery(doc) {
      const d = stamp(doc);
      T.deliveries.set(d._id, d);
      return clone(d);
    },
    async getDelivery(id) {
      return get(T.deliveries, id);
    },
    async updateDelivery(id, patch) {
      return patchOf(T.deliveries, id, undefined, patch);
    },
    async listDeliveries({ merchantId, endpointId, status, skip = 0, limit = 50 } = {}) {
      const all = [...T.deliveries.values()]
        .filter((d) => d.merchantId === String(merchantId) && (!endpointId || d.endpointId === String(endpointId)) && (!status || d.status === status))
        .sort((a, b) => ord(b) - ord(a));
      return { items: all.slice(skip, skip + limit).map(clone), total: all.length };
    },
    /**
     * Compare-and-set lease for one delivery attempt: returns the delivery if it is pending and not leased by someone
     * else (lease expired or absent), stamping leaseUntil; otherwise null. Contract for a persistent store: one
     * findOneAndUpdate({ _id, status: "pending", $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] }, { $set: { leaseUntil } }).
     */
    async claimDelivery(id, { now: at = now(), leaseMs = 15000 } = {}) {
      const d = T.deliveries.get(String(id));
      if (!d || d.status !== "pending") return d ? clone(d) : null;
      if (d.leaseUntil && new Date(d.leaseUntil).getTime() > new Date(at).getTime()) return null;
      d.leaseUntil = new Date(new Date(at).getTime() + leaseMs);
      d.updatedAt = now();
      return clone(d);
    },
    async listPendingDeliveries() {
      return [...T.deliveries.values()].filter((d) => d.status === "pending").map(clone);
    },

    // try-on sessions
    // First writer wins, like the unique sessionId index on Mongo: a second insert with the same id is refused.
    async insertSession(doc) {
      if (T.sessions.has(String(doc.sessionId))) throw dup("sessionId");
      const s = stamp({ uses: 0, ...doc });
      T.sessions.set(s.sessionId, s);
      return clone(s);
    },
    async getSession(sessionId) {
      return get(T.sessions, sessionId);
    },
    /**
     * Atomically count one generation against a session: true while uses < max, false once the allowance is spent or
     * the session does not exist. Mongo: findOneAndUpdate({ sessionId, $or: [{ uses: { $lt: max } }, { uses: { $exists: false } }] }, { $inc: { uses: 1 } }).
     */
    async claimSessionUse(sessionId, max) {
      const s = T.sessions.get(String(sessionId));
      if (!s) return false;
      const used = Number.isFinite(s.uses) ? s.uses : 0;
      if (used >= max) return false;
      s.uses = used + 1;
      return true;
    },
    /** Give one claimed generation back (never below zero). */
    async releaseSessionUse(sessionId) {
      const s = T.sessions.get(String(sessionId));
      if (s && s.uses > 0) s.uses -= 1;
    },

    // usage counters
    async incUsage({ merchantId, keyId, day, route, outcome }) {
      const k = `${merchantId}|${keyId}|${day}|${route}`;
      let u = T.usage.get(k);
      if (!u) {
        u = { merchantId: String(merchantId), keyId: String(keyId), day, route, total: 0, ok: 0, clientError: 0, rateLimited: 0, serverError: 0 };
        T.usage.set(k, u);
      }
      u.total += 1;
      u[outcome] += 1;
    },
    async getUsage({ merchantId, sinceDay, keyId }) {
      return [...T.usage.values()]
        .filter((u) => u.merchantId === String(merchantId) && u.day >= sinceDay && (!keyId || u.keyId === String(keyId)))
        .map(clone);
    },

    // idempotency
    async getIdem(merchantId, key) {
      const r = T.idem.get(`${merchantId}|${key}`);
      return r ? clone(r) : null;
    },
    // First writer wins (unique merchant+key on Mongo): a replay must see the original response, so later writes are ignored.
    async putIdem(rec) {
      const k = `${rec.merchantId}|${rec.key}`;
      if (!T.idem.has(k)) T.idem.set(k, { ...clone(rec), createdAt: now() });
    },
    async purgeIdem(olderThan) {
      for (const [k, r] of T.idem) if (r.createdAt < olderThan) T.idem.delete(k);
    },
  };
}

module.exports = { createMemoryStore };
