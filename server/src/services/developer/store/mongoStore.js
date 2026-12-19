const mongoose = require("mongoose");
const models = require("../../../models/developer");

const dup = (field) => Object.assign(new Error(`Duplicate ${field}`), { code: "duplicate", field });

/** Convert ObjectIds anywhere in a lean document to strings and drop __v. */
function deepId(v) {
  if (v === null || v === undefined) return v;
  if (v._bsontype === "ObjectId" || v._bsontype === "ObjectID") return String(v);
  if (Array.isArray(v)) return v.map(deepId);
  if (v instanceof Date || Buffer.isBuffer(v)) return v;
  if (typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) if (k !== "__v") out[k] = deepId(v[k]);
    return out;
  }
  return v;
}
const conv = (doc) => (doc ? deepId(doc) : null);

/** Mongoose-backed developer store. Same contract as memoryStore. */
function createMongoStore() {
  const { ApiKey, WebhookEndpoint, WebhookDelivery, TryOnSession, ApiUsage, IdempotencyRecord } = models;
  let indexes = null;
  /** Unique indexes (keyHash, sessionId, idempotency, usage rows) protect the writes below; wait for them first. */
  const ready = () => {
    if (!indexes) {
      indexes = Promise.all(Object.values(models).map((m) => m.init())).catch((e) => {
        indexes = null;
        throw e;
      });
    }
    return indexes;
  };
  const create = async (Model, doc) => {
    await ready();
    try {
      return conv((await Model.create(doc)).toObject());
    } catch (err) {
      if (err && err.code === 11000) throw dup(Object.keys(err.keyPattern || {}).join(",") || "key");
      throw err;
    }
  };
  const byId = async (Model, id) => (/^[a-f0-9]{24}$/.test(String(id)) ? conv(await Model.findById(id).lean()) : null);
  const patch = async (Model, filter, p) => conv(await Model.findOneAndUpdate(filter, { $set: p }, { new: true }).lean());

  return {
    kind: "mongo",
    ready,
    insertKey: (doc) => create(ApiKey, doc),
    getKey: (id) => byId(ApiKey, id),
    getKeyByHash: async (hash) => conv(await ApiKey.findOne({ keyHash: hash }).lean()),
    listKeys: async (merchantId) => (await ApiKey.find({ merchantId }).sort({ createdAt: -1 }).lean()).map(conv),
    updateKey: (id, merchantId, p) => patch(ApiKey, { _id: id, merchantId }, p),
    touchKey: async (id, at) => {
      await ApiKey.updateOne({ _id: id }, { $set: { lastUsedAt: at } });
    },

    insertEndpoint: (doc) => create(WebhookEndpoint, doc),
    getEndpoint: (id) => byId(WebhookEndpoint, id),
    listEndpoints: async (merchantId) => (await WebhookEndpoint.find({ merchantId }).sort({ createdAt: 1 }).lean()).map(conv),
    updateEndpoint: (id, merchantId, p) => patch(WebhookEndpoint, { _id: id, merchantId }, p),
    deleteEndpoint: async (id, merchantId) => Boolean((await WebhookEndpoint.deleteOne({ _id: id, merchantId })).deletedCount),

    insertDelivery: (doc) => create(WebhookDelivery, doc),
    getDelivery: (id) => byId(WebhookDelivery, id),
    updateDelivery: (id, p) => patch(WebhookDelivery, { _id: id }, p),
    /**
     * Compare-and-set lease (same contract as memoryStore): returns the delivery when it is pending and not leased by
     * someone else, stamping leaseUntil in one atomic update; a non-pending delivery is returned as is; a pending one
     * leased by another dispatcher gives null.
     */
    async claimDelivery(id, { now: at = new Date(), leaseMs = 15000 } = {}) {
      if (!/^[a-f0-9]{24}$/.test(String(id))) return null;
      await ready();
      const t = new Date(at);
      const claimed = await WebhookDelivery.findOneAndUpdate(
        { _id: id, status: "pending", $or: [{ leaseUntil: null }, { leaseUntil: { $exists: false } }, { leaseUntil: { $lte: t } }] },
        { $set: { leaseUntil: new Date(t.getTime() + leaseMs) } },
        { new: true },
      ).lean();
      if (claimed) return conv(claimed);
      const cur = await WebhookDelivery.findById(id).lean();
      return cur && cur.status !== "pending" ? conv(cur) : null;
    },
    async listDeliveries({ merchantId, endpointId, status, skip = 0, limit = 50 } = {}) {
      const f = { merchantId };
      if (endpointId) f.endpointId = endpointId;
      if (status) f.status = status;
      const [items, total] = await Promise.all([
        WebhookDelivery.find(f).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
        WebhookDelivery.countDocuments(f),
      ]);
      return { items: items.map(conv), total };
    },
    // Mongo-only list cap (the memory store has none): listPendingDeliveries returns at most 5000 pending webhook
    // deliveries per call (the dispatcher's recovery pass) and does not report truncation.
    listPendingDeliveries: async () => (await WebhookDelivery.find({ status: "pending" }).limit(5000).lean()).map(conv),

    insertSession: (doc) => create(TryOnSession, doc),
    getSession: async (sessionId) => conv(await TryOnSession.findOne({ sessionId }).lean()),
    /**
     * Atomically count one generation against a session (same contract as memoryStore): true while uses < max, false
     * once the allowance is spent or the session does not exist. One conditional update, so parallel claims across
     * processes can never exceed max. Sessions written before `uses` existed have no field and count as 0.
     */
    async claimSessionUse(sessionId, max) {
      await ready();
      const hit = await TryOnSession.findOneAndUpdate(
        { sessionId: String(sessionId), $or: [{ uses: { $lt: max } }, { uses: { $exists: false } }] },
        { $inc: { uses: 1 } },
        { new: true },
      ).lean();
      return Boolean(hit);
    },
    /** Give one claimed generation back (never below zero). */
    async releaseSessionUse(sessionId) {
      await TryOnSession.updateOne({ sessionId: String(sessionId), uses: { $gt: 0 } }, { $inc: { uses: -1 } });
    },

    async incUsage({ merchantId, keyId, day, route, outcome }) {
      await ready();
      await ApiUsage.updateOne(
        { merchantId: new mongoose.Types.ObjectId(String(merchantId)), keyId: String(keyId), day, route },
        { $inc: { total: 1, [outcome]: 1 } },
        { upsert: true },
      );
    },
    async getUsage({ merchantId, sinceDay, keyId }) {
      const f = { merchantId, day: { $gte: sinceDay } };
      if (keyId) f.keyId = String(keyId);
      return (await ApiUsage.find(f).lean()).map(conv);
    },

    getIdem: async (merchantId, key) => conv(await IdempotencyRecord.findOne({ merchantId, key }).lean()),
    async putIdem(rec) {
      await ready();
      try {
        await IdempotencyRecord.create(rec);
      } catch (err) {
        if (!(err && err.code === 11000)) throw err;
      }
    },
    async purgeIdem() {},
  };
}

module.exports = { createMongoStore };
